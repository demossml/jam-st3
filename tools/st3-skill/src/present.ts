import type { DatabaseSync } from "node:sqlite";

export type IPresentSession = {
  id: string;
  docId: string;
  tabId: string;
  presenterId: string;
  presenterName: string;
  mode: "presenter" | "follow-agent";
  spotlightObjectIds: string[];
  viewport?: { x: number; y: number; zoom: number };
  startedAt: number;
  expiresAt: number;
};

const rowToSession = (row: { session_json: string }): IPresentSession =>
  JSON.parse(row.session_json) as IPresentSession;

export const startPresentSession = (
  db: DatabaseSync,
  input: {
    docId: string;
    tabId: string;
    presenterId: string;
    presenterName: string;
    mode?: "presenter" | "follow-agent";
    ttlMs?: number;
  },
): IPresentSession => {
  const now = Date.now();
  const session: IPresentSession = {
    id: `present-${crypto.randomUUID()}`,
    docId: input.docId,
    tabId: input.tabId,
    presenterId: input.presenterId,
    presenterName: input.presenterName,
    mode: input.mode ?? "presenter",
    spotlightObjectIds: [],
    startedAt: now,
    expiresAt: now + Math.min(8 * 60 * 60 * 1000, Math.max(10_000, input.ttlMs ?? 60 * 60 * 1000)),
  };
  db.prepare(
    "INSERT INTO present_sessions (doc_id, session_json, updated_at) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET session_json=excluded.session_json, updated_at=excluded.updated_at",
  ).run(input.docId, JSON.stringify(session), now);
  return session;
};

export const getPresentSession = (
  db: DatabaseSync,
  docId: string,
): IPresentSession | null => {
  const row = db
    .prepare("SELECT session_json FROM present_sessions WHERE doc_id = ?")
    .get(docId) as { session_json: string } | undefined;
  if (!row) return null;
  const session = rowToSession(row);
  if (session.expiresAt < Date.now()) {
    stopPresentSession(db, docId);
    return null;
  }
  return session;
};

export const updatePresentSession = (
  db: DatabaseSync,
  docId: string,
  update: { viewport?: { x: number; y: number; zoom: number }; spotlightObjectIds?: string[] },
): IPresentSession | null => {
  const session = getPresentSession(db, docId);
  if (!session) return null;
  const next: IPresentSession = {
    ...session,
    ...(update.viewport ? { viewport: update.viewport } : {}),
    ...(update.spotlightObjectIds ? { spotlightObjectIds: update.spotlightObjectIds } : {}),
  };
  db.prepare(
    "UPDATE present_sessions SET session_json = ?, updated_at = ? WHERE doc_id = ?",
  ).run(JSON.stringify(next), Date.now(), docId);
  return next;
};

export const stopPresentSession = (db: DatabaseSync, docId: string) => {
  db.prepare("DELETE FROM present_sessions WHERE doc_id = ?").run(docId);
};
