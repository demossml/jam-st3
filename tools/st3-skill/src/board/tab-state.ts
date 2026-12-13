import type { DatabaseSync } from "node:sqlite";

export const setActiveTab = (db: DatabaseSync, docId: string, tabId: string | null) => {
  db.prepare("INSERT INTO active_tabs (doc_id, tab_id, updated_at) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET tab_id=excluded.tab_id, updated_at=excluded.updated_at")
    .run(docId, tabId, Date.now());
};

export const getActiveTab = (db: DatabaseSync, docId: string): string | null => {
  const row = db.prepare("SELECT tab_id FROM active_tabs WHERE doc_id = ?").get(docId) as { tab_id: string | null } | undefined;
  return row?.tab_id ?? null;
};
