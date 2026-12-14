import type { BoardStateDoc } from "./model";

const DB_NAME = "st3-offline";
const DB_VERSION = 1;

export type OfflineSnapshotRecord = {
  docId: string;
  snapshot: BoardStateDoc;
  rev: number;
  savedAt: number;
};

export type OfflineMutation = {
  id?: number;
  docId: string;
  baseRev: number;
  operation: string;
  payload: unknown;
  createdAt: number;
};

const requestToPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb_error"));
  });

const openOfflineDb = (): Promise<IDBDatabase> => {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("indexeddb_unavailable"));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("snapshots")) {
        db.createObjectStore("snapshots", { keyPath: "docId" });
      }
      if (!db.objectStoreNames.contains("outbox")) {
        db.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("indexeddb_open_failed"));
  });
};

export const saveOfflineSnapshot = async (
  record: OfflineSnapshotRecord,
): Promise<void> => {
  const db = await openOfflineDb();
  try {
    const tx = db.transaction("snapshots", "readwrite");
    await requestToPromise(tx.objectStore("snapshots").put(record));
  } finally {
    db.close();
  }
};

export const loadOfflineSnapshot = async (
  docId: string,
): Promise<OfflineSnapshotRecord | null> => {
  const db = await openOfflineDb();
  try {
    const tx = db.transaction("snapshots", "readonly");
    const result = await requestToPromise<OfflineSnapshotRecord | undefined>(
      tx.objectStore("snapshots").get(docId),
    );
    return result ?? null;
  } finally {
    db.close();
  }
};

export const enqueueOfflineMutation = async (
  mutation: Omit<OfflineMutation, "id">,
): Promise<number> => {
  const db = await openOfflineDb();
  try {
    const tx = db.transaction("outbox", "readwrite");
    const key = await requestToPromise(
      tx.objectStore("outbox").add(mutation),
    );
    return Number(key);
  } finally {
    db.close();
  }
};

export const listOfflineOutbox = async (docId: string): Promise<OfflineMutation[]> => {
  const db = await openOfflineDb();
  try {
    const tx = db.transaction("outbox", "readonly");
    const all = await requestToPromise<OfflineMutation[]>(
      tx.objectStore("outbox").getAll(),
    );
    return all.filter(item => item.docId === docId).sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  } finally {
    db.close();
  }
};

export const removeOfflineOutboxItem = async (id: number): Promise<void> => {
  const db = await openOfflineDb();
  try {
    const tx = db.transaction("outbox", "readwrite");
    await requestToPromise(tx.objectStore("outbox").delete(id));
  } finally {
    db.close();
  }
};
