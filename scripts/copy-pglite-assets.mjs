import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(root, ".vercel/output/functions/__server.func/_libs");
const src = join(root, "node_modules/@electric-sql/pglite/dist");

if (!existsSync(dest)) {
  console.log("[pglite] server bundle not found, skipping asset copy");
  process.exit(0);
}

const names = readdirSync(src).filter((name) => /\.(wasm|data|so)$/.test(name));
for (const name of names) {
  copyFileSync(join(src, name), join(dest, name));
}
console.log(`[pglite] copied ${names.length} runtime files into the server bundle`);

const apk = join(root, "public/nock.apk");
const funcRoot = join(root, ".vercel/output/functions/__server.func");
if (existsSync(apk) && existsSync(funcRoot)) {
  copyFileSync(apk, join(funcRoot, "nock.apk"));
  console.log("[apk] copied Nock.apk into the server bundle");
}
