import { P2PRoom } from "@/lib/multiplayer";
import { relayLoadDirectory, relayLoadLink, relayLoadMail, relayLoadRing, relaySaveDirectory, relaySaveLink, relaySaveMail, relaySaveRing } from "./relay";
import type { Identity, PublicJwk, WireEnvelope } from "./types";

type Hooks = {
  onEnvelope: (env: WireEnvelope) => void;
  onDirect: (code: string, connected: boolean) => void;
  onCall?: (code: string, name: string, kind: "voice" | "video" | "end") => void;
  onRemoteStream?: (code: string, stream: MediaStream) => void;
  onPump?: () => void;
};

type Link = {
  inbox: P2PRoom;
  outbounds: Map<string, P2PRoom>;
  peerCode: Map<string, string>;
};

let link: Link | null = null;
let hooks: Hooks | null = null;
let activeIdentity: Identity | null = null;
let since = 0;
const seenRelay = new Set<string>();
const seenBody = new Set<string>();
let seenRing = "";
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let stopped = true;
const remoteStreams = new Map<string, MediaStream>();
const callRooms = new Map<string, P2PRoom>();

function isEnvelope(value: unknown): value is WireEnvelope {
  if (!value || typeof value !== "object") return false;
  const env = value as WireEnvelope;
  return env.t === "msg" && env.v === 2 && typeof env.id === "string" && typeof env.ct === "string" && typeof env.sig === "string" && typeof env.fromCode === "string";
}

function notePeer(peerId: string, code: string, connected: boolean) {
  if (!link) return;
  link.peerCode.set(peerId, code);
  hooks?.onDirect(code, connected);
  const stream = remoteStreams.get(peerId);
  if (stream) hooks?.onRemoteStream?.(code, stream);
}

function handleData(fromPeer: string, data: unknown) {
  if (!data || typeof data !== "object") return;
  const msg = data as { t?: string; code?: string; name?: string; kind?: string; env?: unknown };
  if (msg.t === "hello" && typeof msg.code === "string") {
    notePeer(fromPeer, msg.code, true);
    return;
  }
  if (msg.t === "call" && (msg.kind === "voice" || msg.kind === "video" || msg.kind === "end") && typeof msg.code === "string") {
    notePeer(fromPeer, msg.code, true);
    hooks?.onCall?.(msg.code, typeof msg.name === "string" ? msg.name : msg.code, msg.kind);
    return;
  }
  if (msg.t === "msg" && isEnvelope(data)) {
    notePeer(fromPeer, data.fromCode, true);
    hooks?.onEnvelope(data);
  }
}

function sayHello(room: P2PRoom, identity: Identity) {
  room.send({
    t: "hello",
    code: identity.code,
    name: identity.username,
    pub: identity.publicJwk,
  });
}

export function ensureOutbound(code: string) {
  if (!link || !activeIdentity || link.outbounds.has(code) || stopped) return;
  const identity = activeIdentity;
  const room = new P2PRoom({
    room: `c${code}`,
    selfId: identity.deviceId,
    name: identity.username,
    onMessage: (from, data, channel) => {
      if (channel === "reliable") handleData(from, data);
    },
    onTrack: (peerId, stream) => {
      remoteStreams.set(peerId, stream);
      hooks?.onRemoteStream?.(code, stream);
    },
    onPeersChanged: (peers) => {
      const up = peers.some((p) => p.connectionState === "connected");
      hooks?.onDirect(code, up);
      if (up) {
        sayHello(room, identity);
        hooks?.onPump?.();
      }
    },
  });
  void room.join();
  link.outbounds.set(code, room);
}

async function pullInbox(identity: Identity) {
  const params = new URLSearchParams({
    op: "inbox",
    code: identity.code,
    device: identity.deviceId,
    since: String(since),
  });
  try {
    const res = await fetch(`/api/mesh?${params}`);
    if (res.ok) {
      const body = (await res.json()) as {
        messages?: { id: number; envelope: unknown }[];
        ring?: { from?: string; name?: string; kind?: string; at?: number } | null;
      };
      for (const row of body.messages ?? []) {
        since = Math.max(since, Number(row.id) || 0);
        if (isEnvelope(row.envelope)) {
          seenRelay.add(row.envelope.id);
          seenBody.add(`${row.envelope.fromCode}:${row.envelope.iv}:${row.envelope.ct}`);
          hooks?.onEnvelope(row.envelope);
        }
      }
      noteRing(identity, body.ring);
    }
  } catch {
    // The site inbox can miss mail when instances do not share memory. The public mailbox is the fallback.
  }
  for (const envelope of await relayLoadMail(identity.code)) {
    if (!isEnvelope(envelope)) continue;
    const body = `${envelope.fromCode}:${envelope.iv}:${envelope.ct}`;
    if (seenRelay.has(envelope.id) || seenBody.has(body)) {
      seenRelay.add(envelope.id);
      seenBody.add(body);
      continue;
    }
    seenRelay.add(envelope.id);
    seenBody.add(body);
    hooks?.onEnvelope(envelope);
  }
  noteRing(identity, await relayLoadRing(identity.code));
}

function noteRing(identity: Identity, ring: { from?: string; name?: string; kind?: string; at?: number } | null | undefined) {
  if (!ring || ring.from === identity.code) return;
  if (ring.kind !== "voice" && ring.kind !== "end") return;
  if (!/^\d{4}$/.test(ring.from ?? "")) return;
  const stamp = `${ring.from}:${ring.kind}:${ring.at || 0}`;
  if (stamp === seenRing) return;
  seenRing = stamp;
  hooks?.onCall?.(ring.from!, typeof ring.name === "string" && ring.name ? ring.name : ring.from!, ring.kind);
}

function schedulePoll(identity: Identity) {
  if (stopped) return;
  pollTimer = setTimeout(() => {
    void pullInbox(identity)
      .catch(() => undefined)
      .finally(() => {
        hooks?.onPump?.();
        schedulePoll(identity);
      });
  }, 1000);
}

export function startMesh(identity: Identity, next: Hooks): () => void {
  stopMesh();
  stopped = false;
  hooks = next;
  activeIdentity = identity;
  since = 0;
  seenRing = "";
  const inbox = new P2PRoom({
    room: `c${identity.code}`,
    selfId: identity.deviceId,
    name: identity.username,
    onMessage: (from, data, channel) => {
      if (channel === "reliable") handleData(from, data);
    },
    onTrack: (peerId, stream) => {
      remoteStreams.set(peerId, stream);
      const friend = link?.peerCode.get(peerId);
      if (friend) hooks?.onRemoteStream?.(friend, stream);
    },
    onPeersChanged: (peers) => {
      for (const peer of peers) {
        const code = link?.peerCode.get(peer.id);
        if (code) hooks?.onDirect(code, peer.connectionState === "connected");
      }
    },
  });
  link = { inbox, outbounds: new Map(), peerCode: new Map() };
  void inbox.join().then(() => {
    if (!stopped) sayHello(inbox, identity);
  });
  void publishIdentity(identity).catch(() => undefined);
  void fetch("/api/mesh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op: "touch", code: identity.code, deviceId: identity.deviceId }),
  }).catch(() => undefined);
  void pullInbox(identity).catch(() => undefined);
  schedulePoll(identity);
  return stopMesh;
}

export function stopMesh() {
  stopped = true;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  link?.inbox.close();
  link?.outbounds.forEach((room) => room.close());
  callRooms.forEach((room) => room.close());
  callRooms.clear();
  link = null;
  hooks = null;
  activeIdentity = null;
}

export async function publishIdentity(identity: Identity): Promise<"ok" | "username" | "code" | "offline"> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch("/api/mesh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "register",
        code: identity.code,
        username: identity.username,
        deviceId: identity.deviceId,
        publicJwk: identity.publicJwk,
        signJwk: identity.signPublicJwk,
      }),
      signal: controller.signal,
    });
    if (res.ok) {
      await relaySaveDirectory(identity.code, {
        username: identity.username,
        deviceId: identity.deviceId,
        publicJwk: identity.publicJwk,
        signJwk: identity.signPublicJwk,
      }).catch(() => "offline");
      return "ok";
    }
    if (res.status === 409) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return body?.error === "code" ? "code" : "username";
    }
    const relay = await relaySaveDirectory(identity.code, {
      username: identity.username,
      deviceId: identity.deviceId,
      publicJwk: identity.publicJwk,
      signJwk: identity.signPublicJwk,
    });
    return relay === "ok" ? "ok" : relay === "code" ? "code" : "offline";
  } catch {
    const relay = await relaySaveDirectory(identity.code, {
      username: identity.username,
      deviceId: identity.deviceId,
      publicJwk: identity.publicJwk,
      signJwk: identity.signPublicJwk,
    }).catch(() => "offline" as const);
    return relay === "ok" ? "ok" : relay === "code" ? "code" : "offline";
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupCode(
  code: string,
): Promise<{ username: string; publicJwk: PublicJwk; signJwk: PublicJwk | null } | null> {
  try {
    const res = await fetch(`/api/mesh?op=lookup&code=${code}`);
    if (res.ok) {
      const body = (await res.json()) as { username?: string; publicJwk?: PublicJwk; signJwk?: PublicJwk | null };
      if (body.username && body.publicJwk?.x && body.publicJwk?.y) {
        const signJwk = body.signJwk?.x && body.signJwk?.y ? body.signJwk : null;
        return { username: body.username, publicJwk: body.publicJwk, signJwk };
      }
    }
  } catch {
    // The site did not answer. The public mesh is the fallback.
  }
  const relay = await relayLoadDirectory(code).catch(() => null);
  return relay ? { username: relay.username, publicJwk: relay.publicJwk, signJwk: relay.signJwk } : null;
}

export async function publishLink(
  code: string,
  deviceId: string,
  id: string,
  payload: string,
  link: string,
): Promise<"ok" | "collision" | "offline"> {
  try {
    const res = await fetch("/api/mesh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "link", code, deviceId, id, payload, link }),
    });
    if (res.status === 409) return "collision";
    let localOk = false;
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      localOk = body?.ok === true;
    }
    let relay = await relaySaveLink(link, payload);
    if (relay === "offline") relay = await relaySaveLink(link, payload);
    if (localOk) return "ok";
    if (relay === "collision") return "collision";
    if (relay === "ok") return "ok";
    return "offline";
  } catch {
    const relay = await relaySaveLink(link, payload);
    if (relay === "ok" || relay === "collision") return relay;
    return relaySaveLink(link, payload);
  }
}

export async function publishInstall(code: string, deviceId: string, installId: string, name: string): Promise<boolean> {
  try {
    const res = await fetch("/api/mesh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "install", code, deviceId, installId, name }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchInstalls(code: string, deviceId: string): Promise<{ id: string; name: string; seen: number }[] | null> {
  try {
    const res = await fetch(`/api/mesh?op=devices&code=${code}&device=${deviceId}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { devices?: { id?: string; name?: string; seen?: number }[] };
    if (!Array.isArray(body.devices)) return null;
    return body.devices.flatMap((row) =>
      row.id && row.name ? [{ id: row.id, name: row.name, seen: row.seen || Date.now() }] : [],
    );
  } catch {
    return null;
  }
}

export async function forgetInstall(code: string, deviceId: string, installId: string): Promise<boolean> {
  try {
    const res = await fetch("/api/mesh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "forget", code, deviceId, installId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchRevoke(code: string, deviceId: string, installId: string): Promise<boolean | null> {
  try {
    const res = await fetch(`/api/mesh?op=revoke&code=${code}&device=${deviceId}&install=${installId}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { revoked?: boolean };
    return body.revoked === true;
  } catch {
    return null;
  }
}

export async function clearRevoke(code: string, deviceId: string, installId: string): Promise<boolean> {
  try {
    const res = await fetch("/api/mesh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "wiped", code, deviceId, installId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchLink(link: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/mesh?op=link&link=${link}`);
    if (!res.ok) return relayLoadLink(link);
    const body = (await res.json()) as { payload?: string };
    if (typeof body.payload === "string") return body.payload;
    return relayLoadLink(link);
  } catch {
    return relayLoadLink(link);
  }
}

function callRoomId(a: string, b: string): string {
  return `k${[a, b].sort().join("")}`;
}

function ensureCallRoom(code: string): P2PRoom | null {
  if (!activeIdentity || stopped) return null;
  const id = callRoomId(activeIdentity.code, code);
  const existing = callRooms.get(id);
  if (existing) return existing;
  const mine = activeIdentity;
  const room = new P2PRoom({
    room: id,
    selfId: mine.deviceId,
    name: mine.username,
    onTrack: (_peer, remote) => hooks?.onRemoteStream?.(code, remote),
  });
  void room.join();
  callRooms.set(id, room);
  return room;
}

export function openCall(code: string): void {
  ensureCallRoom(code);
}

export function setCallMedia(code: string, stream: MediaStream | null): void {
  if (!activeIdentity) return;
  if (!stream) {
    const existing = callRooms.get(callRoomId(activeIdentity.code, code));
    existing?.setLocalStream(null);
    existing?.close();
    callRooms.delete(callRoomId(activeIdentity.code, code));
    return;
  }
  ensureCallRoom(code)?.setLocalStream(stream);
}

export function signalCall(code: string, kind: "voice" | "video" | "end"): void {
  if (!activeIdentity || !/^\d{4}$/.test(code) || code === activeIdentity.code) return;
  const tone = kind === "end" ? "end" : "voice";
  ensureOutbound(code);
  link?.outbounds.get(code)?.send({
    t: "call",
    kind: tone,
    code: activeIdentity.code,
    name: activeIdentity.username,
  });
  const at = Date.now();
  const name = activeIdentity.username;
  void relaySaveRing(code, { from: activeIdentity.code, name, kind: tone, at });
  void fetch("/api/mesh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      op: "ring",
      fromCode: activeIdentity.code,
      deviceId: activeIdentity.deviceId,
      toCode: code,
      name,
      kind: tone,
      at,
    }),
  }).catch(() => undefined);
}

export async function deliverLive(identity: Identity, toCode: string, envelope: WireEnvelope): Promise<boolean> {
  ensureOutbound(toCode);
  const direct = link?.outbounds.get(toCode)?.send(envelope) ?? false;
  try {
    const res = await fetch("/api/mesh", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        op: "send",
        fromCode: identity.code,
        deviceId: identity.deviceId,
        toCode,
        envelope,
      }),
    });
    let mailed = await relaySaveMail(toCode, envelope);
    if (!mailed) mailed = await relaySaveMail(toCode, envelope);
    let localOk = false;
    if (res.ok) {
      const body = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      localOk = body?.ok === true;
    }
    return direct || localOk || mailed;
  } catch {
    let mailed = await relaySaveMail(toCode, envelope);
    if (!mailed) mailed = await relaySaveMail(toCode, envelope);
    return direct || mailed;
  }
}
