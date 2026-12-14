import type { DatabaseSync } from "node:sqlite";

export type IActiveBoard = {
  docId: string;
  title?: string;
  updatedAt: number;
};

export const setActiveBoard = (
  db: DatabaseSync,
  docId: string,
  title?: string,
) => {
  db.prepare(
    "INSERT INTO active_board (id, doc_id, title, updated_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET doc_id=excluded.doc_id, title=excluded.title, updated_at=excluded.updated_at",
  ).run(docId, title ?? null, Date.now());
};

export const getActiveBoard = (db: DatabaseSync): IActiveBoard | null => {
  const row = db
    .prepare("SELECT doc_id, title, updated_at FROM active_board WHERE id = 1")
    .get() as { doc_id: string; title: string | null; updated_at: number } | undefined;
  return row
    ? { docId: row.doc_id, title: row.title ?? undefined, updatedAt: row.updated_at }
    : null;
};

export const identityMismatch = (
  requestedDocId: string,
  active: IActiveBoard | null,
) =>
  active && active.docId !== requestedDocId
    ? `board_identity_mismatch: active UI board is ${active.docId}, requested ${requestedDocId}`
    : null;
