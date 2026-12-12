import { DatabaseSync } from "node:sqlite";

export type ISettings = {
  threadId: string;
  generation: number;
  modelJson: string | null;
};

export type IOutboxEntry = {
  id: number;
  docId: string;
  key: string;
  mode: string;
  payload: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
};

export type IMessageRow = {
  threadId: string;
  generation: number;
  messageId: string;
  docId: string | null;
  role: string;
  text: string;
  position: number;
  createdAt: number;
};

export type IPlanLock = {
  nonce: string;
  consumed: boolean;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  thread_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  model_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL,
  client_request_id TEXT NOT NULL UNIQUE,
  mode TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  message_id TEXT,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS message_cache (
  thread_id TEXT NOT NULL,
  thread_generation INTEGER NOT NULL,
  message_id TEXT NOT NULL,
  doc_id TEXT,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (thread_id, thread_generation, message_id)
);
CREATE TABLE IF NOT EXISTS plan_state (
  doc_id TEXT NOT NULL,
  section_id TEXT NOT NULL,
  run_nonce TEXT,
  phase TEXT NOT NULL,
  run_base_json TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, section_id)
);
CREATE TABLE IF NOT EXISTS plan_lock (
  doc_id TEXT PRIMARY KEY,
  run_nonce TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE TABLE IF NOT EXISTS own_pending (
  doc_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS own_write (
  doc_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, rev)
);
CREATE TABLE IF NOT EXISTS marks (
  doc_id TEXT NOT NULL,
  object_id TEXT NOT NULL,
  code TEXT NOT NULL,
  original_color TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, object_id)
);

CREATE TABLE IF NOT EXISTS fast_cursor (
  thread_id TEXT PRIMARY KEY,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT,
  tool TEXT NOT NULL,
  args_hash TEXT NOT NULL,
  result TEXT,
  created_at INTEGER NOT NULL
);
`;

export const openDb = (path: string) => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(SCHEMA);
  return db;
};

export const readSettings = (db: DatabaseSync): ISettings | null => {
  const row = db
    .prepare(
      "SELECT thread_id, generation, model_json FROM settings WHERE id = 1",
    )
    .get() as
    | { thread_id: string; generation: number; model_json: string | null }
    | undefined;
  if (!row) return null;
  return {
    threadId: row.thread_id,
    generation: row.generation,
    modelJson: row.model_json,
  };
};

export const writeSettings = (db: DatabaseSync, settings: ISettings) => {
  db.prepare(
    `INSERT INTO settings (id, thread_id, generation, model_json, created_at)
     VALUES (1, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       thread_id = excluded.thread_id,
       generation = excluded.generation,
       model_json = excluded.model_json,
       created_at = excluded.created_at`,
  ).run(settings.threadId, settings.generation, settings.modelJson, Date.now());
};

export const enqueue = (
  db: DatabaseSync,
  input: { docId: string; key: string; mode: string; payload: string },
) => {
  const existing = db
    .prepare("SELECT id FROM outbox WHERE client_request_id = ?")
    .get(input.key) as { id: number } | undefined;
  if (existing) return { id: existing.id, created: false };
  const result = db
    .prepare(
      `INSERT INTO outbox
         (doc_id, client_request_id, mode, payload, status, attempts, created_at)
       VALUES (?, ?, ?, ?, 'pending', 0, ?)`,
    )
    .run(input.docId, input.key, input.mode, input.payload, Date.now());
  return { id: Number(result.lastInsertRowid), created: true };
};

export const markSent = (
  db: DatabaseSync,
  id: number,
  messageId: string | null,
) => {
  db.prepare(
    `UPDATE outbox
     SET status = 'sent', message_id = ?, attempts = attempts + 1
     WHERE id = ?`,
  ).run(messageId, id);
};

export const markFailed = (db: DatabaseSync, id: number, error: string) => {
  db.prepare(
    `UPDATE outbox
     SET status = 'failed', attempts = attempts + 1, last_error = ?
     WHERE id = ?`,
  ).run(error.slice(0, 500), id);
};

export const pendingOutbox = (db: DatabaseSync): IOutboxEntry[] => {
  const rows = db
    .prepare(
      `SELECT id, doc_id, client_request_id, mode, payload, status, attempts
       FROM outbox WHERE status = 'pending' ORDER BY id`,
    )
    .all() as Array<{
    id: number;
    doc_id: string;
    client_request_id: string;
    mode: string;
    payload: string;
    status: IOutboxEntry["status"];
    attempts: number;
  }>;
  return rows.map(row => ({
    id: row.id,
    docId: row.doc_id,
    key: row.client_request_id,
    mode: row.mode,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
  }));
};

export const rememberMessage = (db: DatabaseSync, message: IMessageRow) => {
  db.prepare(
    `INSERT INTO message_cache
       (thread_id, thread_generation, message_id, doc_id, role, text, position, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id, thread_generation, message_id) DO UPDATE SET
       doc_id = COALESCE(excluded.doc_id, message_cache.doc_id),
       text = excluded.text,
       position = excluded.position`,
  ).run(
    message.threadId,
    message.generation,
    message.messageId,
    message.docId,
    message.role,
    message.text,
    message.position,
    message.createdAt,
  );
};

export const lastPosition = (
  db: DatabaseSync,
  threadId: string,
  generation: number,
) => {
  const row = db
    .prepare(
      `SELECT MAX(position) AS position FROM message_cache
       WHERE thread_id = ? AND thread_generation = ?`,
    )
    .get(threadId, generation) as { position: number | null } | undefined;
  return row?.position ?? 0;
};

export const listMessages = (
  db: DatabaseSync,
  input: { docId: string; afterPosition: number; limit: number },
) => {
  const rows = db
    .prepare(
      `SELECT thread_id, thread_generation, message_id, doc_id, role, text,
              position, created_at
       FROM message_cache
       WHERE doc_id = ? AND position > ?
       ORDER BY position ASC
       LIMIT ?`,
    )
    .all(input.docId, input.afterPosition, input.limit) as Array<{
    thread_id: string;
    thread_generation: number;
    message_id: string;
    doc_id: string | null;
    role: string;
    text: string;
    position: number;
    created_at: number;
  }>;
  return rows.map(row => ({
    threadId: row.thread_id,
    generation: row.thread_generation,
    messageId: row.message_id,
    docId: row.doc_id,
    role: row.role,
    text: row.text,
    position: row.position,
    createdAt: row.created_at,
  }));
};

export const lockPlan = (
  db: DatabaseSync,
  docId: string,
  nonce: string,
): IPlanLock | null => {
  db.prepare(
    `INSERT INTO plan_lock (doc_id, run_nonce, started_at)
     VALUES (?, ?, ?)
     ON CONFLICT(doc_id) DO NOTHING`,
  ).run(docId, nonce, Date.now());
  const row = db
    .prepare("SELECT run_nonce, consumed_at FROM plan_lock WHERE doc_id = ?")
    .get(docId) as
    | { run_nonce: string; consumed_at: number | null }
    | undefined;
  if (!row) return null;
  return { nonce: row.run_nonce, consumed: row.consumed_at !== null };
};

export const consumeLock = (db: DatabaseSync, docId: string, nonce: string) => {
  const result = db
    .prepare(
      `UPDATE plan_lock SET consumed_at = ?
       WHERE doc_id = ? AND run_nonce = ? AND consumed_at IS NULL`,
    )
    .run(Date.now(), docId, nonce);
  return Number(result.changes) > 0;
};

export const clearLock = (db: DatabaseSync, docId: string) => {
  db.prepare("DELETE FROM plan_lock WHERE doc_id = ?").run(docId);
};

export const markPendingWrite = (db: DatabaseSync, docId: string) => {
  db.prepare(
    "INSERT INTO own_pending (doc_id, at) VALUES (?, ?) ON CONFLICT(doc_id) DO UPDATE SET at = excluded.at",
  ).run(docId, Date.now());
};

export const isPendingWrite = (db: DatabaseSync, docId: string) => {
  const row = db
    .prepare("SELECT at FROM own_pending WHERE doc_id = ?")
    .get(docId) as { at: number } | undefined;
  return Boolean(row && Date.now() - row.at < 10_000);
};

export const noteOwnWrite = (db: DatabaseSync, docId: string, rev: number) => {
  const now = Date.now();
  db.prepare("DELETE FROM own_pending WHERE doc_id = ?").run(docId);
  db.prepare("DELETE FROM own_write WHERE at < ?").run(now - 300_000);
  db.prepare(
    "INSERT OR IGNORE INTO own_write (doc_id, rev, at) VALUES (?, ?, ?)",
  ).run(docId, rev, now);
};

export const isOwnWrite = (db: DatabaseSync, docId: string, rev: number) => {
  const row = db
    .prepare("SELECT 1 AS hit FROM own_write WHERE doc_id = ? AND rev = ?")
    .get(docId, rev) as { hit: number } | undefined;
  return Boolean(row);
};

export const recordAudit = (
  db: DatabaseSync,
  input: { docId?: string; tool: string; argsHash: string; result?: string },
) => {
  db.prepare(
    `INSERT INTO tool_audit (doc_id, tool, args_hash, result, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    input.docId ?? null,
    input.tool,
    input.argsHash,
    input.result ?? null,
    Date.now(),
  );
};

export const readFastCursor = (db: DatabaseSync, threadId: string) => {
  const row = db
    .prepare("SELECT position FROM fast_cursor WHERE thread_id = ?")
    .get(threadId) as { position: number } | undefined;
  return row?.position ?? 0;
};

export const writeFastCursor = (
  db: DatabaseSync,
  threadId: string,
  position: number,
) => {
  db.prepare(
    "INSERT INTO fast_cursor (thread_id, position) VALUES (?, ?) ON CONFLICT(thread_id) DO UPDATE SET position = excluded.position",
  ).run(threadId, position);
};

export type IMark = {
  objectId: string;
  code: string;
  originalColor: string;
};

export const listMarks = (db: DatabaseSync, docId: string): IMark[] =>
  (
    db
      .prepare(
        "SELECT object_id, code, original_color FROM marks WHERE doc_id = ?",
      )
      .all(docId) as Array<{
      object_id: string;
      code: string;
      original_color: string;
    }>
  ).map(row => ({
    objectId: row.object_id,
    code: row.code,
    originalColor: row.original_color,
  }));

export const upsertMark = (
  db: DatabaseSync,
  input: {
    docId: string;
    objectId: string;
    code: string;
    originalColor: string;
  },
) =>
  db
    .prepare(
      `INSERT INTO marks (doc_id, object_id, code, original_color, at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(doc_id, object_id) DO UPDATE SET
         code = excluded.code`,
    )
    .run(
      input.docId,
      input.objectId,
      input.code,
      input.originalColor,
      Date.now(),
    );

export const clearMarks = (db: DatabaseSync, docId: string) =>
  db.prepare("DELETE FROM marks WHERE doc_id = ?").run(docId);

export const deleteMark = (db: DatabaseSync, docId: string, objectId: string) =>
  db
    .prepare("DELETE FROM marks WHERE doc_id = ? AND object_id = ?")
    .run(docId, objectId);
