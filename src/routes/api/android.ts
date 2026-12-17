import { readFile, stat } from "node:fs/promises";
import { createFileRoute } from "@tanstack/react-router";
import { apkForOrigin, originFromRequest } from "../../../scripts/stamp-android-apk.mjs";

async function readApk(request: Request): Promise<Buffer | null> {
  const stamped = apkForOrigin(originFromRequest(request.url, request.headers));
  const paths = [
    stamped,
    "nock.apk",
    "public/nock.apk",
    ".vercel/output/static/nock.apk",
    ".vercel/output/functions/__server.func/nock.apk",
  ].filter((path): path is string => Boolean(path));
  for (const path of paths) {
    try {
      const info = await stat(path);
      if (!info.isFile() || info.size < 1000) continue;
      return await readFile(path);
    } catch {
      continue;
    }
  }
  return null;
}

export const Route = createFileRoute("/api/android")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const bytes = await readApk(request);
        if (!bytes) return new Response("Nock.apk is not on this site yet.", { status: 404 });
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return new Response(copy.buffer, {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": 'attachment; filename="Nock.apk"',
            "content-length": String(bytes.byteLength),
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          },
        });
      },
    },
  },
});
