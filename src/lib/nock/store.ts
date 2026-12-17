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
import { meshByCode, RESERVED_CODES, RESERVED_NAMES } from "./peers";
import { meshReply } from "./replies";
import type {
  CallKind,
  CallRecord,
  ChatMessage,
  Contact,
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

const EMPTY: Vault = { contacts: [], messages: {}, calls: [], unread: {} };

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

function uniqueMessages(all: Record<string, ChatMessage[]>): Record<string, ChatMessage[]> {
  const out: Record<string, ChatMessage[]> = {};
  for (const [raw, list] of Object.entries(all)) {
    const code = raw.replace(/\D/g, "").slice(0, 4);
    if (code.length !== 4 || !Array.isArray(list)) continue;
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

function tidyVault(vault: Vault): Vault {
  const messages = uniqueMessages(vault.messages ?? {});
  const collapsed: Record<string, ChatMessage[]> = {};
  for (const [code, list] of Object.entries(messages)) {
    const next: ChatMessage[] = [];
    for (const message of list) {
      const prev = next[next.length - 1];
      if (prev && prev.from === message.from && prev.text === message.text && Math.abs(prev.ts - message.ts) < 8000) continue;
      next.push(message);
    }
    collapsed[code] = next;
  }
  return {
    contacts: uniqueContacts(vault.contacts ?? []),
    messages: collapsed,
    calls: Array.isArray(vault.calls) ? vault.calls : [],
    unread: vault.unread && typeof vault.unread === "object" ? vault.unread : {},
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
  saveChain = saveChain
    .then(async () => {
      const sealed = await sealVault(identity.vaultKey, vault);
      localStorage.setItem(VAULT_KEY, JSON.stringify(sealed));
    })
    .catch(() => undefined);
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

export const useNock = create<State>((set, get) => {
  const commit = (partial: Partial<State>) => {
    const next = { ...partial };
    if (next.contacts) next.contacts = uniqueContacts(next.contacts);
    if (next.messages) next.messages = uniqueMessages(next.messages);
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
      thread: null,
      call: null,
      typing: null,
      direct: {},
      sealOk: null,
    });
    await flushPending();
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
        const contact = get().contacts.find((row) => row.code === code);
        if (!contact || contact.kind === "mesh" || !contact.publicJwk || !contact.signPublicJwk) continue;
        for (const message of list) {
          if (message.from !== "me" || (message.delivery !== "pending" && message.delivery !== "held")) continue;
          const sealed = await sealText(identity, contact.publicJwk, message.text);
          const unsigned = {
            t: "msg" as const,
            v: 2 as const,
            id: message.id,
            iv: sealed.iv,
            ct: sealed.ct,
            fromCode: identity.code,
            fromName: identity.username,
            fromPub: identity.publicJwk,
            signPub: identity.signPublicJwk,
            ts: message.ts,
          };
          const env: WireEnvelope = { ...unsigned, sig: await signEnvelope(identity, unsigned) };
          const ok = await deliverLive(identity, code, env);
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
      const contact = get().contacts.find((c) => c.code === code);
      if (!contact) return;
      const message: ChatMessage = {
        id: randomId("m", 6),
        from: "me",
        text: trimmed.slice(0, 2000),
        ts: Date.now(),
        delivery: contact.kind === "mesh" ? "device" : "pending",
      };
      const prev = get().messages[code] ?? [];
      commit({ messages: { ...get().messages, [code]: [...prev, message] } });

      if (contact.kind === "mesh") {
        const delay = 700 + Math.min(trimmed.length * 14, 1100);
        set({ typing: code });
        window.setTimeout(() => {
          if (get().typing === code) set({ typing: null });
          if (!get().contacts.some((c) => c.code === code)) return;
          const turn = (get().messages[code] ?? []).length;
          const reply: ChatMessage = {
            id: randomId("m", 6),
            from: "them",
            text: meshReply(code, trimmed, turn),
            ts: Date.now(),
            delivery: "device",
          };
          const list = get().messages[code] ?? [];
          const unread = get().thread === code ? get().unread : { ...get().unread, [code]: (get().unread[code] ?? 0) + 1 };
          commit({
            messages: { ...get().messages, [code]: [...list, reply] },
            unread,
          });
        }, delay);
        return;
      }

      if (!contact.publicJwk || !contact.signPublicJwk) return;
      const sealed = await sealText(identity, contact.publicJwk, message.text);
      const unsigned = {
        t: "msg" as const,
        v: 2 as const,
        id: message.id,
        iv: sealed.iv,
        ct: sealed.ct,
        fromCode: identity.code,
        fromName: identity.username,
        fromPub: identity.publicJwk,
        signPub: identity.signPublicJwk,
        ts: message.ts,
      };
      const env: WireEnvelope = { ...unsigned, sig: await signEnvelope(identity, unsigned) };
      const ok = await deliverLive(identity, code, env);
      if (!ok) return;
      const list = (get().messages[code] ?? []).map((m) =>
        m.id === message.id ? { ...m, delivery: "sealed" as const } : m,
      );
      commit({ messages: { ...get().messages, [code]: list } });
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
      const already = Object.values(get().messages).some((list) => list.some((m) => m.id === env.id));
      if (already) return;
      let contacts = uniqueContacts(get().contacts);
      const known = contacts.find((c) => c.code === code);
      if (known?.kind === "mesh") return;
      if (known?.publicJwk && !sameKey(known.publicJwk, env.fromPub)) return;
      if (known?.signPublicJwk && !sameKey(known.signPublicJwk, env.signPub)) return;
      const text = await openText(identity, known?.publicJwk ?? env.fromPub, { iv: env.iv, ct: env.ct });
      if (!text) return;
      contacts = uniqueContacts(get().contacts);
      if (!contacts.some((c) => c.code === code)) {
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
      const list = get().messages[code] ?? [];
      if (list.some((m) => m.id === env.id)) return;
      const ts = env.ts || Date.now();
      const last = list[list.length - 1];
      if (last && last.from === "them" && last.text === text && Math.abs(last.ts - ts) < 5000) return;
      const unread =
        get().thread === code ? get().unread : { ...get().unread, [code]: (get().unread[code] ?? 0) + 1 };
      commit({
        contacts,
        unread,
        messages: {
          ...get().messages,
          [code]: [...list, { id: env.id, from: "them", text, ts, delivery: "sealed" }],
        },
      });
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
