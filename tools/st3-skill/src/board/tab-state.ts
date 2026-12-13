import type { DatabaseSync } from "node:sqlite";

export const setActiveTab = (db: DatabaseSync, docId: string, tabId: string | null) => {
  db.prepare("INSERT INTO active_tabs (doc_id, tab_id, updated_at) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET tab_id=excluded.tab_id, updated_at=excluded.updated_at")
    .run(docId, tabId, Date.now());
};

export const getActiveTab = (db: DatabaseSync, docId: string): string | null => {
  const row = db.prepare("SELECT tab_id FROM active_tabs WHERE doc_id = ?").get(docId) as { tab_id: string | null } | undefined;
  return row?.tab_id ?? null;
};

export type ITabDefinition = { id: string; title: string; objectIds: string[] };

export const replaceTabs = (db: DatabaseSync, docId: string, tabs: ITabDefinition[]) => {
  db.prepare("DELETE FROM board_tabs WHERE doc_id = ?").run(docId);
  const insert = db.prepare("INSERT INTO board_tabs (doc_id, tab_id, title, object_ids_json, sort_order, updated_at) VALUES (?,?,?,?,?,?)");
  tabs.forEach((tab, index) => insert.run(docId, tab.id, tab.title, JSON.stringify(tab.objectIds), index, Date.now()));
};

export const listTabDefinitions = (db: DatabaseSync, docId: string): ITabDefinition[] => {
  const rows = db.prepare("SELECT tab_id, title, object_ids_json FROM board_tabs WHERE doc_id = ? ORDER BY sort_order").all(docId) as Array<{ tab_id: string; title: string; object_ids_json: string }>;
  return rows.map(row => ({ id: row.tab_id, title: row.title, objectIds: JSON.parse(row.object_ids_json) as string[] }));
};
