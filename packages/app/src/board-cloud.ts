import { createBoardClient } from "@uikit/api-client";
import {
  enqueueOfflineMutation,
  listOfflineOutbox,
  loadOfflineSnapshot,
  removeOfflineOutboxItem,
  saveOfflineSnapshot,
  type BoardStateDoc,
  type IBoardCloud,
} from "@uikit/board";
import type { IBoardSnapshot } from "@uikit/protocol";

const client = createBoardClient(import.meta.env.VITE_API_URL ?? "");

const latestRevs = new Map<string, number>();

const statusFromError = (error: unknown): number | null => {
  if (!(error instanceof Error)) return null;
  const match = /\((\d{3})\)/.exec(error.message);
  return match ? Number(match[1]) : null;
};

const shouldQueueOffline = (error: unknown): boolean => {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  const status = statusFromError(error);
  if (status !== null) return status === 408 || status === 429 || status >= 500;
  if (error instanceof TypeError) return true;
  if (error instanceof DOMException && error.name === "AbortError") return false;
  return false;
};

const coalesceOutbox = async (docId: string, baseRev: number, snapshot: BoardStateDoc) => {
  const pending = await listOfflineOutbox(docId).catch(() => []);
  for (const item of pending) {
    if (item.id !== undefined) await removeOfflineOutboxItem(item.id).catch(() => undefined);
  }
  await enqueueOfflineMutation({
    docId,
    baseRev,
    operation: "snapshot",
    payload: { doc: snapshot.doc, positions: snapshot.positions },
    createdAt: Date.now(),
  });
};

const flushOfflineOutbox = async (docId: string) => {
  const pending = await listOfflineOutbox(docId);
  if (pending.length === 0) return;
  const latest = pending[pending.length - 1];
  if (!latest || latest.id === undefined) return;
  const snapshot = latest.payload as BoardStateDoc;
  const rev = await client.save(
    docId,
    snapshot as unknown as IBoardSnapshot,
    undefined,
    latest.baseRev,
  );
  latestRevs.set(docId, rev);
  for (const item of pending) {
    if (item.id !== undefined) await removeOfflineOutboxItem(item.id);
  }
};

export const boardCloud: IBoardCloud = {
  load: async docId => {
    let flushFailed = false;
    try {
      await flushOfflineOutbox(docId);
    } catch {
      flushFailed = true;
    }
    if (flushFailed) {
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("st3-offline-conflict", { detail: { docId } }));
      }
      const cached = await loadOfflineSnapshot(docId).catch(() => null);
      if (cached) return { ...cached.snapshot, rev: cached.rev };
    }
    try {
      const doc = (await client.load(docId)) as unknown as BoardStateDoc & { rev?: number };
      const rev = typeof doc.rev === "number" ? doc.rev : latestRevs.get(docId) ?? 0;
      latestRevs.set(docId, rev);
      await saveOfflineSnapshot({
        docId,
        snapshot: { doc: doc.doc, positions: doc.positions },
        rev,
        savedAt: Date.now(),
      }).catch(() => undefined);
      return doc;
    } catch (error) {
      if (!shouldQueueOffline(error)) throw error;
      const cached = await loadOfflineSnapshot(docId).catch(() => null);
      if (cached) return { ...cached.snapshot, rev: cached.rev };
      throw error;
    }
  },
  save: async (docId, snapshot, signal, baseRev) => {
    try {
      const rev = await client.save(docId, snapshot as unknown as IBoardSnapshot, signal, baseRev);
      latestRevs.set(docId, rev);
      await saveOfflineSnapshot({ docId, snapshot, rev, savedAt: Date.now() }).catch(() => undefined);
      return rev;
    } catch (error) {
      if (!shouldQueueOffline(error)) throw error;
      const rev = baseRev ?? latestRevs.get(docId) ?? 0;
      await saveOfflineSnapshot({ docId, snapshot, rev, savedAt: Date.now() }).catch(() => undefined);
      await coalesceOutbox(docId, rev, snapshot).catch(() => undefined);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("st3-offline-queued", { detail: { docId } }));
      }
      return rev;
    }
  },
  uploadImage: (docId, file) =>
    client.uploadImage?.(docId, file) ??
    Promise.reject(new Error("Upload unavailable")),
  uploadThumbnail: (docId, file) =>
    client.uploadThumbnail?.(docId, file) ??
    Promise.reject(new Error("Thumbnail upload unavailable")),
  subscribe: (docId, onChange, onPresence, onCursor) =>
    client.subscribe?.(
      docId,
      (snapshot, rev) => onChange(snapshot as unknown as BoardStateDoc, rev),
      onPresence,
      cursor =>
        onCursor?.({
          clientId: cursor.clientId,
          name: cursor.name,
          color: cursor.color,
          editing: cursor.editing,
          x: cursor.cursor.x,
          y: cursor.cursor.y,
        }),
    ) ?? { close: () => {}, sendCursor: () => {} },
};

export const createCloudBoard = (title = "Untitled board") =>
  client.create(title);
