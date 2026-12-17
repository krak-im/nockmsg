import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, watch, writeFileSync } from "node:fs";
import path from "node:path";

const root = "/workspace";
const sdk = "/opt/android-sdk/build-tools/35.0.1/aapt2";
const stampPath = "/tmp/nock-apk-stamp";
const apkPath = path.join(root, "public/nock.apk");
const inputs = [
  "android/app/src",
  "android/app/res",
  "android/build-apk.sh",
  "src/lib/nock",
  "src/components/nock",
  "src/routes/api/android.ts",
];

if (!existsSync(sdk)) {
  console.log("[apk] Android SDK not present. Keeping the Nock.apk already on the site.");
  process.exit(0);
}

function filesIn(target) {
  const full = path.join(root, target);
  if (!existsSync(full)) return [];
  const stat = statSync(full);
  if (stat.isFile()) return [full];
  const out = [];
  for (const name of readdirSync(full)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    out.push(...filesIn(path.join(target, name)));
  }
  return out;
}

function digest() {
  const hash = createHash("sha256");
  const files = inputs.flatMap((item) => filesIn(item)).sort();
  for (const file of files) {
    hash.update(path.relative(root, file));
    hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

function runBuild() {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", ["android/build-apk.sh"], { cwd: root, stdio: "inherit" });
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`apk build exited ${code}`));
    });
  });
}

let building = false;
let again = false;

async function sync() {
  if (building) {
    again = true;
    return;
  }
  building = true;
  try {
    do {
      again = false;
      const next = digest();
      const prev = existsSync(stampPath) ? readFileSync(stampPath, "utf8").trim() : "";
      if (prev === next && existsSync(apkPath)) {
        console.log("[apk] download already matches the site.");
        continue;
      }
      console.log("[apk] rebuilding the Android download.");
      await runBuild();
      writeFileSync(stampPath, next);
      console.log("[apk] site download updated.");
    } while (again);
  } finally {
    building = false;
  }
}

const watchMode = process.argv.includes("--watch");
await sync();

if (!watchMode) process.exit(0);

let timer = null;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    sync().catch((error) => console.error("[apk]", error.message));
  }, 4000);
}

for (const item of inputs) {
  const full = path.join(root, item);
  if (!existsSync(full)) continue;
  watch(full, { recursive: statSync(full).isDirectory() }, schedule);
}

console.log("[apk] watching the site and the Android shell.");
setInterval(() => {}, 1 << 30);
