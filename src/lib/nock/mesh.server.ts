import { z } from "zod";
import { getSql, type Sql } from "@/lib/db";
import { relayReadDirectory, relayReadLink, relayReadRing, relayWriteDirectory, relayWriteLink, relayWriteMail, relayWriteRing } from "./relay.server";

const CODE = z.string().regex(/^\d{4}$/);
const DEVICE = z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/);
const USER = z.string().regex(/^[a-z0-9._]{3,18}$/);
const pubSchema = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: z.string().min(8).max(128),
  y: z.string().min(8).max(128),
});

const registerSchema = z.object({
  op: z.literal("register"),
  code: CODE,
  username: USER,
  deviceId: DEVICE,
  publicJwk: pubSchema,
  signJwk: pubSchema,
});

const touchSchema = z.object({
  op: z.literal("touch"),
  code: CODE,
  deviceId: DEVICE,
});

const sendSchema = z.object({
  op: z.literal("send"),
  fromCode: CODE,
  deviceId: DEVICE,
  toCode: CODE,
  envelope: z
    .object({
      t: z.literal("msg"),
      id: z.string().regex(/^[a-zA-Z0-9_-]{6,40}$/),
      iv: z.string().min(8).max(64),
      ct: z.string().min(8).max(12000),
      fromCode: CODE,
      fromName: z.string().min(1).max(32),
      fromPub: pubSchema,
      signPub: pubSchema,
      ts: z.number().int(),
      v: z.literal(2),
      sig: z.string().min(8).max(256),
    })
    .refine((env) => JSON.stringify(env).length <= 16_000, { message: "too large" }),
});

const LINK_CODE = z.string().regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);

const linkSchema = z.object({
  op: z.literal("link"),
  code: CODE,
  deviceId: DEVICE,
  id: z.string().regex(/^[a-f0-9]{32}$/),
  link: LINK_CODE,
  payload: z.string().min(20).max(500_000),
});

const installSchema = z.object({
  op: z.literal("install"),
  code: CODE,
  deviceId: DEVICE,
  installId: z.string().regex(/^[a-f0-9]{16}$/),
  name: z.string().min(1).max(32),
});

const forgetSchema = z.object({
  op: z.literal("forget"),
  code: CODE,
  deviceId: DEVICE,
  installId: z.string().regex(/^[a-f0-9]{16}$/),
});

const wipedSchema = z.object({
  op: z.literal("wiped"),
  code: CODE,
  deviceId: DEVICE,
  installId: z.string().regex(/^[a-f0-9]{16}$/),
});

const ringSchema = z.object({
  op: z.literal("ring"),
  fromCode: CODE,
  deviceId: DEVICE,
  toCode: CODE,
  name: z.string().min(1).max(32),
  kind: z.enum(["voice", "end"]),
  at: z.number().int().positive(),
});

const postSchema = z.discriminatedUnion("op", [
  registerSchema,
  touchSchema,
  sendSchema,
  linkSchema,
  installSchema,
  forgetSchema,
  wipedSchema,
  ringSchema,
]);

const globalRef = globalThis as typeof globalThis & {
  __nockSchemaPromise__?: Promise<void>;
};

function ensureSchema(sql: Sql): Promise<void> {
  globalRef.__nockSchemaPromise__ ??= (async () => {
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_directory (
         code TEXT PRIMARY KEY,
         username TEXT NOT NULL UNIQUE,
         device_id TEXT NOT NULL,
         public_jwk TEXT NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_mail (
         id BIGSERIAL PRIMARY KEY,
         to_code TEXT NOT NULL,
         from_code TEXT NOT NULL,
         payload TEXT NOT NULL,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
    await sql.query(`CREATE INDEX IF NOT EXISTS nock_mail_inbox ON nock_mail (to_code, id)`);
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_ring (
         to_code TEXT PRIMARY KEY,
         from_code TEXT NOT NULL,
         name TEXT NOT NULL,
         kind TEXT NOT NULL,
         at BIGINT NOT NULL,
         expires_at TIMESTAMPTZ NOT NULL
       )`,
    );
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_link (
         id TEXT PRIMARY KEY,
         payload TEXT NOT NULL,
         expires_at TIMESTAMPTZ NOT NULL
       )`,
    );
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_link_code (
         code TEXT PRIMARY KEY,
         link_id TEXT NOT NULL UNIQUE,
         created_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_install (
         code TEXT NOT NULL,
         install_id TEXT NOT NULL,
         name TEXT NOT NULL,
         last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (code, install_id)
       )`,
    );
    await sql.query(
      `CREATE TABLE IF NOT EXISTS nock_revoke (
         code TEXT NOT NULL,
         install_id TEXT NOT NULL,
         revoked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         PRIMARY KEY (code, install_id)
       )`,
    );
    await sql.query(`CREATE TABLE IF NOT EXISTS nock_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`);
    const mark = await sql.query<{ v: string }>(`SELECT v FROM nock_meta WHERE k = 'reset'`);
    if (mark[0]?.v !== "3") {
      await sql.query(`DELETE FROM nock_mail`);
      await sql.query(`DELETE FROM nock_link`);
      await sql.query(`DELETE FROM nock_directory`);
      await sql.query(
        `INSERT INTO nock_meta (k, v) VALUES ('reset', '3') ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`,
      );
    }
  })().catch((err) => {
    globalRef.__nockSchemaPromise__ = undefined;
    throw err;
  });
  return globalRef.__nockSchemaPromise__;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    },
  });
}

function duplicate(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate|unique/i.test(message);
}

async function handleRegister(
  sql: Sql,
  msg: z.infer<typeof registerSchema>,
): Promise<Response> {
  const rows = await sql.query<{ code: string; username: string; device_id: string }>(
    `SELECT code, username, device_id FROM nock_directory WHERE code = $1 OR username = $2`,
    [msg.code, msg.username],
  );
  for (const row of rows) {
    if (row.code === msg.code && row.device_id === msg.deviceId) {
      await sql.query(`UPDATE nock_directory SET last_seen = now(), public_jwk = $2 WHERE code = $1`, [
        msg.code,
        JSON.stringify({ enc: msg.publicJwk, sig: msg.signJwk }),
      ]);
      await relayWriteDirectory(msg.code, {
        username: msg.username,
        deviceId: msg.deviceId,
        publicJwk: msg.publicJwk,
        signJwk: msg.signJwk,
      });
      return json({ ok: true });
    }
    if (row.code === msg.code) return json({ error: "code" }, 409);
    if (row.username === msg.username) return json({ error: "username" }, 409);
  }
  try {
    await sql.query(
      `INSERT INTO nock_directory (code, username, device_id, public_jwk)
       VALUES ($1, $2, $3, $4)`,
      [msg.code, msg.username, msg.deviceId, JSON.stringify({ enc: msg.publicJwk, sig: msg.signJwk })],
    );
  } catch (error) {
    if (duplicate(error)) return json({ error: "username" }, 409);
    throw error;
  }
  await relayWriteDirectory(msg.code, {
    username: msg.username,
    deviceId: msg.deviceId,
    publicJwk: msg.publicJwk,
    signJwk: msg.signJwk,
  });
  return json({ ok: true });
}

async function owns(sql: Sql, code: string, deviceId: string): Promise<boolean> {
  const rows = await sql.query<{ device_id: string }>(
    `SELECT device_id FROM nock_directory WHERE code = $1`,
    [code],
  );
  if (rows[0]?.device_id === deviceId) return true;
  const relay = await relayReadDirectory(code);
  return relay?.deviceId === deviceId;
}

async function handleGet(url: URL): Promise<Response> {
  const op = url.searchParams.get("op");
  const sql = await getSql();
  await ensureSchema(sql);

  if (op === "lookup") {
    const code = CODE.safeParse(url.searchParams.get("code"));
    if (!code.success) return json({ error: "invalid" }, 400);
    const rows = await sql.query<{ username: string; public_jwk: string }>(
      `SELECT username, public_jwk FROM nock_directory WHERE code = $1`,
      [code.data],
    );
    const row = rows[0];
    if (!row) {
      const relay = await relayReadDirectory(code.data);
      if (!relay) return json({ error: "missing" }, 404);
      return json({
        code: code.data,
        username: relay.username,
        publicJwk: relay.publicJwk,
        signJwk: relay.signJwk,
      });
    }
    await sql.query(`UPDATE nock_directory SET last_seen = now() WHERE code = $1`, [code.data]);
    let publicJwk: unknown = null;
    let signJwk: unknown = null;
    try {
      const parsed = JSON.parse(row.public_jwk) as { x?: string; enc?: unknown; sig?: unknown };
      if (parsed && typeof parsed === "object" && parsed.enc && parsed.sig) {
        publicJwk = parsed.enc;
        signJwk = parsed.sig;
      } else if (parsed?.x) {
        publicJwk = parsed;
      }
    } catch {
      return json({ error: "missing" }, 404);
    }
    if (!publicJwk) return json({ error: "missing" }, 404);
    return json({ code: code.data, username: row.username, publicJwk, signJwk });
  }

  if (op === "inbox") {
    const code = CODE.safeParse(url.searchParams.get("code"));
    const deviceId = DEVICE.safeParse(url.searchParams.get("device"));
    const since = z.coerce.number().int().min(0).safeParse(url.searchParams.get("since") ?? "0");
    if (!code.success || !deviceId.success || !since.success) return json({ error: "invalid" }, 400);
    if (!(await owns(sql, code.data, deviceId.data))) return json({ error: "forbidden" }, 403);
    if (Math.random() < 0.05) {
      await sql.query(`DELETE FROM nock_mail WHERE created_at < now() - interval '7 days'`);
    }
    const rows = await sql.query<{ id: number; payload: string }>(
      `SELECT id, payload FROM nock_mail WHERE to_code = $1 AND id > $2 ORDER BY id LIMIT 50`,
      [code.data, since.data],
    );
    const messages = rows.flatMap((row) => {
      try {
        return [{ id: Number(row.id), envelope: JSON.parse(row.payload) as unknown }];
      } catch {
        return [];
      }
    });
    const rings = await sql.query<{ from_code: string; name: string; kind: string; at: string }>(
      `SELECT from_code, name, kind, at FROM nock_ring WHERE to_code = $1 AND expires_at > now()`,
      [code.data],
    );
    const stored = rings[0];
    const relay = await relayReadRing(code.data);
    const ring =
      stored && (stored.kind === "voice" || stored.kind === "end")
        ? { from: stored.from_code, name: stored.name, kind: stored.kind, at: Number(stored.at) || 0 }
        : relay;
    return json({ messages, ring });
  }

  if (op === "link") {
    const link = LINK_CODE.safeParse(url.searchParams.get("link"));
    const id = z.string().regex(/^[a-f0-9]{32}$/).safeParse(url.searchParams.get("id"));
    if (!link.success && !id.success) return json({ error: "invalid" }, 400);
    await sql.query(`DELETE FROM nock_link WHERE expires_at < now()`);
    const rows = link.success
      ? await sql.query<{ payload: string }>(
          `SELECT l.payload FROM nock_link_code c
           JOIN nock_link l ON l.id = c.link_id
           WHERE c.code = $1 AND l.expires_at > now()`,
          [link.data],
        )
      : await sql.query<{ payload: string }>(`SELECT payload FROM nock_link WHERE id = $1 AND expires_at > now()`, [id.data]);
    const row = rows[0];
    if (!row) {
      if (!link.success) return json({ error: "missing" }, 404);
      const payload = await relayReadLink(link.data);
      if (!payload) return json({ error: "missing" }, 404);
      return json({ payload });
    }
    return json({ payload: row.payload });
  }

  if (op === "devices") {
    const code = CODE.safeParse(url.searchParams.get("code"));
    const deviceId = DEVICE.safeParse(url.searchParams.get("device"));
    if (!code.success || !deviceId.success) return json({ error: "invalid" }, 400);
    if (!(await owns(sql, code.data, deviceId.data))) return json({ error: "forbidden" }, 403);
    const rows = await sql.query<{ install_id: string; name: string; seen: string }>(
      `SELECT install_id, name, EXTRACT(EPOCH FROM last_seen) * 1000 AS seen
       FROM nock_install WHERE code = $1 ORDER BY last_seen DESC`,
      [code.data],
    );
    return json({
      devices: rows.map((row) => ({ id: row.install_id, name: row.name, seen: Number(row.seen) || Date.now() })),
    });
  }

  if (op === "revoke") {
    const code = CODE.safeParse(url.searchParams.get("code"));
    const deviceId = DEVICE.safeParse(url.searchParams.get("device"));
    const installId = z.string().regex(/^[a-f0-9]{16}$/).safeParse(url.searchParams.get("install"));
    if (!code.success || !deviceId.success || !installId.success) return json({ error: "invalid" }, 400);
    if (!(await owns(sql, code.data, deviceId.data))) return json({ error: "forbidden" }, 403);
    const rows = await sql.query<{ install_id: string }>(
      `SELECT install_id FROM nock_revoke WHERE code = $1 AND install_id = $2`,
      [code.data, installId.data],
    );
    return json({ revoked: rows.length > 0 });
  }

  return json({ error: "invalid" }, 400);
}

async function handlePost(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid" }, 400);
  }
  const parsed = postSchema.safeParse(body);
  if (!parsed.success) return json({ error: "invalid" }, 400);
  const sql = await getSql();
  await ensureSchema(sql);
  const msg = parsed.data;

  if (msg.op === "register") return handleRegister(sql, msg);

  if (msg.op === "touch") {
    if (!(await owns(sql, msg.code, msg.deviceId))) return json({ error: "forbidden" }, 403);
    await sql.query(`UPDATE nock_directory SET last_seen = now() WHERE code = $1`, [msg.code]);
    return json({ ok: true });
  }

  if (msg.op === "link") {
    await sql.query(`DELETE FROM nock_link WHERE expires_at < now()`);
    try {
      await sql.query(`INSERT INTO nock_link_code (code, link_id) VALUES ($1, $2)`, [msg.link, msg.id]);
    } catch (error) {
      if (duplicate(error)) return json({ error: "code" }, 409);
      throw error;
    }
    await sql.query(
      `INSERT INTO nock_link (id, payload, expires_at) VALUES ($1, $2, now() + interval '15 minutes')
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`,
      [msg.id, msg.payload],
    );
    await relayWriteLink(msg.link, msg.payload);
    return json({ ok: true });
  }

  if (msg.op === "install") {
    if (!(await owns(sql, msg.code, msg.deviceId))) return json({ error: "forbidden" }, 403);
    const revoked = await sql.query<{ install_id: string }>(
      `SELECT install_id FROM nock_revoke WHERE code = $1 AND install_id = $2`,
      [msg.code, msg.installId],
    );
    if (revoked.length > 0) return json({ error: "revoked" }, 403);
    await sql.query(
      `INSERT INTO nock_install (code, install_id, name, last_seen) VALUES ($1, $2, $3, now())
       ON CONFLICT (code, install_id) DO UPDATE SET name = EXCLUDED.name, last_seen = now()`,
      [msg.code, msg.installId, msg.name],
    );
    return json({ ok: true });
  }

  if (msg.op === "forget") {
    if (!(await owns(sql, msg.code, msg.deviceId))) return json({ error: "forbidden" }, 403);
    await sql.query(
      `INSERT INTO nock_revoke (code, install_id) VALUES ($1, $2)
       ON CONFLICT (code, install_id) DO UPDATE SET revoked_at = now()`,
      [msg.code, msg.installId],
    );
    await sql.query(`DELETE FROM nock_install WHERE code = $1 AND install_id = $2`, [msg.code, msg.installId]);
    return json({ ok: true });
  }

  if (msg.op === "wiped") {
    if (!(await owns(sql, msg.code, msg.deviceId))) return json({ error: "forbidden" }, 403);
    await sql.query(`DELETE FROM nock_revoke WHERE code = $1 AND install_id = $2`, [msg.code, msg.installId]);
    return json({ ok: true });
  }

  if (msg.op === "ring") {
    if (!(await owns(sql, msg.fromCode, msg.deviceId))) return json({ error: "forbidden" }, 403);
    if (msg.fromCode === msg.toCode) return json({ error: "invalid" }, 400);
    const at = Math.min(msg.at, Date.now() + 5_000);
    await sql.query(
      `INSERT INTO nock_ring (to_code, from_code, name, kind, at, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '45 seconds')
       ON CONFLICT (to_code) DO UPDATE
         SET from_code = EXCLUDED.from_code, name = EXCLUDED.name, kind = EXCLUDED.kind, at = EXCLUDED.at, expires_at = EXCLUDED.expires_at`,
      [msg.toCode, msg.fromCode, msg.name.slice(0, 32), msg.kind, at],
    );
    await relayWriteRing(msg.toCode, { from: msg.fromCode, name: msg.name.slice(0, 32), kind: msg.kind, at });
    return json({ ok: true });
  }

  if (!(await owns(sql, msg.fromCode, msg.deviceId))) return json({ error: "forbidden" }, 403);
  if (msg.fromCode === msg.toCode) return json({ error: "invalid" }, 400);
  if (msg.envelope.fromCode !== msg.fromCode) return json({ error: "invalid" }, 400);
  await sql.query(`INSERT INTO nock_mail (to_code, from_code, payload) VALUES ($1, $2, $3)`, [
    msg.toCode,
    msg.fromCode,
    JSON.stringify(msg.envelope),
  ]);
  await relayWriteMail(msg.toCode, msg.envelope);
  return json({ ok: true });
}

export async function handleMesh(request: Request): Promise<Response> {
  try {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-max-age": "86400",
        },
      });
    }
    if (request.method === "GET") return await handleGet(new URL(request.url));
    if (request.method === "POST") return await handlePost(request);
    return json({ error: "method not allowed" }, 405);
  } catch (error) {
    console.error("[nock] mesh error:", error);
    return json({ error: "mesh failed" }, 500);
  }
}
