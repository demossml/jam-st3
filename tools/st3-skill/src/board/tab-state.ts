import type { DatabaseSync } from "node:sqlite";

export type IActiveTabState = {
  docId: string;
  tabId: string | null;
  version: number;
  updatedAt: number;
  eventId: string;
};

export const getActiveTabState = (db: DatabaseSync, docId: string): IActiveTabState => {
  const row = db.prepare("SELECT tab_id, version, updated_at FROM active_tabs WHERE doc_id = ?").get(docId) as { tab_id: string | null; version: number; updated_at: number } | undefined;
  const version = row?.version ?? 0;
  return {
    docId,
    tabId: row?.tab_id ?? null,
    version,
    updatedAt: row?.updated_at ?? 0,
    eventId: `tab-${version}`,
  };
};

export const setActiveTab = (db: DatabaseSync, docId: string, tabId: string | null, expectedVersion?: number): IActiveTabState => {
  const current = getActiveTabState(db, docId);
  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    throw new Error(`active_tab_version_conflict: expected ${expectedVersion}, current ${current.version}`);
  }
  const nextVersion = current.version + 1;
  const updatedAt = Date.now();
  db.prepare("INSERT INTO active_tabs (doc_id, tab_id, version, updated_at) VALUES (?,?,?,?) ON CONFLICT(doc_id) DO UPDATE SET tab_id=excluded.tab_id, version=excluded.version, updated_at=excluded.updated_at")
    .run(docId, tabId, nextVersion, updatedAt);
  return { docId, tabId, version: nextVersion, updatedAt, eventId: `tab-${nextVersion}` };
};

export const getActiveTab = (db: DatabaseSync, docId: string): string | null => getActiveTabState(db, docId).tabId;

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
