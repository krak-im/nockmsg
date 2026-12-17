// @ts-nocheck
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = existsSync("/workspace/android") ? "/workspace" : path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const template = path.join(root, "artifacts/Nock.apk");
const fallback = path.join(root, "public/nock.apk");
const buildTools = "/opt/android-sdk/build-tools/35.0.1";
const keystore = path.join(root, "android/keystore/nock-release.jks");
const propsPath = path.join(root, "android/keystore/keystore.properties");

function header(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") return String(headers.get(name) ?? "");
  const value = headers[name] ?? headers[name.toLowerCase()];
  if (Array.isArray(value)) return String(value[0] ?? "");
  return String(value ?? "");
}

export function parseOrigin(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.username || url.password) return "";
    const name = url.hostname.toLowerCase();
    if (!/^[a-z0-9.-]+$/.test(name) || !name.includes(".")) return "";
    if (name === "localhost" || name.endsWith(".local") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(name)) return "";
    return url.origin;
  } catch {
    return "";
  }
}

export function previewOrigin() {
  const env = process.env.NOCK_SITE_ORIGIN || process.env.VITE_PUBLIC_HOSTNAME || "";
  const fromEnv = parseOrigin(env.startsWith("http") ? env : env ? `https://${env}` : "");
  if (fromEnv) return fromEnv;
  if (process.env.VERCEL_ENV === "production" || process.env.NOCK_PUBLISH === "1") {
    return "https://nockmsg.grok.me";
  }
  try {
    const log = readFileSync("/tmp/preview-proxy.log", "utf8");
    const found = [...log.matchAll(/Host: ([a-z0-9.-]+\.grok-sandbox\.com)/g)];
    const host = found.at(-1)?.[1] ?? "";
    return host ? `https://${host}` : "";
  } catch {
    return "";
  }
}

export function originFromRequest(url, headers) {
  const query = String(url ?? "").split("?")[1] ?? "";
  const fromSite = parseOrigin(new URLSearchParams(query).get("site"));
  if (fromSite) return fromSite;
  const referer = parseOrigin(header(headers, "referer"));
  if (referer) return referer;
  return requestOrigin(headers) || previewOrigin();
}

export function requestOrigin(headers) {
  const forwarded = header(headers, "x-forwarded-host");
  const host = (forwarded || header(headers, "host")).split(",")[0].trim().toLowerCase();
  const proto = header(headers, "x-forwarded-proto").split(",")[0].trim().toLowerCase() === "http" ? "http" : "https";
  if (!/^[a-z0-9.-]+(?::\d{2,5})?$/.test(host)) return "";
  const name = host.split(":")[0] ?? "";
  if (!name.includes(".") || name === "localhost" || name.endsWith(".local")) return "";
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(name)) return "";
  return `${proto}://${host}`;
}

function templateApk() {
  if (existsSync(template)) return template;
  if (existsSync(fallback)) return fallback;
  return "";
}

export function apkForOrigin(origin) {
  const base = templateApk();
  if (!base) return "";
  if (!origin || !existsSync(path.join(buildTools, "apksigner")) || !existsSync(keystore)) return fallback || base;
  const stamp = `${origin}:${statSync(base).mtimeMs}`;
  const id = createHash("sha256").update(stamp).digest("hex").slice(0, 16);
  const out = path.join(tmpdir(), `nock-${id}.apk`);
  if (existsSync(out)) return out;
  if (!stampApk(base, out, origin)) return fallback || base;
  return out;
}

function stampApk(base, out, origin) {
  const work = path.join(tmpdir(), `nock-stamp-${idSafe(origin)}`);
  mkdirSync(work, { recursive: true });
  const unpacked = path.join(work, "unaligned.apk");
  const aligned = path.join(work, "aligned.apk");
  const script = `
import zipfile, sys
src, dest, origin = sys.argv[1:]
with zipfile.ZipFile(src) as zin, zipfile.ZipFile(dest, "w") as zout:
    for item in zin.infolist():
        if item.filename.startswith("META-INF/"):
            continue
        data = zin.read(item.filename)
        if item.filename == "assets/www/index.html":
            data = data.decode("utf-8").replace("NOCK_SITE_ORIGIN", origin).encode("utf-8")
        zout.writestr(item, data)
`;
  const rewritten = spawnSync("python3", ["-c", script, base, unpacked, origin], { encoding: "utf8" });
  if (rewritten.status !== 0) return false;
  const alignedRun = spawnSync(path.join(buildTools, "zipalign"), ["-f", "-P", "16", "4", unpacked, aligned]);
  if (alignedRun.status !== 0) return false;
  const props = readFileSync(propsPath, "utf8");
  const storePass = props.match(/^storePassword=(.*)$/m)?.[1] ?? "";
  const keyPass = props.match(/^keyPassword=(.*)$/m)?.[1] ?? "";
  const signed = spawnSync(path.join(buildTools, "apksigner"), [
    "sign",
    "--ks",
    keystore,
    "--ks-key-alias",
    "nock",
    "--ks-pass",
    `pass:${storePass}`,
    "--key-pass",
    `pass:${keyPass}`,
    "--out",
    out,
    aligned,
  ]);
  return signed.status === 0 && existsSync(out);
}

function idSafe(value) {
  return value.replace(/[^a-z0-9]+/gi, "").slice(0, 24) || "site";
}
