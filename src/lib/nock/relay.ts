import type { PublicJwk, WireEnvelope } from "./types";

const RELAY = "https://kvs.ix.workers.dev/nock-mesh-7f3c9a2e1b";
const LINK_MS = 15 * 60 * 1000;
const MAIL_MS = 7 * 24 * 60 * 60 * 1000;

export type RelayDirectory = {
  username: string;
  deviceId: string;
  publicJwk: PublicJwk;
  signJwk: PublicJwk;
};

async function put(key: string, value: string): Promise<boolean> {
  try {
    const res = await fetch(`${RELAY}/${encodeURIComponent(key)}`, { method: "PUT", body: value });
    return res.ok;
  } catch {
    return false;
  }
}

async function get(key: string): Promise<string | null> {
  try {
    const res = await fetch(`${RELAY}/${encodeURIComponent(key)}`);
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

export async function relaySaveDirectory(code: string, row: RelayDirectory): Promise<"ok" | "code" | "offline"> {
  const existing = await relayLoadDirectory(code);
  if (existing && existing.deviceId !== row.deviceId) return "code";
  const saved = await put(`who-${code}`, JSON.stringify(row));
  return saved ? "ok" : "offline";
}

export async function relayLoadDirectory(code: string): Promise<RelayDirectory | null> {
  const raw = await get(`who-${code}`);
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as RelayDirectory;
    if (!row?.username || !row.deviceId || !row.publicJwk?.x || !row.signJwk?.x) return null;
    return row;
  } catch {
    return null;
  }
}

export async function relaySaveLink(code: string, payload: string): Promise<"ok" | "collision" | "offline"> {
  const raw = await get(`link-${code}`);
  if (raw) {
    try {
      const row = JSON.parse(raw) as { exp?: number; payload?: string };
      if (typeof row.exp === "number" && row.exp > Date.now()) {
        return row.payload === payload ? "ok" : "collision";
      }
    } catch {
      return "collision";
    }
  }
  const saved = await put(`link-${code}`, JSON.stringify({ exp: Date.now() + LINK_MS, payload }));
  return saved ? "ok" : "offline";
}

export async function relayLoadLink(code: string): Promise<string | null> {
  const raw = await get(`link-${code}`);
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as { exp?: number; payload?: string };
    if (typeof row.exp !== "number" || row.exp <= Date.now() || typeof row.payload !== "string") return null;
    return row.payload;
  } catch {
    return null;
  }
}

export async function relaySaveMail(toCode: string, envelope: WireEnvelope): Promise<boolean> {
  const raw = await get(`box-${toCode}`);
  let rows: { exp: number; envelope: WireEnvelope }[] = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { exp: number; envelope: WireEnvelope }[];
      if (Array.isArray(parsed)) rows = parsed.filter((row) => row?.exp > Date.now() && row.envelope?.id);
    } catch {
      rows = [];
    }
  }
  if (!rows.some((row) => row.envelope.id === envelope.id)) {
    rows.push({ exp: Date.now() + MAIL_MS, envelope });
  }
  if (rows.length > 40) rows = rows.slice(-40);
  return put(`box-${toCode}`, JSON.stringify(rows));
}

export type RelayRing = {
  from: string;
  name: string;
  kind: "voice" | "video" | "end";
  at: number;
};

export async function relaySaveRing(toCode: string, ring: RelayRing): Promise<boolean> {
  return put(`ring-${toCode}`, JSON.stringify({ ...ring, exp: Date.now() + 45_000 }));
}

export async function relayLoadRing(toCode: string): Promise<RelayRing | null> {
  const raw = await get(`ring-${toCode}`);
  if (!raw) return null;
  try {
    const row = JSON.parse(raw) as RelayRing & { exp?: number };
    if (typeof row.exp !== "number" || row.exp <= Date.now()) return null;
    if (!/^\d{4}$/.test(row.from) || (row.kind !== "voice" && row.kind !== "video" && row.kind !== "end")) return null;
    return { from: row.from, name: typeof row.name === "string" ? row.name.slice(0, 32) : row.from, kind: row.kind, at: Number(row.at) || 0 };
  } catch {
    return null;
  }
}

export async function relayLoadMail(toCode: string): Promise<WireEnvelope[]> {
  const raw = await get(`box-${toCode}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { exp: number; envelope: WireEnvelope }[];
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((row) => (row?.exp > Date.now() && row.envelope?.id ? [row.envelope] : []));
  } catch {
    return [];
  }
}
