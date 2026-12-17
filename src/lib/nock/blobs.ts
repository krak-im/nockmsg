const DB = "nock-files";
const STORE = "blobs";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBlob(id: string, bytes: Uint8Array, mime: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ mime, bytes }, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  const row = await new Promise<{ mime?: string; bytes?: Uint8Array } | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result as { mime?: string; bytes?: Uint8Array } | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  if (!row?.bytes) return null;
  const copy = new Uint8Array(row.bytes);
  return new Blob([copy], { type: row.mime || "application/octet-stream" });
}
