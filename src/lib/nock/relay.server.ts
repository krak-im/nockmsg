import type { PublicJwk, WireEnvelope } from "./types";

const RELAY = "https://kvs.ix.workers.dev/nock-mesh-7f3c9a2e1b";
const LINK_MS = 15 * 60 * 1000;
const MAIL_MS = 7 * 24 * 60 * 60 * 1000;
const RTC_MS = 60 * 1000;

type DirectoryRow = {
  username: string;
  deviceId: string;
  publicJwk: PublicJwk;
  signJwk: PublicJwk;
};

type MailRow = { exp: number; envelope: WireEnvelope };

type RtcSignal = {
  id: number;
  from: string;
  to: string;
  kind: "offer" | "answer" | "ice";
  payload: unknown;
  at: number;
};

type RtcPeer = { id: string; name: string; seen: number };

type RtcRoom = { peers: RtcPeer[]; signals: RtcSignal[]; nextId: number; rev: string };

async function relayFetch(key: string, init?: RequestInit): Promise<Response | null> {
  try {
    return await fetch(`${RELAY}/${encodeURIComponent(key)}`, {
      ...init,
      headers: { "user-agent": "NockSite/2.1.4", ...(init?.headers ?? {}) },
    });
  } catch {
    return null;
  }
}

async function relayGet(key: string): Promise<string | null> {
  const res = await relayFetch(key);
  if (!res?.ok) return null;
  const text = await res.text();
  return text.length > 0 ? text : null;
}

export async function relayWriteRing(
  toCode: string,
  ring: { from: string; name: string; kind: "voice" | "end"; at: number },
): Promise<boolean> {
  return relayPut(`ring-${toCode}`, JSON.stringify({ ...ring, exp: Date.now() + 45_000 }));
}

export async function relayReadRing(
  toCode: string,
): Promise<{ from: string; name: string; kind: "voice" | "end"; at: number } | null> {
  const raw = await relayGet(`ring-${toCode}`);
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as { from?: string; name?: string; kind?: string; at?: number; exp?: number };
    if (typeof row.exp !== "number" || row.exp <= Date.now()) return null;
    if (!/^\d{4}$/.test(row.from ?? "") || (row.kind !== "voice" && row.kind !== "end")) return null;
    return {
      from: row.from!,
      name: typeof row.name === "string" ? row.name.slice(0, 32) : row.from!,
      kind: row.kind,
      at: Number(row.at) || 0,
    };
  } catch {
    return null;
  }
}

async function relayPut(key: string, value: string): Promise<boolean> {
  const res = await relayFetch(key, { method: "PUT", body: value });
  return res?.ok === true;
}

export async function relayReadDirectory(code: string): Promise<DirectoryRow | null> {
  const raw = await relayGet(`who-${code}`);
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as DirectoryRow;
    if (!row?.username || !row.deviceId || !row.publicJwk?.x || !row.signJwk?.x) return null;
    return row;
  } catch {
    return null;
  }
}

export async function relayWriteDirectory(code: string, row: DirectoryRow): Promise<void> {
  const existing = await relayReadDirectory(code);
  if (existing && existing.deviceId !== row.deviceId) return;
  await relayPut(`who-${code}`, JSON.stringify(row));
}

export async function relayWriteLink(link: string, payload: string): Promise<boolean> {
  const raw = await relayGet(`link-${link}`);
  if (raw) {
    try {
      const row = JSON.parse(raw) as { exp?: number; payload?: string };
      if (typeof row.exp === "number" && row.exp > Date.now() && row.payload !== payload) return false;
    } catch {
      return false;
    }
  }
  return relayPut(`link-${link}`, JSON.stringify({ exp: Date.now() + LINK_MS, payload }));
}

export async function relayReadLink(link: string): Promise<string | null> {
  const raw = await relayGet(`link-${link}`);
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as { exp?: number; payload?: string };
    if (typeof row.exp !== "number" || row.exp <= Date.now() || typeof row.payload !== "string") return null;
    return row.payload;
  } catch {
    return null;
  }
}

export async function relayWriteMail(toCode: string, envelope: WireEnvelope): Promise<boolean> {
  const raw = await relayGet(`box-${toCode}`);
  let rows: MailRow[] = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as MailRow[];
      if (Array.isArray(parsed)) rows = parsed.filter((row) => row?.exp > Date.now() && row.envelope?.id);
    } catch {
      rows = [];
    }
  }
  if (!rows.some((row) => row.envelope.id === envelope.id)) {
    rows.push({ exp: Date.now() + MAIL_MS, envelope });
  }
  if (rows.length > 40) rows = rows.slice(-40);
  return relayPut(`box-${toCode}`, JSON.stringify(rows));
}

async function readRoom(room: string): Promise<RtcRoom> {
  const raw = await relayGet(`rtc-${room}`);
  if (!raw) return { peers: [], signals: [], nextId: 1, rev: "" };
  try {
    const parsed = JSON.parse(raw) as RtcRoom;
    const now = Date.now();
    return {
      peers: Array.isArray(parsed.peers) ? parsed.peers.filter((peer) => peer?.id && peer.seen > now - 30_000) : [],
      signals: Array.isArray(parsed.signals) ? parsed.signals.filter((signal) => signal?.at > now - RTC_MS) : [],
      nextId: Number(parsed.nextId) > 0 ? Number(parsed.nextId) : 1,
      rev: typeof parsed.rev === "string" ? parsed.rev : "",
    };
  } catch {
    return { peers: [], signals: [], nextId: 1, rev: "" };
  }
}

async function writeRoom(room: string, state: RtcRoom): Promise<void> {
  await relayPut(`rtc-${room}`, JSON.stringify(state));
}

async function updateRoom(room: string, mutate: (state: RtcRoom) => void): Promise<RtcRoom> {
  let latest = await readRoom(room);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const state = await readRoom(room);
    mutate(state);
    state.rev = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    await writeRoom(room, state);
    latest = await readRoom(room);
    if (latest.rev === state.rev) return latest;
  }
  return latest;
}

export async function relayTouchPeer(room: string, peer: string, name: string): Promise<RtcRoom> {
  return updateRoom(room, (state) => {
    const now = Date.now();
    const existing = state.peers.find((row) => row.id === peer);
    if (existing) {
      existing.name = name;
      existing.seen = now;
    } else {
      state.peers.push({ id: peer, name, seen: now });
    }
  });
}

export async function relayLeavePeer(room: string, peer: string): Promise<void> {
  await updateRoom(room, (state) => {
    state.peers = state.peers.filter((row) => row.id !== peer);
  });
}

export async function relayAddSignal(
  room: string,
  from: string,
  to: string,
  kind: "offer" | "answer" | "ice",
  payload: unknown,
): Promise<void> {
  await updateRoom(room, (state) => {
    const id = state.nextId;
    state.signals.push({ id, from, to, kind, payload, at: Date.now() });
    state.nextId += 1;
    if (state.signals.length > 200) state.signals = state.signals.slice(-200);
  });
}
