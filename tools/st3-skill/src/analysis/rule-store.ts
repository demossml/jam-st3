import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  IBusinessRule,
  IBusinessRuleDraft,
  IRuleRun,
  IRuleTest,
  ITestCaseIndex,
  RuleStatus,
} from "./rule-types";

const ruleId = (draft: IBusinessRuleDraft) =>
  `rule-${createHash("sha1")
    .update([draft.docId, [...draft.blockIds].toSorted().join(","), draft.statement.trim()].join("|"))
    .digest("hex")
    .slice(0, 18)}`;

const parseJson = <T>(value: string, fallback: T): T => {
  try { return JSON.parse(value) as T; } catch { return fallback; }
};

const rowToRule = (row: Record<string, unknown>): IBusinessRule => ({
  id: String(row.id),
  tenantId: String(row.tenant_id),
  docId: String(row.doc_id),
  blockIds: parseJson<string[]>(String(row.block_ids_json), []),
  title: String(row.title),
  statement: String(row.statement),
  kind: String(row.kind) as IBusinessRule["kind"],
  severity: String(row.severity) as IBusinessRule["severity"],
  source: String(row.source) as IBusinessRule["source"],
  confidence: Number(row.confidence),
  status: String(row.status) as RuleStatus,
  codeRefs: parseJson<string[]>(String(row.code_refs_json), []),
  evidence: parseJson<unknown[]>(String(row.evidence_json), []),
  codeHash: row.code_hash ? String(row.code_hash) : undefined,
  testHash: row.test_hash ? String(row.test_hash) : undefined,
  approvedAt: row.approved_at ? Number(row.approved_at) : undefined,
  approvedBy: row.approved_by ? String(row.approved_by) : undefined,
  coverage: row.coverage ? String(row.coverage) : undefined,
  createdAt: Number(row.created_at),
  updatedAt: Number(row.updated_at),
});

export const upsertRule = (
  db: DatabaseSync,
  draft: IBusinessRuleDraft,
  tenantId = "default",
): IBusinessRule => {
  const id = ruleId(draft);
  const now = Date.now();
  const status = draft.status ?? "draft";
  db.prepare(
    `INSERT INTO business_rules
      (id, tenant_id, doc_id, block_ids_json, title, statement, kind, severity, source,
       confidence, status, code_refs_json, evidence_json, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       title=excluded.title,
       statement=excluded.statement,
       kind=excluded.kind,
       severity=excluded.severity,
       confidence=excluded.confidence,
       code_refs_json=excluded.code_refs_json,
       evidence_json=excluded.evidence_json,
       updated_at=excluded.updated_at`,
  ).run(
    id, tenantId, draft.docId, JSON.stringify(draft.blockIds), draft.title, draft.statement,
    draft.kind, draft.severity, draft.source, draft.confidence, status,
    JSON.stringify(draft.codeRefs), JSON.stringify(draft.evidence), now, now,
  );
  return getRule(db, id)!;
};

export const getRule = (db: DatabaseSync, id: string): IBusinessRule | null => {
  const row = db.prepare("SELECT * FROM business_rules WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToRule(row) : null;
};

export const listRules = (db: DatabaseSync, docId: string): IBusinessRule[] => {
  const rows = db.prepare("SELECT * FROM business_rules WHERE doc_id = ? ORDER BY updated_at DESC").all(docId) as Array<Record<string, unknown>>;
  return rows.map(rowToRule);
};

export const setRuleStatus = (db: DatabaseSync, id: string, status: RuleStatus) => {
  db.prepare("UPDATE business_rules SET status = ?, updated_at = ? WHERE id = ?").run(status, Date.now(), id);
};

export const linkRuleTest = (db: DatabaseSync, link: IRuleTest) => {
  db.prepare(
    "INSERT OR REPLACE INTO rule_tests (rule_id, test_id, confidence, source, authoritative) VALUES (?,?,?,?,?)",
  ).run(link.ruleId, link.testId, link.confidence, link.source, link.authoritative ? 1 : 0);
};

export const listRuleTests = (db: DatabaseSync, ruleId: string): IRuleTest[] => {
  const rows = db.prepare("SELECT * FROM rule_tests WHERE rule_id = ?").all(ruleId) as Array<{
    rule_id: string; test_id: string; confidence: number; source: IRuleTest["source"]; authoritative: number;
  }>;
  return rows.map(row => ({
    ruleId: row.rule_id,
    testId: row.test_id,
    confidence: row.confidence,
    source: row.source,
    authoritative: row.authoritative === 1,
  }));
};

export const replaceTestIndex = (db: DatabaseSync, tests: ITestCaseIndex[]) => {
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM test_index").run();
    const insert = db.prepare(
      "INSERT INTO test_index (test_id, file, symbol, name, code_hash, updated_at) VALUES (?,?,?,?,?,?)",
    );
    for (const test of tests) {
      insert.run(test.id, test.file, test.symbol ?? null, test.name, test.codeHash, test.updatedAt);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw new Error(`test index replacement failed: ${String(error)}`);
  }
};

export const listTestIndex = (db: DatabaseSync): ITestCaseIndex[] => {
  const rows = db.prepare("SELECT * FROM test_index ORDER BY file, name").all() as Array<{
    test_id: string; file: string; symbol: string | null; name: string; code_hash: string; updated_at: number;
  }>;
  return rows.map(row => ({
    id: row.test_id,
    file: row.file,
    symbol: row.symbol ?? undefined,
    name: row.name,
    codeHash: row.code_hash,
    updatedAt: row.updated_at,
  }));
};

export const insertRuleRun = (db: DatabaseSync, run: Omit<IRuleRun, "id">) => {
  const id = `run-${randomUUID()}`;
  db.prepare(
    `INSERT INTO rule_runs
      (id, rule_id, test_id, status, duration_ms, output, code_hash, board_rev, started_at, finished_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, run.ruleId, run.testId ?? null, run.status, run.durationMs, run.output,
    run.codeHash, run.boardRev, run.startedAt, run.finishedAt,
  );
  return id;
};

export const listRuleRuns = (db: DatabaseSync, ruleId: string, limit = 20): IRuleRun[] => {
  const rows = db.prepare(
    "SELECT * FROM rule_runs WHERE rule_id = ? ORDER BY started_at DESC LIMIT ?",
  ).all(ruleId, limit) as Array<Record<string, unknown>>;
  return rows.map(row => ({
    id: String(row.id),
    ruleId: String(row.rule_id),
    testId: row.test_id ? String(row.test_id) : undefined,
    status: String(row.status) as IRuleRun["status"],
    durationMs: Number(row.duration_ms),
    output: String(row.output),
    codeHash: String(row.code_hash),
    boardRev: Number(row.board_rev),
    startedAt: Number(row.started_at),
    finishedAt: Number(row.finished_at),
  }));
};

export const clearRuleTests = (db: DatabaseSync, ruleId: string) => {
  db.prepare("DELETE FROM rule_tests WHERE rule_id = ?").run(ruleId);
};

export const approveRule = (db: DatabaseSync, id: string, by = "human") => {
  db.prepare("UPDATE business_rules SET status='approved', approved_at=?, approved_by=?, updated_at=? WHERE id=?").run(Date.now(), by, Date.now(), id);
};

export const dismissRule = (db: DatabaseSync, id: string) => {
  db.prepare("UPDATE business_rules SET status='dismissed', updated_at=? WHERE id=?").run(Date.now(), id);
};

export const reopenRule = (db: DatabaseSync, id: string) => {
  db.prepare("UPDATE business_rules SET status='approved', updated_at=? WHERE id=?").run(Date.now(), id);
};

export const updateRuleRunMeta = (db: DatabaseSync, id: string, codeHash: string, testHash: string) => {
  db.prepare("UPDATE business_rules SET last_run_at=?, code_hash=?, test_hash=?, updated_at=? WHERE id=?").run(Date.now(), codeHash, testHash, Date.now(), id);
};

export const setRuleCoverage = (db: DatabaseSync, input: {
  ruleId: string; linked: number; authoritative: number; passed: number; failed: number; skipped: number; errored: number;
}) => {
  db.prepare(`INSERT INTO rule_coverage (rule_id, linked_tests, authoritative_tests, passed, failed, skipped, errored, updated_at)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(rule_id) DO UPDATE SET linked_tests=excluded.linked_tests, authoritative_tests=excluded.authoritative_tests,
      passed=excluded.passed, failed=excluded.failed, skipped=excluded.skipped, errored=excluded.errored, updated_at=excluded.updated_at`)
    .run(input.ruleId, input.linked, input.authoritative, input.passed, input.failed, input.skipped, input.errored, Date.now());
};

export const recordSuiteRun = (db: DatabaseSync, docId: string, results: Array<{ name?: string; status: string }>) => {
  const counts = { total: results.length, passed: 0, failed: 0, skipped: 0, errored: 0 };
  for (const result of results) {
    if (result.status === "pass") counts.passed += 1;
    else if (result.status === "fail") counts.failed += 1;
    else if (result.status === "skip") counts.skipped += 1;
    else counts.errored += 1;
  }
  const id = `suite-${randomUUID()}`;
  db.prepare("INSERT INTO suite_runs (id, doc_id, total, passed, failed, skipped, errored, created_at) VALUES (?,?,?,?,?,?,?,?)")
    .run(id, docId, counts.total, counts.passed, counts.failed, counts.skipped, counts.errored, Date.now());
  const index = db.prepare("SELECT test_id AS id, file, name FROM test_index").all() as Array<{ id: string; file: string; name: string }>;
  const insert = db.prepare("INSERT INTO suite_test_results (id, suite_id, test_id, file, name, status) VALUES (?,?,?,?,?,?)");
  for (const result of results) {
    const name = (result.name ?? "").toLowerCase();
    const exact = index.filter(item => item.name.toLowerCase() === name);
    const loose = exact.length === 0 ? index.filter(item => item.name.toLowerCase().includes(name) || name.includes(item.name.toLowerCase())) : [];
    const match = exact.length === 1 ? exact[0] : loose.length === 1 ? loose[0] : null;
    insert.run(`str-${randomUUID()}`, id, match?.id ?? null, match?.file ?? null, result.name ?? "", result.status);
  }
  db.prepare("DELETE FROM suite_runs WHERE id NOT IN (SELECT id FROM suite_runs ORDER BY created_at DESC LIMIT 50)").run();
  db.prepare("DELETE FROM suite_test_results WHERE suite_id NOT IN (SELECT id FROM suite_runs ORDER BY created_at DESC LIMIT 50)").run();
  return { id, ...counts };
};

export const suiteCoverage = (db: DatabaseSync, docId: string) => {
  const latest = db.prepare("SELECT * FROM suite_runs WHERE doc_id = ? ORDER BY created_at DESC LIMIT 1").get(docId) as Record<string, unknown> | undefined;
  const tests = Number((db.prepare("SELECT COUNT(*) AS count FROM test_index").get() as { count: number }).count);
  const rules = db.prepare("SELECT status, COUNT(*) AS count FROM business_rules WHERE doc_id = ? GROUP BY status").all(docId) as Array<{ status: string; count: number }>;
  const linked = Number((db.prepare("SELECT COUNT(DISTINCT test_id) AS count FROM rule_tests rt JOIN business_rules br ON br.id = rt.rule_id WHERE br.doc_id = ?").get(docId) as { count: number }).count);
  const historyRows = db.prepare("SELECT id, total, passed, failed, skipped, created_at FROM suite_runs WHERE doc_id = ? ORDER BY created_at DESC LIMIT 10").all(docId) as Array<Record<string, unknown>>;
  const files = latest ? db.prepare(
    "SELECT file, SUM(status = 'pass') AS passed, SUM(status = 'fail') AS failed, SUM(status = 'skip') AS skipped, COUNT(*) AS total FROM suite_test_results WHERE suite_id = ? AND file IS NOT NULL GROUP BY file ORDER BY file",
  ).all(String(latest.id)) as Array<Record<string, unknown>> : [];
  return {
    lineHistory: listCoverageHistory(db, docId),
    history: historyRows.map(row => ({ id: String(row.id), total: Number(row.total), passed: Number(row.passed), failed: Number(row.failed), skipped: Number(row.skipped), at: Number(row.created_at) })),
    files: files.map(row => ({ file: String(row.file), total: Number(row.total), passed: Number(row.passed), failed: Number(row.failed), skipped: Number(row.skipped) })),
    latest: latest ? {
      id: String(latest.id), total: Number(latest.total), passed: Number(latest.passed),
      failed: Number(latest.failed), skipped: Number(latest.skipped), errored: Number(latest.errored),
      at: Number(latest.created_at),
    } : null,
    tests,
    linkedTests: linked,
    unlinkedTests: Math.max(0, tests - linked),
    rules: Object.fromEntries(rules.map(row => [row.status, Number(row.count)])),
  };
};

export const listAllRules = (db: DatabaseSync): IBusinessRule[] => {
  const rows = db.prepare("SELECT * FROM business_rules").all() as Array<Record<string, unknown>>;
  return rows.map(rowToRule);
};

export const recordCoverageSnapshot = (db: DatabaseSync, docId: string, files: Array<{ file: string; covered: number; total: number; percent: number }>, suiteId?: string) => {
  const total = files.reduce((sum, item) => sum + item.total, 0);
  const covered = files.reduce((sum, item) => sum + item.covered, 0);
  const percent = total ? Math.round((covered / total) * 100) : 0;
  const id = `cov-${randomUUID()}`;
  db.prepare("INSERT INTO coverage_snapshots (id, doc_id, percent, files_json, suite_id, created_at) VALUES (?,?,?,?,?,?)")
    .run(id, docId, percent, JSON.stringify(files), suiteId ?? null, Date.now());
  db.prepare("DELETE FROM coverage_snapshots WHERE doc_id = ? AND id NOT IN (SELECT id FROM coverage_snapshots WHERE doc_id = ? ORDER BY created_at DESC LIMIT 50)").run(docId, docId);
  return { id, percent, covered, total };
};

export const listCoverageHistory = (db: DatabaseSync, docId: string, limit = 20) => {
  const rows = db.prepare("SELECT percent, created_at FROM coverage_snapshots WHERE doc_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?").all(docId, limit) as Array<{ percent: number; created_at: number }>;
  return rows.map(row => ({ percent: Number(row.percent), at: Number(row.created_at) }));
};
