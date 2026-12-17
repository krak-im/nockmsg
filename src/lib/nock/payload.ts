const MARK = "\u0001";
const GIF_URL = /^https:\/\/(?:i|media\d?)\.giphy\.com\/media\/[A-Za-z0-9]+\/[A-Za-z0-9]+\.gif$/;
const GROUP_ID = /^g[a-f0-9]{8,24}$/;
const CHUNK_RAW = 5400;
const MAX_BYTES = 180_000;

export type GroupMeta = { id: string; name: string; members: string[] };

export type Inbound =
  | { kind: "text"; text: string; group?: GroupMeta }
  | { kind: "gif"; url: string; w: number; h: number; group?: GroupMeta }
  | { kind: "file"; id: string; name: string; mime: string; i: number; n: number; b: string; group?: GroupMeta };

type Body = Record<string, unknown>;

function groupOf(value: unknown): GroupMeta | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as { id?: unknown; name?: unknown; members?: unknown };
  if (typeof row.id !== "string" || !GROUP_ID.test(row.id)) return undefined;
  const name = typeof row.name === "string" ? row.name.trim().slice(0, 32) : "";
  if (!name) return undefined;
  const members = Array.isArray(row.members)
    ? [...new Set(row.members.filter((code): code is string => typeof code === "string" && /^\d{4}$/.test(code)))].slice(0, 20)
    : [];
  return { id: row.id, name, members };
}

function readBody(body: Body, group?: GroupMeta): Inbound | null {
  if (body.t === "text" && typeof body.x === "string") return { kind: "text", text: body.x.slice(0, 2000), group };
  if (body.t === "gif" && typeof body.u === "string" && GIF_URL.test(body.u)) {
    return { kind: "gif", url: body.u, w: Number(body.w) || 200, h: Number(body.h) || 200, group };
  }
  if (
    body.t === "file" &&
    typeof body.id === "string" &&
    /^f[a-f0-9]{8,24}$/.test(body.id) &&
    typeof body.b === "string" &&
    typeof body.name === "string" &&
    typeof body.mime === "string"
  ) {
    const n = Number(body.n);
    const i = Number(body.i);
    if (!Number.isInteger(n) || !Number.isInteger(i) || n < 1 || n > 40 || i < 0 || i >= n) return null;
    return { kind: "file", id: body.id, name: body.name.slice(0, 80), mime: body.mime.slice(0, 80), i, n, b: body.b, group };
  }
  return null;
}

export function unpack(raw: string): Inbound | null {
  if (!raw.startsWith(MARK)) return null;
  try {
    const data = JSON.parse(raw.slice(1)) as Body;
    if (data.t === "grp") {
      const group = groupOf(data);
      if (!group || !data.body || typeof data.body !== "object") return null;
      return readBody(data.body as Body, group);
    }
    return readBody(data);
  } catch {
    return null;
  }
}

function wrap(group: GroupMeta | null, body: Body): string {
  return MARK + JSON.stringify(group ? { t: "grp", id: group.id, name: group.name, members: group.members, body } : body);
}

export function packText(text: string, group: GroupMeta | null): string {
  return wrap(group, { t: "text", x: text.slice(0, 2000) });
}

export function packGif(url: string, w: number, h: number, group: GroupMeta | null): string | null {
  const clean = url.split("?")[0] ?? "";
  if (!GIF_URL.test(clean)) return null;
  return wrap(group, { t: "gif", u: clean, w, h });
}

export function chunkBytes(bytes: Uint8Array): string[] {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_RAW) {
    const slice = bytes.subarray(i, i + CHUNK_RAW);
    let s = "";
    const size = 0x2000;
    for (let j = 0; j < slice.length; j += size) {
      s += String.fromCharCode(...slice.subarray(j, j + size));
    }
    parts.push(btoa(s));
  }
  return parts.length > 0 ? parts : [""];
}

export function packFile(id: string, name: string, mime: string, bytes: Uint8Array, group: GroupMeta | null): string[] {
  const parts = chunkBytes(bytes);
  return parts.map((b, i) => wrap(group, { t: "file", id, name: name.slice(0, 40), mime, i, n: parts.length, b }));
}

export function joinChunks(parts: Map<number, string>, n: number): Uint8Array | null {
  if (parts.size < n) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const raw = parts.get(i);
    if (!raw) return null;
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j += 1) bytes[j] = bin.charCodeAt(j);
    chunks.push(bytes);
    total += bytes.length;
  }
  if (total > MAX_BYTES) return null;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export async function fileBytes(file: File): Promise<{ bytes: Uint8Array; mime: string; name: string } | { error: string }> {
  if (file.type.startsWith("image/")) {
    try {
      const image = await compressImage(file);
      if (image.bytes.length > MAX_BYTES) return { error: "That picture is still too large." };
      return image;
    } catch {
      return { error: "Couldn't read that picture." };
    }
  }
  if (file.size > MAX_BYTES) return { error: "Keep files under 180 KB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = (file.name || "file").replace(/[/\\]/g, "").slice(0, 40) || "file";
  return { bytes, mime: file.type || "application/octet-stream", name };
}

async function compressImage(file: File): Promise<{ bytes: Uint8Array; mime: string; name: string }> {
  const bitmap = await createImageBitmap(file);
  let edge = 960;
  let quality = 0.62;
  let bytes = new Uint8Array();
  try {
    for (let pass = 0; pass < 4; pass += 1) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (!blob) break;
      bytes = new Uint8Array(await blob.arrayBuffer());
      if (bytes.length <= 120_000) break;
      edge = Math.round(edge * 0.7);
      quality = Math.max(0.4, quality - 0.08);
    }
  } finally {
    bitmap.close();
  }
  if (bytes.length === 0) throw new Error("compress");
  const name = `${(file.name || "photo").replace(/\.[^.]+$/, "").slice(0, 32) || "photo"}.jpg`;
  return { bytes, mime: "image/jpeg", name };
}
