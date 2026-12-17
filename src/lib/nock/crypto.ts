import type { Identity, PrivateJwk, PublicJwk, Vault, WireEnvelope } from "./types";

const te = new TextEncoder();
const td = new TextDecoder();

export const KDF_ITERS = 210_000;

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  const size = 0x2000;
  for (let i = 0; i < bytes.length; i += size) {
    s += String.fromCharCode(...bytes.subarray(i, i + size));
  }
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomId(prefix: string, bytes = 8): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return prefix + hex(buf);
}

export function randomCode(avoid: Set<string>): string {
  const buf = new Uint8Array(2);
  for (let i = 0; i < 12; i += 1) {
    crypto.getRandomValues(buf);
    const n = ((buf[0]! << 8) | buf[1]!) % 10000;
    const code = n.toString().padStart(4, "0");
    if (!avoid.has(code)) return code;
  }
  return "0000";
}

export function randomVaultKey(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return bytesToB64(buf);
}

export function lockCodeError(value: string): string | null {
  if (value.length < 4 || value.length > 8) return "Use 4 to 8 characters. It never leaves this device.";
  return null;
}

export function passphraseError(value: string): string | null {
  return lockCodeError(value);
}

export function sameKey(a?: PublicJwk | null, b?: PublicJwk | null): boolean {
  return !!a && !!b && a.x === b.x && a.y === b.y && a.crv === b.crv;
}

export async function deviceLabel(privateJwk: PrivateJwk): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", te.encode(`nock-device-v2:${privateJwk.d}`));
  const compact = hex(new Uint8Array(hash)).slice(0, 16).toUpperCase();
  return compact.replace(/(.{4})/g, "$1 · ").trim().replace(/ ·$/, "");
}

async function ecdhPair(): Promise<{ publicJwk: PublicJwk; privateJwk: PrivateJwk }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as PublicJwk;
  const priv = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as PrivateJwk;
  return {
    publicJwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y },
    privateJwk: { kty: "EC", crv: "P-256", x: priv.x, y: priv.y, d: priv.d },
  };
}

async function ecdsaPair(): Promise<{ publicJwk: PublicJwk; privateJwk: PrivateJwk }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as PublicJwk;
  const priv = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as PrivateJwk;
  return {
    publicJwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y },
    privateJwk: { kty: "EC", crv: "P-256", x: priv.x, y: priv.y, d: priv.d },
  };
}

export async function createKeyMaterial(): Promise<{
  publicJwk: PublicJwk;
  privateJwk: PrivateJwk;
  signPublicJwk: PublicJwk;
  signPrivateJwk: PrivateJwk;
}> {
  const enc = await ecdhPair();
  const sig = await ecdsaPair();
  return {
    publicJwk: enc.publicJwk,
    privateJwk: enc.privateJwk,
    signPublicJwk: sig.publicJwk,
    signPrivateJwk: sig.privateJwk,
  };
}

async function importPrivate(jwk: PrivateJwk): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
}

async function importPublic(jwk: PublicJwk): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y },
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
}

const sharedKeys = new Map<string, Promise<CryptoKey>>();

async function sharedAes(mine: PrivateJwk, theirs: PublicJwk): Promise<CryptoKey> {
  const cacheKey = `${mine.x}:${theirs.x}`;
  const cached = sharedKeys.get(cacheKey);
  if (cached) return cached;
  const pending = deriveShared(mine, theirs);
  sharedKeys.set(cacheKey, pending);
  pending.catch(() => sharedKeys.delete(cacheKey));
  return pending;
}

async function deriveShared(mine: PrivateJwk, theirs: PublicJwk): Promise<CryptoKey> {
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: await importPublic(theirs) },
    await importPrivate(mine),
    256,
  );
  const ikm = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveBits"]);
  const left = mine.x < theirs.x ? mine.x : theirs.x;
  const right = mine.x < theirs.x ? theirs.x : mine.x;
  const okm = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: te.encode("nock-hkdf-v2"),
      info: te.encode(`nock-msg-v2:${left}:${right}`),
    },
    ikm,
    256,
  );
  return crypto.subtle.importKey("raw", okm, "AES-GCM", false, ["encrypt", "decrypt"]);
}

type Sealed = { iv: string; ct: string };

async function aesSeal(key: CryptoKey, text: string): Promise<Sealed> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, te.encode(text));
  return { iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) };
}

async function aesOpen(key: CryptoKey, sealed: Sealed): Promise<string> {
  const iv = b64ToBytes(sealed.iv);
  const ct = b64ToBytes(sealed.ct);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, ct as BufferSource);
  return td.decode(plain);
}

const vaultKeys = new Map<string, Promise<CryptoKey>>();

async function vaultCryptoKey(vaultKey: string): Promise<CryptoKey> {
  const cached = vaultKeys.get(vaultKey);
  if (cached) return cached;
  const pending = crypto.subtle.importKey("raw", b64ToBytes(vaultKey) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
  vaultKeys.set(vaultKey, pending);
  return pending;
}

function parseVault(text: string): Vault | null {
  const data = JSON.parse(text) as Vault;
  if (!data || !Array.isArray(data.contacts) || typeof data.messages !== "object") return null;
  return {
    contacts: data.contacts,
    messages: data.messages,
    calls: Array.isArray(data.calls) ? data.calls : [],
    unread: data.unread && typeof data.unread === "object" ? data.unread : {},
    groups: Array.isArray(data.groups) ? data.groups : [],
  };
}

export async function sealVault(vaultKey: string, vault: Vault): Promise<Sealed> {
  return aesSeal(await vaultCryptoKey(vaultKey), JSON.stringify(vault));
}

export async function openVault(vaultKey: string, sealed: Sealed): Promise<Vault | null> {
  try {
    return parseVault(await aesOpen(await vaultCryptoKey(vaultKey), sealed));
  } catch {
    return null;
  }
}

async function legacyStorageKey(privateJwk: PrivateJwk): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest("SHA-256", te.encode(`nock-vault:${privateJwk.d}`));
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function openLegacyVault(privateJwk: PrivateJwk, sealed: Sealed): Promise<Vault | null> {
  try {
    return parseVault(await aesOpen(await legacyStorageKey(privateJwk), sealed));
  } catch {
    return null;
  }
}

export async function sealText(identity: Identity, peer: PublicJwk, text: string): Promise<Sealed> {
  return aesSeal(await sharedAes(identity.privateJwk, peer), text);
}

export async function openText(identity: Identity, peer: PublicJwk, sealed: Sealed): Promise<string | null> {
  try {
    return await aesOpen(await sharedAes(identity.privateJwk, peer), sealed);
  } catch {
    return null;
  }
}

function canon(env: Omit<WireEnvelope, "sig">): string {
  return [
    "nock2",
    env.id,
    env.iv,
    env.ct,
    env.fromCode,
    env.fromName,
    env.fromPub.x,
    env.fromPub.y,
    env.signPub.x,
    env.signPub.y,
    String(env.ts),
  ].join("\n");
}

export async function signEnvelope(identity: Identity, env: Omit<WireEnvelope, "sig">): Promise<string> {
  const key = await crypto.subtle.importKey(
    "jwk",
    identity.signPrivateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(canon(env)));
  return bytesToB64(new Uint8Array(sig));
}

export async function verifyEnvelope(env: WireEnvelope): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: env.signPub.x, y: env.signPub.y },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const { sig, ...rest } = env;
    return crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      b64ToBytes(sig) as BufferSource,
      te.encode(canon(rest)),
    );
  } catch {
    return false;
  }
}

export type SecretBundle = {
  deviceId: string;
  privateJwk: PrivateJwk;
  signPrivateJwk: PrivateJwk;
  vaultKey: string;
};

export type WrappedSecrets = { salt: string; iv: string; ct: string };

async function passphraseKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", te.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: KDF_ITERS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function wrapSecrets(passphrase: string, secrets: SecretBundle): Promise<WrappedSecrets> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const sealed = await aesSeal(await passphraseKey(passphrase, salt), JSON.stringify(secrets));
  return { salt: bytesToB64(salt), iv: sealed.iv, ct: sealed.ct };
}

export async function unwrapSecrets(passphrase: string, wrapped: WrappedSecrets): Promise<SecretBundle | null> {
  try {
    const text = await aesOpen(await passphraseKey(passphrase, b64ToBytes(wrapped.salt)), {
      iv: wrapped.iv,
      ct: wrapped.ct,
    });
    const data = JSON.parse(text) as SecretBundle;
    if (!data?.deviceId || !data.privateJwk?.d || !data.signPrivateJwk?.d || !data.vaultKey) return null;
    return data;
  } catch {
    return null;
  }
}

export async function probeSeal(vaultKey: string): Promise<boolean> {
  const key = await vaultCryptoKey(vaultKey);
  const sealed = await aesSeal(key, "nock-seal");
  const opened = await aesOpen(key, sealed);
  return opened === "nock-seal";
}

const LINK_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function randomLinkCode(): string {
  const buf = crypto.getRandomValues(new Uint8Array(8));
  return [...buf].map((b) => LINK_ALPHABET[b % LINK_ALPHABET.length]).join("");
}

export function normalizeLinkCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(code)) return null;
  return code;
}

export function formatLinkCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

export function packLinkToken(pairing: string, packed: string): string {
  const bytes = te.encode(packed);
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return `nock1.${pairing}.${b64}`;
}

export function unpackLinkToken(raw: string): { pairing: string; packed: string } | null {
  const text = raw.trim().replace(/\s/g, "");
  const match = /^nock1\.([A-Za-z0-9]{8})\.([A-Za-z0-9_-]+)$/.exec(text);
  if (!match) return null;
  const pairing = normalizeLinkCode(match[1] ?? "");
  if (!pairing) return null;
  const b64 = (match[2] ?? "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (char) => char.charCodeAt(0));
    const packed = new TextDecoder().decode(bytes);
    if (!packed.startsWith("{")) return null;
    return { pairing, packed };
  } catch {
    return null;
  }
}

export async function linkId(pairing: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", te.encode(`nock-link:${pairing}`));
  return hex(new Uint8Array(hash)).slice(0, 32);
}

async function linkKey(passphrase: string, pairing: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", te.encode(`${passphrase}\n${pairing}`), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: te.encode("nock-link-v1"), iterations: 120_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function sealLink(passphrase: string, pairing: string, text: string): Promise<string> {
  const sealed = await aesSeal(await linkKey(passphrase, pairing), text);
  return JSON.stringify(sealed);
}

export async function openLink(passphrase: string, pairing: string, packed: string): Promise<string | null> {
  try {
    const sealed = JSON.parse(packed) as Sealed;
    if (!sealed?.iv || !sealed?.ct) return null;
    return await aesOpen(await linkKey(passphrase, pairing), sealed);
  } catch {
    return null;
  }
}
