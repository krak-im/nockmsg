#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/app"
BT="/opt/android-sdk/build-tools/35.0.1"
JAR="/opt/android-sdk/platforms/android-35/android.jar"
OUT="/tmp/nock-apk-build"
DEST="/workspace/artifacts/Nock.apk"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" /workspace/artifacts

(cd /workspace && npx vite build --config android/spa.vite.config.ts)
INDEX="$APP/src/main/assets/www/index.html"
if ! grep -q 'NOCK_SITE_ORIGIN' "$INDEX"; then
  sed -i 's|</body>|<script>const BAKED = "NOCK_SITE_ORIGIN";</script></body>|' "$INDEX"
fi
printf '31\n' > "$APP/src/main/assets/www/shell-build.txt"

"$BT/aapt2" compile --dir "$APP/res" -o "$OUT/compiled.zip"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$JAR" \
  --manifest "$APP/src/main/AndroidManifest.xml" \
  --java "$OUT/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 35 \
  --auto-add-overlay \
  -R "$OUT/compiled.zip"

find "$APP/src/main/java/app/nock/mobile" -name '*.java' > "$OUT/sources.txt"
find "$OUT/gen" -name '*.java' >> "$OUT/sources.txt"
javac --release 17 -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" @"$OUT/sources.txt"

find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$BT/d8" --min-api 24 --lib "$JAR" --output "$OUT" @"$OUT/classes.txt"

(
  cd "$OUT"
  rm -rf assets
  mkdir -p assets
  cp -a "$APP/src/main/assets/www" assets/www
  jar uf base.apk classes.dex assets/www
)

KS="$ROOT/keystore/nock-release.jks"
PROPS="$ROOT/keystore/keystore.properties"
mkdir -p "$ROOT/keystore"
if [[ ! -f "$KS" ]]; then
  PASS="$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 24)"
  keytool -genkeypair \
    -keystore "$KS" \
    -alias nock \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$PASS" \
    -keypass "$PASS" \
    -dname "CN=Nock, O=Nock, C=US"
  printf 'storePassword=%s\nkeyPassword=%s\nkeyAlias=nock\n' "$PASS" "$PASS" > "$PROPS"
fi

STORE_PASS="$(grep '^storePassword=' "$PROPS" | cut -d= -f2-)"
KEY_PASS="$(grep '^keyPassword=' "$PROPS" | cut -d= -f2-)"

"$BT/zipalign" -f -P 16 4 "$OUT/base.apk" "$OUT/aligned.apk"
"$BT/apksigner" sign \
  --ks "$KS" \
  --ks-key-alias nock \
  --ks-pass "pass:${STORE_PASS}" \
  --key-pass "pass:${KEY_PASS}" \
  --out "$DEST" \
  "$OUT/aligned.apk"

"$BT/apksigner" verify --verbose "$DEST"
"$BT/zipalign" -c -P 16 4 "$DEST"
cp -f "$DEST" /workspace/public/nock.apk
cp -f "$DEST" /workspace/nock.apk
node --input-type=module << 'EOF'
import { copyFileSync } from "node:fs";
import { apkForOrigin, previewOrigin } from "/workspace/scripts/stamp-android-apk.mjs";
const origin = previewOrigin();
const stamped = origin ? apkForOrigin(origin) : "";
if (!origin || !stamped) {
  copyFileSync("/workspace/artifacts/Nock.apk", "/workspace/public/nock-2.1.1.apk");
  console.log("WROTE unsigned site into the template only");
  process.exit(0);
}
copyFileSync(stamped, "/workspace/public/nock.apk");
copyFileSync(stamped, "/workspace/public/nock-2.1.1.apk");
copyFileSync(stamped, "/workspace/nock.apk");
console.log("STAMPED", origin);
EOF
rm -rf /workspace/public/nock-shell
mkdir -p /workspace/public/nock-shell
cp -a "$APP/src/main/assets/www/." /workspace/public/nock-shell/
node --input-type=module << 'EOF'
import { readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
const root = "/workspace/public/nock-shell";
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else files.push(path.relative(root, full).split(path.sep).join("/"));
  }
};
walk(root);
writeFileSync(
  path.join(root, "version.json"),
  JSON.stringify({ build: 31, version: "2.1.1", files: files.filter((name) => name !== "version.json") }),
);
console.log("SHELL", files.length);
EOF
echo "WROTE $DEST"
