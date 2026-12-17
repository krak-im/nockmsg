import { create } from "zustand";
import {
  createKeyMaterial,
  deviceLabel,
  openLink,
  openLegacyVault,
  openText,
  openVault,
  passphraseError,
  probeSeal,
  randomCode,
  randomId,
  randomLinkCode,
  randomVaultKey,
  sameKey,
  sealLink,
  sealText,
  sealVault,
  signEnvelope,
  unwrapSecrets,
  verifyEnvelope,
  wrapSecrets,
  linkId,
  normalizeLinkCode,
  type WrappedSecrets,
} from "./crypto";
import { clearRevoke, deliverLive, fetchLink, fetchRevoke, lookupCode, publishIdentity, publishInstall, publishLink } from "./live";
import { rememberInstall, thisInstallId, thisInstallName, type LinkedInstall } from "./installs";
import { saveBlob, loadBlob } from "./blobs";
import { meshByCode, RESERVED_CODES, RESERVED_NAMES } from "./peers";
import { joinChunks, packFile, packGif, packText, unpack, fileBytes, type GroupMeta } from "./payload";
import { meshReply } from "./replies";
import type {
  CallKind,
  CallRecord,
  ChatMessage,
  Contact,
  Group,
  Identity,
  PrivateJwk,
  PublicJwk,
  TabId,
  Vault,
  WireEnvelope,
} from "./types";

const ID_KEY = "nock-identity-v1";
const VAULT_KEY = "nock-vault-v1";
const WIPE_FLAG = "nock-wiped-v3";
const PENDING_KEY = "nock-revoke-pending";
const REMOVED_NOTE = "nock-removed-note";
const receiving = new Set<string>();

type PendingRevoke = { code: string; deviceId: string; installId: string };

function readPending(): PendingRevoke | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) || "null") as PendingRevoke | null;
    if (!parsed?.code || !parsed.deviceId || !/^[a-f0-9]{16}$/.test(parsed.installId)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function flushPending(): Promise<void> {
  const pending = readPending();
  if (!pending) return;
  const ok = await clearRevoke(pending.code, pending.deviceId, pending.installId);
  if (ok) localStorage.removeItem(PENDING_KEY);
}

function clearSecrets() {
  localStorage.removeItem(ID_KEY);
  localStorage.removeItem(VAULT_KEY);
  localStorage.removeItem("nock-installs-v1");
}

function wipeStoredAccount() {
  try {
    if (localStorage.getItem(WIPE_FLAG) === "1") return;
    localStorage.removeItem(ID_KEY);
    localStorage.removeItem(VAULT_KEY);
    localStorage.setItem(WIPE_FLAG, "1");
  } catch {
    // Storage can be blocked. A missing account still starts onboarding.
  }
}

const EMPTY: Vault = { contacts: [], messages: {}, calls: [], unread: {}, groups: [] };
const GROUP_ID = /^g[a-f0-9]{8,24}$/;
const fileParts = new Map<string, { n: number; name: string; mime: string; parts: Map<number, string> }>();

function uniqueContacts(list: Contact[]): Contact[] {
  const map = new Map<string, Contact>();
  for (const contact of list) {
    const code = contact.code.replace(/\D/g, "").slice(0, 4);
    if (code.length !== 4) continue;
    const prev = map.get(code);
    map.set(code, prev ? { ...prev, ...contact, code, publicJwk: contact.publicJwk ?? prev.publicJwk, signPublicJwk: contact.signPublicJwk ?? prev.signPublicJwk } : { ...contact, code });
  }
  return [...map.values()];
}

function threadKey(raw: string): string | null {
  if (GROUP_ID.test(raw)) return raw;
  const code = raw.replace(/\D/g, "").slice(0, 4);
  return code.length === 4 ? code : null;
}

function uniqueMessages(all: Record<string, ChatMessage[]>): Record<string, ChatMessage[]> {
  const out: Record<string, ChatMessage[]> = {};
  for (const [raw, list] of Object.entries(all)) {
    const code = threadKey(raw);
    if (!code || !Array.isArray(list)) continue;
    const seen = new Set<string>();
    const next = out[code] ?? [];
    for (const message of list) {
      if (!message?.id || seen.has(message.id)) continue;
      seen.add(message.id);
      next.push(message);
    }
    out[code] = next;
  }
  return out;
}

function uniqueGroups(list: Group[] | undefined): Group[] {
  const map = new Map<string, Group>();
  for (const group of list ?? []) {
    if (!GROUP_ID.test(group?.id ?? "") || typeof group.name !== "string") continue;
    const members = [...new Set((group.members ?? []).filter((code) => /^\d{4}$/.test(code)))].slice(0, 20);
    if (members.length === 0) continue;
    map.set(group.id, { id: group.id, name: group.name.trim().slice(0, 32), members });
  }
  return [...map.values()];
}

function tidyVault(vault: Vault): Vault {
  const messages = uniqueMessages(vault.messages ?? {});
  const collapsed: Record<string, ChatMessage[]> = {};
  for (const [code, list] of Object.entries(messages)) {
    const next: ChatMessage[] = [];
    for (const message of list) {
      const prev = next[next.length - 1];
      const plain = (message.kind ?? "text") === "text" && (prev?.kind ?? "text") === "text";
      if (prev && plain && prev.from === message.from && prev.text === message.text && Math.abs(prev.ts - message.ts) < 8000) continue;
      next.push(message);
    }
    collapsed[code] = next;
  }
  return {
    contacts: uniqueContacts(vault.contacts ?? []),
    messages: collapsed,
    calls: Array.isArray(vault.calls) ? vault.calls : [],
    unread: vault.unread && typeof vault.unread === "object" ? vault.unread : {},
    groups: uniqueGroups(vault.groups),
  };
}

type Phase = "boot" | "onboard" | "unlock" | "upgrade" | "ready";

type LockedAccount = { username: string; code: string; deviceLabel: string };

type StoredV2 = {
  v: 2;
  username: string;
  code: string;
  deviceLabel: string;
  createdAt: number;
  publicJwk: PublicJwk;
  signPublicJwk: PublicJwk;
  wrap: WrappedSecrets;
};

type LegacyIdentity = {
  username: string;
  code: string;
  deviceId: string;
  deviceLabel: string;
  publicJwk: PublicJwk;
  privateJwk: PrivateJwk;
  createdAt: number;
};

type State = {
  phase: Phase;
  identity: Identity | null;
  locked: LockedAccount | null;
  contacts: Contact[];
  messages: Record<string, ChatMessage[]>;
  calls: CallRecord[];
  unread: Record<string, number>;
  groups: Group[];
  tab: TabId;
  thread: string | null;
  call: null | { code: string; name: string; kind: CallKind; startedAt: number };
  incoming: null | { code: string; name: string; kind: CallKind };
  remoteStream: MediaStream | null;
  typing: string | null;
  direct: Record<string, boolean>;
  sealOk: boolean | null;
  boot: () => Promise<void>;
  unlock: (passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  protect: (passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  lock: () => void;
  shareDevice: (passphrase: string) => Promise<{ ok: true; pairing: string } | { ok: false; error: string }>;
  adoptDevice: (pairing: string, passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  releaseIfRevoked: () => Promise<boolean>;
  changeLock: (current: string, next: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  createIdentity: (draft: Identity, passphrase: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  setTab: (tab: TabId) => void;
  openThread: (code: string | null) => void;
  addByCode: (raw: string) => Promise<string | null>;
  removeContact: (code: string) => void;
  deleteChat: (code: string) => void;
  pumpOutbox: () => Promise<void>;
  send: (text: string) => Promise<void>;
  sendGif: (gif: { url: string; w: number; h: number }) => Promise<string | null>;
  sendFile: (file: File) => Promise<string | null>;
  createGroup: (name: string, codes: string[]) => string | null;
  receive: (env: WireEnvelope) => Promise<void>;
  setDirect: (code: string, on: boolean) => void;
  startCall: () => void;
  acceptCall: () => void;
  declineCall: () => void;
  setIncoming: (incoming: null | { code: string; name: string; kind: CallKind }) => void;
  setRemoteStream: (code: string, stream: MediaStream | null) => void;
  endCall: () => void;
  checkSeal: () => Promise<void>;
};

let bootPromise: Promise<void> | null = null;
let saveChain: Promise<void> = Promise.resolve();
let saveTimer = 0;
let saveWait: { identity: Identity; vault: Vault } | null = null;
let pumping = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function readRecord(): StoredV2 | LegacyIdentity | null {
  try {
    const raw = localStorage.getItem(ID_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as unknown;
    if (!isRecord(data) || typeof data.code !== "string" || typeof data.username !== "string") return null;
    if (data.v === 2 && isRecord(data.wrap) && isRecord(data.publicJwk) && isRecord(data.signPublicJwk)) {
      return data as StoredV2;
    }
    if (isRecord(data.privateJwk) && typeof (data.privateJwk as PrivateJwk).d === "string" && typeof data.deviceId === "string") {
      return data as LegacyIdentity;
    }
    return null;
  } catch {
    return null;
  }
}

function isV2(record: StoredV2 | LegacyIdentity): record is StoredV2 {
  return "v" in record && record.v === 2;
}

async function readVault(identity: Identity): Promise<Vault> {
  const raw = localStorage.getItem(VAULT_KEY);
  if (!raw || !identity.vaultKey) return EMPTY;
  try {
    const sealed = JSON.parse(raw) as { iv: string; ct: string };
    return (await openVault(identity.vaultKey, sealed)) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

async function readLegacyVault(identity: LegacyIdentity): Promise<Vault> {
  const raw = localStorage.getItem(VAULT_KEY);
  if (!raw) return EMPTY;
  try {
    const sealed = JSON.parse(raw) as { iv: string; ct: string };
    return (await openLegacyVault(identity.privateJwk, sealed)) ?? EMPTY;
  } catch {
    return EMPTY;
  }
}

function persist(identity: Identity, vault: Vault) {
  if (!identity.vaultKey) return;
  saveWait = { identity, vault };
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = 0;
    const job = saveWait;
    saveWait = null;
    if (job) writeVault(job.identity, job.vault);
  }, 250);
}

function writeVault(identity: Identity, vault: Vault) {
  if (!identity.vaultKey) return;
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = 0;
  }
  saveWait = null;
  saveChain = saveChain
    .then(async () => {
      const sealed = await sealVault(identity.vaultKey, vault);
      localStorage.setItem(VAULT_KEY, JSON.stringify(sealed));
    })
    .catch(() => undefined);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    const job = saveWait;
    if (job) writeVault(job.identity, job.vault);
  });
}

async function writeAccount(identity: Identity, passphrase: string) {
  const wrap = await wrapSecrets(passphrase, {
    deviceId: identity.deviceId,
    privateJwk: identity.privateJwk,
    signPrivateJwk: identity.signPrivateJwk,
    vaultKey: identity.vaultKey,
  });
  const stored: StoredV2 = {
    v: 2,
    username: identity.username,
    code: identity.code,
    deviceLabel: identity.deviceLabel,
    createdAt: identity.createdAt,
    publicJwk: identity.publicJwk,
    signPublicJwk: identity.signPublicJwk,
    wrap,
  };
  localStorage.setItem(ID_KEY, JSON.stringify(stored));
}

function snapshot(state: State): Vault {
  return {
    contacts: state.contacts,
    messages: state.messages,
    calls: state.calls,
    unread: state.unread,
    groups: state.groups,
  };
}

function usernameError(name: string): string | null {
  if (!/^[a-z0-9._]{3,18}$/.test(name)) return "Use 3–18 lowercase letters, numbers, dots, or underscores.";
  if (RESERVED_NAMES.has(name)) return "That name belongs to someone already listening.";
  return null;
}

export async function buildIdentity(username: string): Promise<Identity | { error: string }> {
  const local = usernameError(username.trim().toLowerCase());
  if (local) return { error: local };
  const keys = await createKeyMaterial();
  const code = randomCode(RESERVED_CODES);
  return {
    username: username.trim().toLowerCase(),
    code,
    deviceId: randomId("d", 12),
    deviceLabel: await deviceLabel(keys.privateJwk),
    publicJwk: keys.publicJwk,
    privateJwk: keys.privateJwk,
    signPublicJwk: keys.signPublicJwk,
    signPrivateJwk: keys.signPrivateJwk,
    vaultKey: "",
    createdAt: Date.now(),
  };
}

function groupMeta(group: Group): GroupMeta {
  return { id: group.id, name: group.name, members: group.members };
}

function threadTargets(thread: string, contacts: Contact[], groups: Group[]): Contact[] {
  if (GROUP_ID.test(thread)) {
    const group = groups.find((row) => row.id === thread);
    if (!group) return [];
    return group.members.flatMap((code) => {
      const contact = contacts.find((row) => row.code === code);
      return contact ? [contact] : [];
    });
  }
  const contact = contacts.find((row) => row.code === thread);
  return contact ? [contact] : [];
}

async function sealAndSend(identity: Identity, contact: Contact, id: string, ts: number, plain: string): Promise<boolean> {
  if (contact.kind === "mesh" || !contact.publicJwk || !contact.signPublicJwk) return false;
  const sealed = await sealText(identity, contact.publicJwk, plain);
  const unsigned = {
    t: "msg" as const,
    v: 2 as const,
    id,
    iv: sealed.iv,
    ct: sealed.ct,
    fromCode: identity.code,
    fromName: identity.username,
    fromPub: identity.publicJwk,
    signPub: identity.signPublicJwk,
    ts,
  };
  const env: WireEnvelope = { ...unsigned, sig: await signEnvelope(identity, unsigned) };
  return deliverLive(identity, contact.code, env);
}

async function deliverPlains(identity: Identity, people: Contact[], id: string, ts: number, plains: string[]): Promise<boolean> {
  const live = people.filter((contact) => contact.kind === "direct" && contact.publicJwk && contact.signPublicJwk);
  if (live.length === 0) return false;
  let ok = true;
  for (let i = 0; i < plains.length; i += 1) {
    const piece = plains.length === 1 ? id : `${id}-${i}`;
    for (const contact of live) {
      if (!(await sealAndSend(identity, contact, piece, ts, plains[i] ?? ""))) ok = false;
    }
  }
  return ok;
}

function mergeGroup(current: Group[], meta: GroupMeta, sender: string, me: string): Group[] {
  const members = [...new Set([...meta.members, sender].filter((code) => /^\d{4}$/.test(code) && code !== me))].slice(0, 20);
  if (members.length === 0) return current;
  const prev = current.find((group) => group.id === meta.id);
  const next: Group = {
    id: meta.id,
    name: meta.name,
    members: [...new Set([...(prev?.members ?? []), ...members])].slice(0, 20),
  };
  return prev ? current.map((group) => (group.id === meta.id ? next : group)) : [...current, next];
}

export const useNock = create<State>((set, get) => {
  const commit = (partial: Partial<State>) => {
    const next = { ...partial };
    if (next.contacts) next.contacts = uniqueContacts(next.contacts);
    if (next.messages) next.messages = uniqueMessages(next.messages);
    if (next.groups) next.groups = uniqueGroups(next.groups);
    set(next);
    const state = get();
    if (state.identity && state.phase === "ready") persist(state.identity, snapshot(state));
  };

  const dropRevoked = async (pending: PendingRevoke) => {
    try {
      clearSecrets();
      localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
      sessionStorage.setItem(REMOVED_NOTE, "1");
    } catch {
      // Storage can be blocked. The screen still leaves the account.
    }
    set({
      phase: "onboard",
      identity: null,
      locked: null,
      contacts: [],
      messages: {},
      calls: [],
      unread: {},
      groups: [],
      thread: null,
      call: null,
      typing: null,
      direct: {},
      sealOk: null,
    });
    await flushPending();
  };

  const fillMembers = async (codes: string[]) => {
    for (const code of codes) {
      if (get().contacts.some((row) => row.code === code) || code === get().identity?.code) continue;
      const found = await lookupCode(code).catch(() => null);
      if (get().contacts.some((row) => row.code === code)) continue;
      commit({
        contacts: [
          ...get().contacts,
          {
            code,
            name: found?.username || `nock:${code}`,
            about: found?.signJwk ? "Direct device" : "Saved contact",
            kind: "direct",
            presence: found?.signJwk ? "online" : "away",
            publicJwk: found?.publicJwk,
            signPublicJwk: found?.signJwk ?? undefined,
          },
        ],
      });
    }
  };

  return {
    phase: "boot",
    identity: null,
    locked: null,
    contacts: [],
    messages: {},
    calls: [],
    unread: {},
    tab: "chats",
    thread: null,
    call: null,
    incoming: null,
    remoteStream: null,
    typing: null,
    direct: {},
    sealOk: null,
    groups: [],

    boot: () => {
      if (!bootPromise) {
        bootPromise = (async () => {
          try {
            wipeStoredAccount();
            await flushPending();
            const record = readRecord();
            if (!record) {
              set({ phase: "onboard" });
              return;
            }
            if (!isV2(record)) {
              const vault = tidyVault(await readLegacyVault(record));
              set({
                phase: "upgrade",
                identity: {
                  ...record,
                  signPublicJwk: record.publicJwk,
                  signPrivateJwk: { ...record.privateJwk },
                  vaultKey: "",
                },
                locked: { username: record.username, code: record.code, deviceLabel: record.deviceLabel },
                contacts: vault.contacts,
                messages: vault.messages,
                calls: vault.calls,
                unread: vault.unread,
                groups: vault.groups ?? [],
              });
              return;
            }
            set({
              phase: "unlock",
              identity: null,
              locked: { username: record.username, code: record.code, deviceLabel: record.deviceLabel },
            });
          } catch (error) {
            console.error("[nock] boot failed", error);
            bootPromise = null;
            set({ phase: "onboard", identity: null, locked: null });
          }
        })();
      }
      return bootPromise;
    },

    unlock: async (passphrase) => {
      const record = readRecord();
      if (!record || !isV2(record)) return { ok: false, error: "This device has no locked account." };
      const secrets = await unwrapSecrets(passphrase, record.wrap);
      if (!secrets) return { ok: false, error: "That lock code doesn't open this device." };
      const identity: Identity = {
        username: record.username,
        code: record.code,
        deviceId: secrets.deviceId,
        deviceLabel: record.deviceLabel,
        publicJwk: record.publicJwk,
        privateJwk: secrets.privateJwk,
        signPublicJwk: record.signPublicJwk,
        signPrivateJwk: secrets.signPrivateJwk,
        vaultKey: secrets.vaultKey,
        createdAt: record.createdAt,
      };
      const vault = tidyVault(await readVault(identity));
      const installId = thisInstallId();
      if ((await fetchRevoke(identity.code, identity.deviceId, installId)) === true) {
        await dropRevoked({ code: identity.code, deviceId: identity.deviceId, installId });
        return { ok: false, error: "This device was removed. Its key is gone. You can link it again." };
      }
      set({
        identity,
        locked: null,
        phase: "ready",
        contacts: vault.contacts,
        messages: vault.messages,
        calls: vault.calls,
        unread: vault.unread,
        groups: vault.groups ?? [],
      });
      return { ok: true };
    },

    protect: async (passphrase) => {
      const problem = passphraseError(passphrase);
      if (problem) return { ok: false, error: problem };
      const current = get().identity;
      if (!current?.privateJwk?.d) return { ok: false, error: "This device isn't ready." };
      const signing = await createKeyMaterial();
      const identity: Identity = {
        ...current,
        signPublicJwk: signing.signPublicJwk,
        signPrivateJwk: signing.signPrivateJwk,
        vaultKey: randomVaultKey(),
      };
      const published = await publishIdentity(identity);
      if (published === "username" || published === "code") {
        return { ok: false, error: "Could not publish the signing key. Try again." };
      }
      await writeAccount(identity, passphrase);
      set({ identity, phase: "ready", locked: null });
      persist(identity, snapshot({ ...get(), identity }));
      return { ok: true };
    },

    releaseIfRevoked: async () => {
      await flushPending();
      const identity = get().identity;
      if (!identity || get().phase !== "ready") return false;
      const installId = thisInstallId();
      if ((await fetchRevoke(identity.code, identity.deviceId, installId)) !== true) return false;
      await dropRevoked({ code: identity.code, deviceId: identity.deviceId, installId });
      return true;
    },

    lock: () => {
      const identity = get().identity;
      if (identity) writeVault(identity, snapshot(get()));
      set({
        phase: "unlock",
        identity: null,
        locked: identity
          ? { username: identity.username, code: identity.code, deviceLabel: identity.deviceLabel }
          : get().locked,
        contacts: [],
        messages: {},
        calls: [],
        unread: {},
        groups: [],
        thread: null,
        call: null,
        typing: null,
        direct: {},
        sealOk: null,
      });
    },

    shareDevice: async (passphrase) => {
      const record = readRecord();
      if (!record || !isV2(record)) return { ok: false, error: "Unlock this device first." };
      const secrets = await unwrapSecrets(passphrase, record.wrap);
      if (!secrets) return { ok: false, error: "That lock code doesn't open this device." };
      const installs = rememberInstall();
      const body = JSON.stringify({
        username: record.username,
        code: record.code,
        deviceLabel: record.deviceLabel,
        createdAt: record.createdAt,
        publicJwk: record.publicJwk,
        signPublicJwk: record.signPublicJwk,
        deviceId: secrets.deviceId,
        privateJwk: secrets.privateJwk,
        signPrivateJwk: secrets.signPrivateJwk,
        vaultKey: secrets.vaultKey,
        vault: localStorage.getItem(VAULT_KEY),
        installs,
      });
      const posted = await publishIdentity({
        username: record.username,
        code: record.code,
        deviceId: secrets.deviceId,
        deviceLabel: record.deviceLabel,
        publicJwk: record.publicJwk,
        privateJwk: secrets.privateJwk,
        signPublicJwk: record.signPublicJwk,
        signPrivateJwk: secrets.signPrivateJwk,
        vaultKey: secrets.vaultKey,
        createdAt: record.createdAt,
      });
      if (posted === "offline") return { ok: false, error: "The mesh didn't take the link. Try again." };
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const pairing = randomLinkCode();
        const packed = await sealLink(passphrase, pairing, body);
        const stored = await publishLink(record.code, secrets.deviceId, await linkId(pairing), packed, pairing);
        if (stored === "ok") return { ok: true, pairing };
        if (stored === "collision") continue;
        return { ok: false, error: "The mesh didn't take the link. Try again." };
      }
      return { ok: false, error: "Could not make a unique link code. Try again." };
    },

    adoptDevice: async (pairingRaw, passphrase) => {
      await flushPending();
      if (passphrase.length < 4 || passphrase.length > 8) return { ok: false, error: "Use 4 to 8 characters." };
      const pairing = normalizeLinkCode(pairingRaw);
      if (!pairing) return { ok: false, error: "Enter the 8-character link code." };
      const packed = await fetchLink(pairing);
      if (!packed) return { ok: false, error: "That code is not active. Make a new one on the other Nock." };
      const text = await openLink(passphrase, pairing, packed);
      if (!text) return { ok: false, error: "That lock code does not open this key." };
      let data: {
        username?: string;
        code?: string;
        deviceLabel?: string;
        createdAt?: number;
        publicJwk?: PublicJwk;
        signPublicJwk?: PublicJwk;
        deviceId?: string;
        privateJwk?: PrivateJwk;
        signPrivateJwk?: PrivateJwk;
        vaultKey?: string;
        vault?: string | null;
        installs?: LinkedInstall[];
      };
      try {
        data = JSON.parse(text) as typeof data;
      } catch {
        return { ok: false, error: "That link was damaged." };
      }
      if (!data.username || !data.code || !data.deviceId || !data.privateJwk?.d || !data.signPrivateJwk?.d || !data.vaultKey || !data.publicJwk || !data.signPublicJwk) {
        return { ok: false, error: "That link was damaged." };
      }
      const identity: Identity = {
        username: data.username,
        code: data.code,
        deviceId: data.deviceId,
        deviceLabel: data.deviceLabel || (await deviceLabel(data.privateJwk)),
        publicJwk: data.publicJwk,
        privateJwk: data.privateJwk,
        signPublicJwk: data.signPublicJwk,
        signPrivateJwk: data.signPrivateJwk,
        vaultKey: data.vaultKey,
        createdAt: data.createdAt || Date.now(),
      };
      await writeAccount(identity, passphrase);
      if (data.vault) localStorage.setItem(VAULT_KEY, data.vault);
      else localStorage.removeItem(VAULT_KEY);
      rememberInstall(data.installs);
      try {
        localStorage.removeItem(PENDING_KEY);
      } catch {
        // The next open retries the revoke acknowledgement.
      }
      await clearRevoke(identity.code, identity.deviceId, thisInstallId());
      void publishInstall(identity.code, identity.deviceId, thisInstallId(), thisInstallName());
      const vault = tidyVault(await readVault(identity));
      set({
        identity,
        locked: null,
        phase: "ready",
        contacts: vault.contacts,
        messages: vault.messages,
        calls: vault.calls,
        unread: vault.unread,
        groups: vault.groups ?? [],
        tab: "chats",
        thread: null,
        call: null,
      });
      return { ok: true };
    },

    changeLock: async (current, next) => {
      const problem = passphraseError(next);
      if (problem) return { ok: false, error: problem };
      const record = readRecord();
      const identity = get().identity;
      if (!record || !isV2(record) || !identity) return { ok: false, error: "Unlock this device first." };
      const secrets = await unwrapSecrets(current, record.wrap);
      if (!secrets) return { ok: false, error: "That lock code doesn't open this device." };
      await writeAccount(identity, next);
      return { ok: true };
    },

    createIdentity: async (draft, passphrase) => {
      const local = usernameError(draft.username);
      if (local) return { ok: false, error: local };
      const problem = passphraseError(passphrase);
      if (problem) return { ok: false, error: problem };
      let identity: Identity = { ...draft, vaultKey: randomVaultKey() };
      let published = await publishIdentity(identity);
      if (published === "code") {
        identity = { ...identity, code: randomCode(new Set([identity.code, ...RESERVED_CODES])) };
        published = await publishIdentity(identity);
      }
      if (published === "username") return { ok: false, error: "That username is already on the mesh." };
      if (published === "code") return { ok: false, error: "Could not reserve a code. Try again." };
      await writeAccount(identity, passphrase);
      localStorage.removeItem(VAULT_KEY);
      set({
        identity,
        locked: null,
        contacts: [],
        messages: {},
        calls: [],
        unread: {},
        groups: [],
        phase: "ready",
        tab: "chats",
        thread: null,
      });
      persist(identity, EMPTY);
      return { ok: true };
    },

    setTab: (tab) => set({ tab, thread: null, call: null }),

    openThread: (code) => {
      if (!code) {
        set({ thread: null });
        return;
      }
      const unread = { ...get().unread, [code]: 0 };
      commit({ thread: code, tab: "chats", call: null, unread });
    },

    addByCode: async (raw) => {
      const code = raw.replace(/\D/g, "").slice(0, 4);
      const me = get().identity;
      if (!me) return "Set up this device first.";
      if (code.length !== 4) return "Codes are 4 digits.";
      if (code === me.code) return "That's your code.";
      if (get().contacts.some((c) => c.code === code)) {
        get().openThread(code);
        return null;
      }
      const mesh = meshByCode(code);
      if (mesh) {
        commit({ contacts: [...get().contacts, mesh] });
        get().openThread(code);
        return null;
      }
      try {
        const found = await lookupCode(code).catch(() => null);
        if (get().contacts.some((c) => c.code === code)) {
          get().openThread(code);
          return null;
        }
        const contact: Contact = {
          code,
          name: found?.username || `nock:${code}`,
          about: found?.signJwk ? "Direct device" : "Saved contact",
          kind: "direct",
          presence: found?.signJwk ? "online" : "away",
          publicJwk: found?.publicJwk,
          signPublicJwk: found?.signJwk ?? undefined,
        };
        commit({ contacts: [...get().contacts, contact] });
        get().openThread(code);
        return null;
      } catch {
        return "The mesh didn't answer. Try again in a moment.";
      }
    },

    removeContact: (code) => {
      const messages = { ...get().messages };
      delete messages[code];
      const unread = { ...get().unread };
      delete unread[code];
      commit({
        contacts: get().contacts.filter((c) => c.code !== code),
        messages,
        unread,
        thread: get().thread === code ? null : get().thread,
        call: get().call?.code === code ? null : get().call,
      });
    },

    deleteChat: (code) => {
      const messages = { ...get().messages };
      delete messages[code];
      const unread = { ...get().unread };
      delete unread[code];
      commit({
        messages,
        unread,
        thread: get().thread === code ? null : get().thread,
      });
    },

    pumpOutbox: async () => {
      if (pumping) return;
      const identity = get().identity;
      if (!identity || get().phase !== "ready") return;
      pumping = true;
      try {
      let contacts = get().contacts;
      for (const contact of contacts) {
        if (contact.kind !== "direct" || (contact.publicJwk && contact.signPublicJwk)) continue;
        const found = await lookupCode(contact.code).catch(() => null);
        if (!found?.publicJwk || !found.signJwk) continue;
        const signJwk = found.signJwk;
        const publicJwk = found.publicJwk;
        contacts = contacts.map((row) =>
          row.code === contact.code
            ? {
                ...row,
                name: found.username || row.name,
                about: "Direct device",
                presence: "online" as const,
                publicJwk,
                signPublicJwk: signJwk,
              }
            : row,
        );
      }
      if (contacts !== get().contacts) commit({ contacts });
      for (const [code, list] of Object.entries(get().messages)) {
        const people = threadTargets(code, get().contacts, get().groups);
        if (people.length === 0 || people.every((contact) => contact.kind === "mesh")) continue;
        for (const message of list) {
          if (message.from !== "me" || (message.delivery !== "pending" && message.delivery !== "held")) continue;
          const group = get().groups.find((row) => row.id === code) ?? null;
          let plains: string[] = [];
          if ((message.kind === "image" || message.kind === "file") && message.fileId && message.fileName && message.fileMime) {
            const blob = await loadBlob(message.fileId).catch(() => null);
            if (!blob) continue;
            plains = packFile(message.fileId, message.fileName, message.fileMime, new Uint8Array(await blob.arrayBuffer()), group ? groupMeta(group) : null);
          } else {
            plains = [message.wire || message.text];
          }
          const ok = await deliverPlains(identity, people, message.id, message.ts, plains);
          if (!ok) continue;
          const next = (get().messages[code] ?? []).map((row) =>
            row.id === message.id ? { ...row, delivery: "sealed" as const } : row,
          );
          commit({ messages: { ...get().messages, [code]: next } });
        }
      }
      } finally {
        pumping = false;
      }
    },

    send: async (text) => {
      const trimmed = text.trim();
      const code = get().thread;
      const identity = get().identity;
      if (!trimmed || !code || !identity) return;
      const group = get().groups.find((row) => row.id === code) ?? null;
      const contact = get().contacts.find((row) => row.code === code);
      if (!group && !contact) return;
      const localOnly = !group && contact?.kind === "mesh";
      const wire = group ? packText(trimmed.slice(0, 2000), groupMeta(group)) : undefined;
      const message: ChatMessage = {
        id: randomId("m", 6),
        from: "me",
        text: trimmed.slice(0, 2000),
        ts: Date.now(),
        delivery: localOnly ? "device" : "pending",
        wire,
        sender: group ? identity.username : undefined,
      };
      commit({ messages: { ...get().messages, [code]: [...(get().messages[code] ?? []), message] } });
      if (localOnly && contact) {
        const delay = 700 + Math.min(trimmed.length * 14, 1100);
        set({ typing: code });
        window.setTimeout(() => {
          if (get().typing === code) set({ typing: null });
          if (!get().contacts.some((row) => row.code === code)) return;
          const turn = (get().messages[code] ?? []).length;
          const reply: ChatMessage = {
            id: randomId("m", 6),
            from: "them",
            text: meshReply(code, trimmed, turn),
            ts: Date.now(),
            delivery: "device",
          };
          const unread = get().thread === code ? get().unread : { ...get().unread, [code]: (get().unread[code] ?? 0) + 1 };
          commit({
            messages: { ...get().messages, [code]: [...(get().messages[code] ?? []), reply] },
            unread,
          });
        }, delay);
        return;
      }
      const people = threadTargets(code, get().contacts, get().groups);
      const ok = await deliverPlains(identity, people, message.id, message.ts, [message.wire || message.text]);
      if (!ok) return;
      commit({
        messages: {
          ...get().messages,
          [code]: (get().messages[code] ?? []).map((row) => (row.id === message.id ? { ...row, delivery: "sealed" as const } : row)),
        },
      });
    },

    sendGif: async (gif) => {
      const code = get().thread;
      const identity = get().identity;
      if (!code || !identity) return "Open a chat first.";
      const group = get().groups.find((row) => row.id === code) ?? null;
      const wire = packGif(gif.url, gif.w, gif.h, group ? groupMeta(group) : null);
      if (!wire) return "That GIF can't be sent.";
      const message: ChatMessage = {
        id: randomId("m", 6),
        from: "me",
        text: "GIF",
        kind: "gif",
        gif: { url: gif.url.split("?")[0] ?? gif.url, w: gif.w, h: gif.h },
        ts: Date.now(),
        delivery: "pending",
        wire,
        sender: group ? identity.username : undefined,
      };
      commit({ messages: { ...get().messages, [code]: [...(get().messages[code] ?? []), message] } });
      const people = threadTargets(code, get().contacts, get().groups);
      if (people.length > 0 && people.every((person) => person.kind === "mesh")) {
        commit({
          messages: {
            ...get().messages,
            [code]: (get().messages[code] ?? []).map((row) => (row.id === message.id ? { ...row, delivery: "device" as const } : row)),
          },
        });
        return null;
      }
      const ok = await deliverPlains(identity, people, message.id, message.ts, [wire]);
      if (!ok) return null;
      commit({
        messages: {
          ...get().messages,
          [code]: (get().messages[code] ?? []).map((row) => (row.id === message.id ? { ...row, delivery: "sealed" as const } : row)),
        },
      });
      return null;
    },

    sendFile: async (file) => {
      const code = get().thread;
      const identity = get().identity;
      if (!code || !identity) return "Open a chat first.";
      const packed = await fileBytes(file);
      if ("error" in packed) return packed.error;
      const id = randomId("f", 6);
      await saveBlob(id, packed.bytes, packed.mime);
      const kind = packed.mime.startsWith("image/") ? "image" : "file";
      const group = get().groups.find((row) => row.id === code) ?? null;
      const message: ChatMessage = {
        id,
        from: "me",
        text: kind === "image" ? "Photo" : packed.name,
        kind,
        fileId: id,
        fileName: packed.name,
        fileMime: packed.mime,
        ts: Date.now(),
        delivery: "pending",
        sender: group ? identity.username : undefined,
      };
      commit({ messages: { ...get().messages, [code]: [...(get().messages[code] ?? []), message] } });
      const people = threadTargets(code, get().contacts, get().groups);
      if (people.length > 0 && people.every((person) => person.kind === "mesh")) {
        commit({
          messages: {
            ...get().messages,
            [code]: (get().messages[code] ?? []).map((row) => (row.id === id ? { ...row, delivery: "device" as const } : row)),
          },
        });
        return null;
      }
      const plains = packFile(id, packed.name, packed.mime, packed.bytes, group ? groupMeta(group) : null);
      const ok = await deliverPlains(identity, people, id, message.ts, plains);
      if (!ok) return null;
      commit({
        messages: {
          ...get().messages,
          [code]: (get().messages[code] ?? []).map((row) => (row.id === id ? { ...row, delivery: "sealed" as const } : row)),
        },
      });
      return null;
    },

    createGroup: (name, codes) => {
      const title = name.trim().slice(0, 32);
      const me = get().identity;
      if (!me) return "Set up this device first.";
      if (!title) return "Name the group.";
      const members = [
        ...new Set(
          codes
            .map((code) => code.replace(/\D/g, "").slice(0, 4))
            .filter((code) => code.length === 4 && code !== me.code && get().contacts.some((person) => person.code === code && person.kind === "direct")),
        ),
      ];
      if (members.length < 1) return "Pick at least one person.";
      const id = randomId("g", 6);
      commit({
        groups: [...get().groups, { id, name: title, members }],
        thread: id,
        tab: "chats",
        call: null,
      });
      return null;
    },

    receive: async (env) => {
      const identity = get().identity;
      const code = (env.fromCode || "").replace(/\D/g, "").slice(0, 4);
      if (!identity || code.length !== 4 || code === identity.code || env.v !== 2) return;
      const body = `${code}:${env.iv}:${env.ct}`;
      if (receiving.has(env.id) || receiving.has(body)) return;
      receiving.add(env.id);
      receiving.add(body);
      if (!(await verifyEnvelope(env))) {
        receiving.delete(env.id);
        receiving.delete(body);
        return;
      }
      const already = Object.values(get().messages).some((list) => list.some((row) => row.id === env.id));
      if (already) return;
      let contacts = uniqueContacts(get().contacts);
      const known = contacts.find((row) => row.code === code);
      if (known?.kind === "mesh") return;
      if (known?.publicJwk && !sameKey(known.publicJwk, env.fromPub)) return;
      if (known?.signPublicJwk && !sameKey(known.signPublicJwk, env.signPub)) return;
      const text = await openText(identity, known?.publicJwk ?? env.fromPub, { iv: env.iv, ct: env.ct });
      if (!text) return;
      contacts = uniqueContacts(get().contacts);
      if (!contacts.some((row) => row.code === code)) {
        contacts = uniqueContacts([
          ...contacts,
          {
            code,
            name: env.fromName,
            about: "Reached you with your code",
            kind: "direct",
            presence: "online",
            publicJwk: env.fromPub,
            signPublicJwk: env.signPub,
          },
        ]);
      }
      const parsed = unpack(text);
      let groups = get().groups;
      if (parsed?.group) groups = mergeGroup(groups, parsed.group, code, identity.code);
      const thread = parsed?.group?.id ?? code;
      if (parsed?.kind === "file") {
        if ((get().messages[thread] ?? []).some((row) => row.id === parsed.id)) {
          commit({ contacts, groups });
          return;
        }
        let bag = fileParts.get(parsed.id);
        if (!bag) {
          bag = { n: parsed.n, name: parsed.name, mime: parsed.mime, parts: new Map() };
          fileParts.set(parsed.id, bag);
        }
        bag.parts.set(parsed.i, parsed.b);
        const bytes = joinChunks(bag.parts, bag.n);
        if (!bytes) {
          commit({ contacts, groups });
          return;
        }
        fileParts.delete(parsed.id);
        await saveBlob(parsed.id, bytes, parsed.mime);
        const kind = parsed.mime.startsWith("image/") ? "image" : "file";
        const ts = env.ts || Date.now();
        const unread = get().thread === thread ? get().unread : { ...get().unread, [thread]: (get().unread[thread] ?? 0) + 1 };
        commit({
          contacts,
          groups,
          unread,
          messages: {
            ...get().messages,
            [thread]: [
              ...(get().messages[thread] ?? []),
              {
                id: parsed.id,
                from: "them",
                text: kind === "image" ? "Photo" : parsed.name,
                kind,
                fileId: parsed.id,
                fileName: parsed.name,
                fileMime: parsed.mime,
                ts,
                delivery: "sealed",
                sender: env.fromName,
              },
            ],
          },
        });
        void fillMembers(groups.find((row) => row.id === thread)?.members ?? []);
        return;
      }
      const ts = env.ts || Date.now();
      const display = !parsed || parsed.kind === "text" ? (parsed?.kind === "text" ? parsed.text : text) : "GIF";
      const list = get().messages[thread] ?? [];
      if (list.some((row) => row.id === env.id)) return;
      const last = list[list.length - 1];
      if (last && last.from === "them" && (last.kind ?? "text") === "text" && last.text === display && Math.abs(last.ts - ts) < 5000) return;
      const unread = get().thread === thread ? get().unread : { ...get().unread, [thread]: (get().unread[thread] ?? 0) + 1 };
      const message: ChatMessage =
        parsed?.kind === "gif"
          ? { id: env.id, from: "them", text: "GIF", kind: "gif", gif: { url: parsed.url, w: parsed.w, h: parsed.h }, ts, delivery: "sealed", sender: parsed.group ? env.fromName : undefined }
          : { id: env.id, from: "them", text: display, ts, delivery: "sealed", sender: parsed?.group ? env.fromName : undefined };
      commit({
        contacts,
        groups,
        unread,
        messages: { ...get().messages, [thread]: [...list, message] },
      });
      if (parsed?.group) void fillMembers(groups.find((row) => row.id === thread)?.members ?? []);
    },

    setDirect: (code, on) => set({ direct: { ...get().direct, [code]: on } }),

    startCall: () => {
      const code = get().thread;
      const contact = get().contacts.find((c) => c.code === code);
      if (!contact || contact.kind === "mesh") return;
      set({ call: { code: contact.code, name: contact.name, kind: "voice", startedAt: Date.now() }, incoming: null, remoteStream: null });
    },

    acceptCall: () => {
      const incoming = get().incoming;
      if (!incoming) return;
      set({
        call: { code: incoming.code, name: incoming.name, kind: "voice", startedAt: Date.now() },
        incoming: null,
        remoteStream: get().remoteStream,
        thread: incoming.code,
        tab: "chats",
      });
    },

    declineCall: () => set({ incoming: null }),

    setIncoming: (incoming) => set({ incoming }),

    setRemoteStream: (code, stream) => {
      const active = get().call?.code === code || get().incoming?.code === code;
      if (active) set({ remoteStream: stream });
    },

    endCall: () => {
      const call = get().call;
      if (!call) return;
      const record: CallRecord = {
        id: randomId("c", 5),
        code: call.code,
        name: call.name,
        kind: call.kind,
        startedAt: call.startedAt,
        durationSec: Math.max(1, Math.round((Date.now() - call.startedAt) / 1000)),
      };
      commit({ call: null, calls: [record, ...get().calls] });
      set({ remoteStream: null, incoming: null });
    },

    checkSeal: async () => {
      const identity = get().identity;
      if (!identity?.vaultKey) return;
      set({ sealOk: await probeSeal(identity.vaultKey) });
    },
  };
});
