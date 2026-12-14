import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type IOutboxEntry = {
  id: number;
  docId: string;
  key: string;
  mode: string;
  payload: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
};

export type IPlanLock = {
  nonce: string;
  consumed: boolean;
};

const SCHEMA = `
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
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  status TEXT NOT NULL,
  current_block_id TEXT,
  last_prompt_block TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS job_blocks (
  job_id TEXT NOT NULL,
  object_id TEXT NOT NULL,
  order_index INTEGER NOT NULL,
  status TEXT NOT NULL,
  PRIMARY KEY (job_id, object_id)
);
CREATE TABLE IF NOT EXISTS sync_settings (
  doc_id TEXT PRIMARY KEY,
  auto INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL,
  checked INTEGER NOT NULL,
  implemented INTEGER NOT NULL,
  missing INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS diagrams (
  doc_id TEXT NOT NULL,
  diagram_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, diagram_id)
);
CREATE TABLE IF NOT EXISTS fast_cursor (
  thread_id TEXT PRIMARY KEY,
  position INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS analysis_runs (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  focus_id TEXT,
  root_ids_json TEXT,
  status TEXT NOT NULL,
  scope_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE IF NOT EXISTS analysis_findings (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL,
  confidence REAL NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  block_ids_json TEXT NOT NULL,
  code_refs_json TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS focus_sessions (
  focus_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  depth INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS focus_objects (
  focus_id TEXT NOT NULL,
  object_id TEXT NOT NULL,
  PRIMARY KEY (focus_id, object_id)
);
CREATE TABLE IF NOT EXISTS focus_edges (
  focus_id TEXT NOT NULL,
  edge_id TEXT NOT NULL,
  PRIMARY KEY (focus_id, edge_id)
);
CREATE TABLE IF NOT EXISTS business_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  block_ids_json TEXT NOT NULL,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  source TEXT NOT NULL,
  confidence REAL NOT NULL,
  status TEXT NOT NULL,
  code_refs_json TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  approved_at INTEGER,
  approved_by TEXT,
  last_run_at INTEGER,
  code_hash TEXT,
  test_hash TEXT,
  coverage TEXT NOT NULL DEFAULT 'uncovered'
);
CREATE TABLE IF NOT EXISTS rule_tests (
  rule_id TEXT NOT NULL,
  test_id TEXT NOT NULL,
  confidence REAL NOT NULL,
  source TEXT NOT NULL,
  authoritative INTEGER NOT NULL DEFAULT 0,
  approved_at INTEGER,
  PRIMARY KEY (rule_id, test_id)
);
CREATE TABLE IF NOT EXISTS test_index (
  test_id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  symbol TEXT,
  name TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rule_runs (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  test_id TEXT,
  status TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  output TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  board_rev INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rules_doc ON business_rules(doc_id);
CREATE INDEX IF NOT EXISTS idx_rule_tests_rule ON rule_tests(rule_id);
CREATE INDEX IF NOT EXISTS idx_rule_runs_rule ON rule_runs(rule_id, started_at);
CREATE TABLE IF NOT EXISTS suite_runs (
 id TEXT PRIMARY KEY,
 doc_id TEXT NOT NULL,
 total INTEGER NOT NULL,
 passed INTEGER NOT NULL,
 failed INTEGER NOT NULL,
 skipped INTEGER NOT NULL,
 errored INTEGER NOT NULL,
 created_at INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS suite_test_results (
 id TEXT PRIMARY KEY,
 suite_id TEXT NOT NULL,
 test_id TEXT,
 file TEXT,
 name TEXT NOT NULL,
 status TEXT NOT NULL
 );
 CREATE TABLE IF NOT EXISTS active_tabs (
 doc_id TEXT PRIMARY KEY,
 tab_id TEXT,
 version INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS board_tabs (
 doc_id TEXT NOT NULL,
 tab_id TEXT NOT NULL,
 title TEXT NOT NULL,
 object_ids_json TEXT NOT NULL,
 sort_order INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY (doc_id, tab_id)
 );
 CREATE TABLE IF NOT EXISTS tab_context (
 doc_id TEXT NOT NULL,
 tab_id TEXT NOT NULL,
 board_rev INTEGER NOT NULL,
 summary_json TEXT NOT NULL,
 stats_json TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY (doc_id, tab_id)
 );
 CREATE TABLE IF NOT EXISTS coverage_snapshots (
 id TEXT PRIMARY KEY,
 doc_id TEXT NOT NULL,
 percent INTEGER NOT NULL,
 files_json TEXT NOT NULL,
  suite_id TEXT,
 created_at INTEGER NOT NULL
 );
 CREATE TABLE IF NOT EXISTS rule_coverage (
  rule_id TEXT PRIMARY KEY,
  linked_tests INTEGER NOT NULL,
  authoritative_tests INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  errored INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rule_test_proposals (
  id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL,
  framework TEXT NOT NULL,
  test_path TEXT NOT NULL,
  patch TEXT NOT NULL,
  status TEXT NOT NULL,
  output TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS present_sessions (
 doc_id TEXT PRIMARY KEY,
 session_json TEXT NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS active_board (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  doc_id TEXT NOT NULL,
  title TEXT,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_actions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  tab_id TEXT,
  tool_name TEXT NOT NULL,
  source TEXT NOT NULL,
  request_json TEXT NOT NULL,
  before_rev INTEGER,
  after_rev INTEGER,
  summary TEXT NOT NULL,
  undoable INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_actions_doc_time ON agent_actions(doc_id, created_at DESC);
CREATE TABLE IF NOT EXISTS action_snapshots (
  action_id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  before_tab_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tab_leases (
  doc_id TEXT NOT NULL,
  tab_id TEXT NOT NULL,
  lease_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  renewed_at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, tab_id)
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args_hash TEXT NOT NULL,
  risk TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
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

const SCHEMA_VERSION = 1;

export const openDb = (path: string) => {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try { db.exec("ALTER TABLE jobs ADD COLUMN last_prompt_block TEXT"); } catch {}
  try { db.exec("ALTER TABLE jobs ADD COLUMN error TEXT"); } catch {}
try { db.exec("ALTER TABLE coverage_snapshots ADD COLUMN suite_id TEXT"); } catch {}
  try { db.exec("ALTER TABLE active_tabs ADD COLUMN version INTEGER NOT NULL DEFAULT 0"); } catch {}
  for (const sql of [
    "ALTER TABLE business_rules ADD COLUMN approved_at INTEGER",
    "ALTER TABLE business_rules ADD COLUMN approved_by TEXT",
    "ALTER TABLE business_rules ADD COLUMN last_run_at INTEGER",
    "ALTER TABLE business_rules ADD COLUMN code_hash TEXT",
    "ALTER TABLE business_rules ADD COLUMN test_hash TEXT",
    "ALTER TABLE business_rules ADD COLUMN coverage TEXT NOT NULL DEFAULT 'uncovered'",
    "ALTER TABLE rule_tests ADD COLUMN authoritative INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE rule_tests ADD COLUMN approved_at INTEGER",
  ]) { try { db.exec(sql); } catch {} }

  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA journal_mode = WAL");
  const row = db.prepare("PRAGMA user_version").get() as
    | { user_version?: number }
    | undefined;
  const version = row?.user_version ?? 0;
  if (version > SCHEMA_VERSION) {
    throw new Error(
      `database schema ${version} is newer than supported ${SCHEMA_VERSION}`,
    );
  }
  db.exec(SCHEMA);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  return db;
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

export const registerDiagram = (
  db: DatabaseSync,
  docId: string,
  diagramId: string,
) => {
  db.prepare(
    "INSERT INTO diagrams (doc_id, diagram_id, created_at) VALUES (?, ?, ?) ON CONFLICT(doc_id, diagram_id) DO NOTHING",
  ).run(docId, diagramId, Date.now());
};

export const listDiagrams = (db: DatabaseSync, docId: string) =>
  db
    .prepare(
      "SELECT diagram_id FROM diagrams WHERE doc_id = ? ORDER BY created_at",
    )
    .all(docId)
    .map(row => String(row.diagram_id));

export const clearDiagrams = (db: DatabaseSync, docId: string) => {
  db.prepare("DELETE FROM diagrams WHERE doc_id = ?").run(docId);
};

export const outboxStats = (db: DatabaseSync) => {
  const rows = db
    .prepare(
      "SELECT status, COUNT(*) AS n, MAX(attempts) AS max_attempts FROM outbox GROUP BY status",
    )
    .all() as Array<{ status: string; n: number; max_attempts: number }>;
  const stats = { pending: 0, sent: 0, failed: 0, maxAttempts: 0 };
  for (const row of rows) {
    if (row.status === "pending") stats.pending = row.n;
    if (row.status === "sent") stats.sent = row.n;
    if (row.status === "failed") stats.failed = row.n;
    stats.maxAttempts = Math.max(stats.maxAttempts, row.max_attempts ?? 0);
  }
  return stats;
};

export const getSyncSetting = (db: DatabaseSync, docId: string) =>
  db.prepare("SELECT auto FROM sync_settings WHERE doc_id = ?").get(docId) as
    | { auto: number }
    | undefined;

export const setSyncSetting = (
  db: DatabaseSync,
  docId: string,
  auto: boolean,
) => {
  db.prepare(
    "INSERT INTO sync_settings (doc_id, auto, updated_at) VALUES (?, ?, ?) ON CONFLICT(doc_id) DO UPDATE SET auto = excluded.auto, updated_at = excluded.updated_at",
  ).run(docId, auto ? 1 : 0, Date.now());
};

export const recordSyncRun = (
  db: DatabaseSync,
  docId: string,
  checked: number,
  implemented: number,
  missing: number,
) => {
  db.prepare(
    "INSERT INTO sync_runs (doc_id, checked, implemented, missing, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(docId, checked, implemented, missing, Date.now());
};
