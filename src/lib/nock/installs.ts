const LIST_KEY = "nock-installs-v1";
const ID_KEY = "nock-install-id";

export type LinkedInstall = { id: string; name: string; seen: number };

export function thisInstallName(): string {
  if (typeof navigator === "undefined") return "This device";
  const ua = navigator.userAgent;
  if (/NockAndroid\//.test(ua)) return "This phone";
  if (/Android|iPhone|iPod|Mobile/i.test(ua)) return "Phone browser";
  return "This browser";
}

export function thisInstallId(): string {
  let id = localStorage.getItem(ID_KEY);
  if (!id || !/^[a-f0-9]{16}$/.test(id)) {
    const buf = crypto.getRandomValues(new Uint8Array(8));
    id = [...buf].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export function readInstalls(): LinkedInstall[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LIST_KEY) || "[]") as LinkedInstall[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row) => row && /^[a-f0-9]{16}$/.test(row.id) && typeof row.name === "string");
  } catch {
    return [];
  }
}

function writeInstalls(rows: LinkedInstall[]) {
  localStorage.setItem(LIST_KEY, JSON.stringify(rows.slice(0, 12)));
}

export function rememberInstall(extra: LinkedInstall[] = []): LinkedInstall[] {
  const id = thisInstallId();
  const now = Date.now();
  const merged = new Map<string, LinkedInstall>();
  for (const row of [...extra, ...readInstalls()]) {
    if (!/^[a-f0-9]{16}$/.test(row.id)) continue;
    merged.set(row.id, { id: row.id, name: row.name.slice(0, 32), seen: row.seen || now });
  }
  merged.set(id, { id, name: thisInstallName(), seen: now });
  const rows = [...merged.values()].sort((a, b) => b.seen - a.seen);
  writeInstalls(rows);
  return rows;
}

export function dropInstall(id: string): LinkedInstall[] {
  if (id === thisInstallId()) return readInstalls();
  const rows = readInstalls().filter((row) => row.id !== id);
  writeInstalls(rows);
  return rows;
}
