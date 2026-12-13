# Business-logic testing skill: implementation plan

Status: proposed
Goal: turn the current analysis skill into an evidence-backed business-logic
verification system:

```text
business rule -> linked block -> linked code -> linked test
-> test run -> pass/fail/unknown -> board status -> re-analysis
```

This plan extends, not replaces, the existing analysis skill.

Current state:

- [x] scoped/whole-board analysis;
- [x] deterministic findings;
- [x] optional DeepSeek semantic pass;
- [x] evidence `file#symbol`;
- [x] issues/proposals/auto-refs;
- [x] analysis cache/diff/UI;
- [x] analysis fix/re-analysis e2e.

Current gap:

- [ ] business rules are not a first-class entity;
- [ ] no test-to-rule mapping;
- [ ] no test runner;
- [ ] no per-rule pass/fail/coverage on the board;
- [ ] no invariant verification;
- [ ] no cross-project A/B rule comparison;
- [ ] semantic findings remain heuristic;
- [ ] no CI mode.

Pilot scope for this skill:

- one project;
- one board;
- TypeScript/JavaScript;
- Vitest first, Jest second;
- tests run in an isolated worktree;
- no automatic code changes;
- LLM proposes rules/tests, human approves;
- no multi-tenant.

---

## 1. Product model

### Business rule

```ts
type IBusinessRule = {
  id: string;
  docId: string;
  blockIds: string[];
  title: string;
  statement: string;          // "A user cannot publish without email"
  kind:
    | "invariant"
    | "precondition"
    | "postcondition"
    | "state_transition"
    | "authorization"
    | "data_contract"
    | "side_effect"
    | "error_policy";
  severity: "blocker" | "high" | "medium" | "low";
  source: "user" | "block" | "code" | "llm";
  confidence: number;
  status:
    | "draft"
    | "active"
    | "covered"
    | "passing"
    | "failing"
    | "unknown"
    | "stale"
    | "dismissed";
  evidence: IEvidence[];
  codeRefs: string[];
  testIds: string[];
  createdAt: number;
  updatedAt: number;
};
```

### Test link

```ts
type IRuleTest = {
  ruleId: string;
  testId: string;
  confidence: number;   // mapping confidence
  source: "explicit" | "symbol" | "name" | "llm";
};
```

### Test run

```ts
type IRuleRun = {
  id: string;
  ruleId: string;
  testId?: string;
  status: "pass" | "fail" | "skip" | "error";
  durationMs: number;
  output: string;
  codeHash: string;
  boardRev: number;
  startedAt: number;
  finishedAt: number;
};
```

### Board display

For each rule:

- `passing` -> green badge;
- `failing` -> red pulsing outline + issue;
- `covered` but not run -> amber;
- `draft`/unknown -> neutral;
- `stale` -> amber with refresh.

Rules can be attached to one or more blocks. A block can have multiple rules;
worst status wins.

---

## 2. Storage

Add to `tools/st3-skill/src/db.ts`:

```sql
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
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rule_tests (
  rule_id TEXT NOT NULL,
  test_id TEXT NOT NULL,
  confidence REAL NOT NULL,
  source TEXT NOT NULL,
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
```

Indexes:

```sql
CREATE INDEX IF NOT EXISTS idx_rules_doc ON business_rules(doc_id);
CREATE INDEX IF NOT EXISTS idx_rule_tests_rule ON rule_tests(rule_id);
CREATE INDEX IF NOT EXISTS idx_rule_runs_rule ON rule_runs(rule_id, started_at);
```

---

## 3. Rule extraction

### 3.1 From board blocks

File: `src/analysis/rules-extract.ts` (new).

Parse block text conventions:

```text
RULE: <statement>
INVARIANT: <condition>
INPUT: field: Type
OUTPUT: field: Type
ERROR: <code/behavior>
STORAGE: <table/bucket>
CODE: path#symbol
```

Rules:

- explicit `RULE`/`INVARIANT` -> active;
- hypothesis blocks -> draft rules;
- implemented blocks without rules -> candidate rule, not active;
- unknown text -> no invented rule;
- each rule stores evidence `blockId + text + provenance`.

### 3.2 From code

Use `src/analysis/extract.ts` and `src/expand/code-index.ts`:

- exported functions/classes;
- route handlers;
- storage reads/writes;
- validation branches;
- auth checks;
- tests;
- public types.

Candidate rules from code:

- input validation;
- permission checks;
- status transitions;
- unique constraints;
- required fields;
- error codes;
- idempotency/retry.

### 3.3 From hypotheses

Proposed/approved blocks become `draft` rules. They are visible but not
counted as verified until a test or static invariant passes.

### 3.4 From LLM

File: `src/analysis/llm-rules.ts` (new).

- LLM receives scoped blocks + code symbols + existing tests.
- Returns candidate rules, each with `file#symbol` evidence.
- Invalid evidence -> drop.
- LLM never sets `passing`.
- Human approval required before `active`.

---

## 4. Test indexing and mapping

### 4.1 Test index

Files: `src/analysis/test-index.ts` (new).

For each Vitest/Jest file:

- file path;
- `describe`/`it`/`test` names;
- line range;
- imported symbols;
- covered `codeRefs` by name;
- file hash.

Output:

```ts
type ITestCase = {
  id: string;
  file: string;
  name: string;
  symbol?: string;
  startLine: number;
  endLine: number;
};
```

### 4.2 Mapping rules to tests

Priority:

1. explicit `testIds` on the rule;
2. test file imports the rule's symbol;
3. test name contains the rule title/symbol;
4. LLM suggestion with confidence < 1, requires human accept.

Ambiguous mapping -> `unknown`; do not mark passing.

### 4.3 Missing tests

If a rule has no test:

- status `covered` only if static checks pass;
- otherwise `unknown`;
- create issue `business rule has no test`.

---

## 5. Test runner

New file: `src/analysis/test-runner.ts`.

Input:

```ts
type ITestRunInput = {
  root: string;
  command: string;       // configured allowlisted command
  testIds?: string[];
  timeoutMs: number;
};
```

Rules:

- run only inside configured `ST3_CODE_ROOTS`;
- use an isolated worktree for write-heavy runs;
- no shell interpolation with board text;
- timeout;
- capture stdout/stderr;
- parse JSON reporter when available;
- map test results to rule/test rows;
- no automatic code edits;
- no production secrets.

Suggested Vitest command:

```bash
pnpm exec vitest run --reporter=json --outputFile=<tmp>
```

### Result mapping

- test id -> pass/fail/skip/error;
- update `rule_runs`;
- recompute rule status:
  - any fail -> `failing`;
  - all selected pass -> `passing`;
  - skipped/no test -> `covered` or `unknown`;
  - code hash changed -> `stale`.

### Board write

`board_block_status` is not used for test results. A separate rule-status
engine writes:

- issue for failing;
- issue for missing test;
- amber/green badges via rule metadata;
- no implementation/provenance changes.

---

## 6. UI

Files:

- `packages/board/src/board/analysis-ui.tsx`;
- new `packages/board/src/board/rules-ui.tsx`;
- `packages/board/src/board/board.css`;
- `packages/board/src/board/BoardApp.tsx`.

### Rules tab

In Analysis panel:

- tabs: Findings / Rules / Tests / Runs;
- rule status;
- severity;
- block links;
- codeRefs;
- linked tests;
- last run;
- run button;
- approve/dismiss.

### Board badges

- green `PASS`;
- red pulsing `FAIL`;
- amber `NO TEST`;
- gray `DRAFT`;
- stale marker.

Badge must scale with board zoom like expansion badges.

### Rule detail

Click badge/block:

- statement;
- inputs/outputs;
- evidence;
- codeRefs;
- tests;
- last run output;
- recommendation.

### Issue link

Failing rule -> issue on block:

```text
code: BIZ_RULE_FAIL
title: <rule title>
detail: <failed test / expected vs actual>
recommendation: fix code or test
```

---

## 7. API and MCP

### MCP tools

```text
business_rule_list
business_rule_create
business_rule_update
business_rule_link
business_rule_run
business_rule_approve
business_rule_dismiss
test_index_refresh
test_run
test_results
```

### HTTP endpoints

```text
POST /st3/rules/extract
GET  /st3/rules?docId=
POST /st3/rules
POST /st3/rules/:id/run
POST /st3/rules/:id/approve
POST /st3/rules/:id/dismiss
GET  /st3/rules/:id
GET  /st3/tests
POST /st3/tests/refresh
```

All endpoints check tenant/doc allowlist.

---

## 8. Analysis integration

Extend `analysis_start`:

- deterministic findings;
- business rules extraction;
- test coverage map;
- test execution only if explicitly requested (`runTests: true`);
- findings include rule status.

New finding categories:

- `business_rule` - invariant/contract;
- `test_coverage` - missing/weak test;
- `rule_failure` - failed test;
- `rule_stale` - code changed.

LLM remains advisory; deterministic test results are authoritative.

---

## 9. Cross-project comparison

Phase after single-project MVP.

Add:

- project A/B labels in rule model;
- shared rule key;
- compare:
  - rule present only in A/B;
  - different invariants;
  - different validation;
  - different tests;
  - different storage/API contracts.

Board section `Shared rules / differences`.

Output:

- duplicated logic;
- conflicting contracts;
- missing feature in one project;
- different error policies.

---

## 10. Phases

### P1 - rule model/storage

- [x] DB tables.
- [x] rule store functions.
- [x] tenant guards.
- [ ] tests.

### P2 - deterministic extraction

- [x] block parser (`RULE/INVARIANT/INPUT/OUTPUT/ERROR`).
- [ ] candidate rules from code.
- [x] evidence validation.
- [ ] tests.

### P3 - test index/mapping

- [x] Vitest/Jest test index (624 tests indexed).
- [x] symbol/name mapping.
- [ ] ambiguous mapping -> unknown.
- [x] missing-test findings.
- [ ] tests.

### P4 - test runner

- [x] allowlisted configurable command.
- [x] optional isolated worktree (`ST3_TEST_WORKTREE=1`).
- [x] timeout.
- [x] JSON reporter parsing.
- [x] rule status update.
- [ ] tests.

### P5 - board UI

- [x] Rules section in Analysis + rules badges.
- [x] badges PASS/FAIL/NO TEST/DRAFT/STALE.
- [x] pulsing red for fail.
- [ ] issue creation.
- [ ] board zoom-safe badges.
- [ ] browser smoke.

### P6 - LLM rules/tests

- [x] candidate rule extraction with evidence (optional DeepSeek).
- [ ] test proposal generation.
- [ ] human approval.
- [ ] no auto-pass.

### P7 - e2e

- [x] rule from block;
- [ ] test missing -> issue;
- [x] add test -> pass (live rule run passed);
- [ ] break code -> fail;
- [ ] fix -> pass;
- [ ] board badge changes;
- [ ] diff between runs.

### P8 - CI mode

- [x] `st3 analysis` CLI command;
- [x] JSON report (`--json`);
- [x] exit code by severity (`--fail-on`);
- [x] CI mode reads analysis only; no board writes.

---

## 11. File map

```text
tools/st3-skill/src/analysis/
  rules-extract.ts
  llm-rules.ts
  test-index.ts
  test-runner.ts
  rule-store.ts
  rule-engine.ts
  run.ts (extend)
  extract.ts (extend)

tools/st3-skill/src/mcp/tools.ts
tools/st3-skill/src/actions.ts
tools/st3-skill/src/db.ts

packages/board/src/board/
  analysis-ui.tsx
  rules-ui.tsx
  BoardApp.tsx
  board.css

tests/
  rule-store.test.ts
  rule-extract.test.ts
  test-index.test.ts
  test-runner.test.ts
  rule-e2e.test.ts
```

---

## 12. Acceptance criteria

- A block can own one or more business rules.
- Each rule has evidence and codeRefs.
- Each rule shows test coverage.
- Running tests updates rule status on the board.
- Failing rule is red and pulsing.
- Missing test is amber + issue.
- Rule without evidence is rejected.
- LLM cannot mark a rule passing.
- Re-analysis invalidates stale rules after code changes.
- Rule status survives bridge/MCP restart.
- Tenant isolation holds.
- No test command injection from board text.
- Tests cover rule extraction, mapping, runner, UI smoke.

---

## 13. Risks

| Risk | Mitigation |
|---|---|
| Flaky tests | mark flaky, retry once, retain logs |
| Weak mapping | confidence + human approval |
| Huge test suite | run only selected tests per rule |
| Board text injection | no shell interpolation |
| LLM hallucinated rules | valid `file#symbol` evidence + approval |
| Rule duplication | stable key `block+statement+codeRefs` |
| Test runner in prod repo | isolated worktree |
| False green | require deterministic test result, not LLM |
| Code changes invalidate tests | codeHash + stale status |

---

## 14. Definition of done

The business-logic testing skill is done for the pilot when:

- rules are first-class and visible on the board;
- each rule links to code and tests;
- tests can be run on demand;
- pass/fail/unknown is evidence-backed;
- failing rules pulse red and create issues;
- missing tests are explicit;
- LLM only proposes, never certifies;
- one real project can run the full cycle without manual DB access.

Until then the current analysis skill remains a **static advisor**, not a
business-logic test system.

---

## 15. Execution log

- 2026-12-13 - rule model/store, block extraction, test index/mapping, test runner, rules UI, live PASS badge.
- 2026-12-13 - live rule run: 2 focus-store tests passed; status passing.
- 2026-12-13 - remaining: code/LLM rule candidates, isolated worktree, failing-test e2e, CI mode.

- 2026-12-13 - failing-test unit e2e, isolated worktree option, `st3 analysis --json --fail-on` CLI.
