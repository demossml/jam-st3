import { createHash, randomBytes } from "node:crypto";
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

type IPresentSessionRecord = IPresentSession & {
  presenterTokenHash: string;
};

export type IPresentStartResult = {
  session: IPresentSession;
  presenterToken: string;
};

const tokenHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const publicSession = (record: IPresentSessionRecord): IPresentSession => {
  const { presenterTokenHash: _ignored, ...session } = record;
  return session;
};

const readRecord = (
  db: DatabaseSync,
  docId: string,
): IPresentSessionRecord | null => {
  const row = db
    .prepare("SELECT session_json FROM present_sessions WHERE doc_id = ?")
    .get(docId) as { session_json: string } | undefined;
  if (!row) return null;
  const record = JSON.parse(row.session_json) as IPresentSessionRecord;
  if (record.expiresAt < Date.now()) {
    stopPresentSession(db, docId);
    return null;
  }
  return record;
};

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
): IPresentStartResult => {
  const now = Date.now();
  const presenterToken = randomBytes(32).toString("base64url");
  const session: IPresentSession = {
    id: `present-${crypto.randomUUID()}`,
    docId: input.docId,
    tabId: input.tabId,
    presenterId: input.presenterId,
    presenterName: input.presenterName,
    mode: input.mode ?? "presenter",
    spotlightObjectIds: [],
    startedAt: now,
    expiresAt:
      now +
      Math.min(
        8 * 60 * 60 * 1000,
        Math.max(10_000, input.ttlMs ?? 60 * 60 * 1000),
      ),
  };
  const record: IPresentSessionRecord = {
    ...session,
    presenterTokenHash: tokenHash(presenterToken),
  };
  db.prepare(
    "INSERT INTO present_sessions (doc_id, session_json, updated_at) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET session_json=excluded.session_json, updated_at=excluded.updated_at",
  ).run(input.docId, JSON.stringify(record), now);
  return { session, presenterToken };
};

export const getPresentSession = (
  db: DatabaseSync,
  docId: string,
): IPresentSession | null => {
  const record = readRecord(db, docId);
  return record ? publicSession(record) : null;
};

export const verifyPresenterToken = (
  db: DatabaseSync,
  docId: string,
  token: string,
): IPresentSession | null => {
  const record = readRecord(db, docId);
  if (!record || !token) return null;
  return record.presenterTokenHash === tokenHash(token)
    ? publicSession(record)
    : null;
};

export const updatePresentSession = (
  db: DatabaseSync,
  docId: string,
  update: {
    viewport?: { x: number; y: number; zoom: number };
    spotlightObjectIds?: string[];
  },
): IPresentSession | null => {
  const record = readRecord(db, docId);
  if (!record) return null;
  const next: IPresentSessionRecord = {
    ...record,
    ...(update.viewport ? { viewport: update.viewport } : {}),
    ...(update.spotlightObjectIds
      ? { spotlightObjectIds: update.spotlightObjectIds }
      : {}),
  };
  db.prepare(
    "UPDATE present_sessions SET session_json = ?, updated_at = ? WHERE doc_id = ?",
  ).run(JSON.stringify(next), Date.now(), docId);
  return publicSession(next);
};

export const stopPresentSession = (db: DatabaseSync, docId: string) => {
  db.prepare("DELETE FROM present_sessions WHERE doc_id = ?").run(docId);
};
