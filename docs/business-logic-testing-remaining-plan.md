# Business-logic testing: remaining hardened plan

Status: proposed
Supersedes the remaining checklist in `business-logic-testing-plan.md`.
The implemented core remains: rule model, block extraction, test index, mapping,
runner, statuses, badges, LLM rule candidates.

This plan closes the remaining gaps and hardens the model.

---

## 0. What changed in the plan

The first plan mixed several different questions. This version separates them:

1. Is the rule approved by a human?
2. Is the rule linked to tests?
3. Did linked tests pass?
4. Is the result stale after code changes?
5. Is the rule covered by the whole test suite?
6. Does the rule describe a real business invariant?

A rule cannot be `passing` merely because it is `approved`, covered by a file,
or confirmed by an LLM.

### New rule lifecycle

```text
draft
  -> approved
      -> covered
          -> passing
          -> failing
      -> uncovered
  -> stale
  -> dismissed
```

- `draft` - extracted by block/LLM/code, not trusted yet.
- `approved` - human accepted the rule as real.
- `covered` - at least one high-confidence test link.
- `passing` - all authoritative linked tests passed on current hashes.
- `failing` - at least one authoritative linked test failed.
- `uncovered` - no authoritative test link.
- `stale` - code/test hash changed after the last run.
- `dismissed` - explicitly ignored.

`passing` requires:
- approved rule;
- at least one authoritative test;
- latest run pass;
- matching code/test hash;
- no conflicting failed tests.

---

## 1. Rule approval and ownership

### Data additions

```sql
ALTER TABLE business_rules ADD COLUMN approved_at INTEGER;
ALTER TABLE business_rules ADD COLUMN approved_by TEXT;
ALTER TABLE business_rules ADD COLUMN last_run_at INTEGER;
ALTER TABLE business_rules ADD COLUMN code_hash TEXT;
ALTER TABLE business_rules ADD COLUMN test_hash TEXT;
ALTER TABLE business_rules ADD COLUMN coverage TEXT NOT NULL DEFAULT 'uncovered';
```

New statuses: `uncovered`, `approved` (in addition to existing).

### API/MCP

```text
business_rule_approve { ruleId }
business_rule_dismiss { ruleId }
business_rule_reopen { ruleId }
```

Rules extracted by LLM stay `draft` until approved.

### Acceptance

- LLM rule cannot become `passing` without approval.
- Dismissed rule disappears from board badges but stays in DB.
- Approval is tenant-scoped.

---

## 2. Test mapping hardening

Current mapping links by symbol imports and name tokens. That can be too broad.

### Mapping levels

```text
explicit   - rule.testIds contains the test          confidence 1.0
symbol     - test imports the exact rule symbol      confidence 0.9
file       - test file is the colocated rule test    confidence 0.8
name       - test name contains rule title tokens    confidence <=0.6
llm        - suggested by model                     confidence <=0.6, needs review
```

Only `explicit`, `symbol`, `file` are authoritative for `passing`.
`name` and `llm` links require approval.

### Table

```sql
ALTER TABLE rule_tests ADD COLUMN authoritative INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rule_tests ADD COLUMN approved_at INTEGER;
```

### Acceptance

- A weak name match does not produce `passing`.
- Ambiguous mapping is shown as `unknown`/`needs review`.
- Rule detail shows every link, source and confidence.
- Removing a test link recomputes status.

---

## 3. Coverage model

Do not call line coverage "business logic coverage".

### Coverage states

```text
linked-test coverage:
  none / weak / authoritative

execution coverage:
  never_run / pass / fail / mixed / stale
```

Store:

```sql
CREATE TABLE rule_coverage (
  rule_id TEXT PRIMARY KEY,
  linked_tests INTEGER NOT NULL,
  authoritative_tests INTEGER NOT NULL,
  passed INTEGER NOT NULL,
  failed INTEGER NOT NULL,
  skipped INTEGER NOT NULL,
  errored INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
```

### Rules

- `covered` means authoritative linked tests exist.
- `passing` means they passed on current hashes.
- whole-suite coverage is a separate metric, not a rule status.
- a rule can be fully covered for its specific behavior and still not cover the
  whole project.

### Acceptance

- UI shows linked/authoritative/pass/fail counts.
- A rule with zero authoritative tests cannot be `passing`.
- Stale hash changes status to `stale` before re-run.
- Whole-board analysis reports uncovered approved rules.

---

## 4. Test generation as proposals

Never write generated tests directly into the main repo or silently mark a rule
passing.

### Flow

```text
approved rule
  -> generate test patch
  -> save proposal
  -> show diff
  -> human approves
  -> apply to isolated worktree
  -> run
  -> if pass: offer patch
  -> if fail: keep proposal + failure output
```

### Table

```sql
CREATE TABLE rule_test_proposals (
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
```

### MCP tools

```text
business_rule_generate_test { ruleId, framework? }
business_rule_test_proposal { proposalId }
business_rule_apply_test { proposalId, apply: false }
```

### Generation rules

- include rule statement, codeRefs, existing test conventions;
- target Vitest first;
- write a failing test first if the rule is a bug;
- no production code changes;
- patch-only output;
- never auto-merge;
- never auto-mark `passing` until approval and run.

### Acceptance

- A proposal contains only test-file changes.
- Applying the proposal without approval is rejected.
- Generated test runs in isolated worktree.
- If generated test fails, rule stays failing and the proposal keeps output.
- No board text is executed as a shell command.

---

## 5. Runner hardening

### Configuration

Add repo-local `st3.test.json`:

```json
{
  "framework": "vitest",
  "command": ["pnpm", "exec", "vitest", "run", "--reporter=json", "--outputFile=.st3/test-results.json"],
  "timeoutMs": 120000,
  "isolatedWorktree": true,
  "allowedRoots": ["."]
}
```

Rules:

- command is an argv array, not a shell string;
- no interpolation of board text;
- timeout;
- run from repo root or isolated worktree;
- parse JSON result file;
- support Vitest and Jest adapters;
- reject commands outside allowed roots;
- redact secrets from output.

### Normalize result

```ts
type INormalizedTestResult = {
  name: string;
  file: string;
  status: "pass" | "fail" | "skip" | "error";
  durationMs: number;
  output?: string;
};
```

### Acceptance

- Command injection is impossible from board text.
- Missing JSON report -> `error`, never false `passing`.
- Runner timeout -> `error`.
- Worktree is removed after run.
- Test output is capped and redacted.

---

## 6. Rules UI completion

Current state: Rules section inside Analysis + badges.

Remaining:

- [ ] full Rules tab with filters;
- [ ] rule detail modal;
- [x] approve/dismiss/reopen API/MCP/UI;
- [ ] linked tests with confidence/source;
- [ ] last run output;
- [ ] generate test proposal button;
- [ ] apply/deny proposal;
- [ ] stale badge;
- [ ] click badge -> rule detail;
- [ ] FAIL pulse;
- [ ] badge zoom-safe.

### Badge semantics

```text
PASS    approved + authoritative tests pass + current hash
FAIL    any authoritative test failed
NO TEST approved but no authoritative link
DRAFT   not approved
STALE   hash changed after run
```

### Acceptance

- UI state matches DB after restart.
- Badge click opens rule detail.
- FAIL is visibly pulsing.
- Filtering by severity/status works.
- Empty state explains how to add `RULE:`.

---

## 7. Failing live e2e

New script/test:

1. Create a rule on a temp block.
2. Link a test that fails.
3. Run rule.
4. Verify DB status `failing`.
5. Verify board badge `FAIL`.
6. Fix the test or code.
7. Re-run.
8. Verify `PASS`.
9. Verify stale after code hash change.
10. Clean up temp block/rule/run.

Acceptance: real browser + real test command, not only mocks.

---

## 8. CI mode

Commands:

```bash
st3 analysis --doc "$JAM_DOCS" --json --fail-on high
st3 rules run --doc "$JAM_DOCS" --json --fail-on high
```

Exit codes:

```text
0 - no findings at/above threshold
1 - findings at/above threshold
2 - execution/config error
```

CI rules:

- no board writes;
- no auto-apply proposals;
- stable JSON output;
- include rule IDs, statuses, test names, severity;
- logs redact secrets.

### Acceptance

- CI fails on a failing rule.
- CI passes on passing rules.
- JSON is stable and parseable.
- No board mutation in CI mode.

---

## 9. Cross-project comparison

After single-project hardening:

- rule key shared by statement/contract;
- compare A/B:
  - missing rule in one project;
  - different invariants;
  - different tests;
  - different storage/API contracts;
  - different error policy.
- create `Shared rules / differences` section;
- output conflicts and unification proposals.

Not part of the first pilot.

---

## 10. Phases

### R1 - lifecycle/approval

- [x] statuses; schema;
- [x] approve/dismiss/reopen API/MCP/UI;
- [ ] tests.

### R2 - mapping hardening

- [x] authoritative links;
- [ ] weak-link review;
- [x] coverage table and counts;
- [ ] tests.

### R3 - proposals

- [x] proposal table;
- [ ] test generation prompt;
- [x] patch-only output;
- [x] explicit approval/apply; generated test patch.
- [ ] tests.

### R4 - runner hardening

- [x] `st3.test.json` config.
- [x] argv command, no shell by default;
- [x] optional/default worktree via config;
- [ ] Vitest/Jest adapters;
- [x] redaction/timeout;
- [ ] tests.

### R5 - UI

- [~] Rules section + approve/dismiss; full tab still pending.
- [ ] detail modal;
- [x] approve/dismiss;
- [ ] proposal flow;
- [ ] badge click;
- [ ] browser smoke.

### R6 - failing e2e

- [x] failing live e2e: FAIL badge verified, cleanup done.
- [x] live FAIL -> STALE -> approve -> PASS.
- [ ] stale.

### R7 - CI

- [~] `st3 analysis` CI exists; `st3 rules run` pending.
- [ ] JSON/exit code;
- [ ] no board writes.

### R8 - cross-project

- [ ] shared rule comparison;
- [ ] difference report.

---

## 11. Acceptance summary

The skill is complete for the pilot when:

- rules require human approval;
- only authoritative tests can make a rule pass;
- test generation is patch-only and human-approved;
- runner is argv-based, isolated and timeout-safe;
- board shows PASS/FAIL/NO TEST/DRAFT/STALE;
- FAIL pulses red;
- failing e2e passes in a real browser;
- CI exits non-zero on failing rules;
- stale detection works after code/test changes;
- no LLM or board text can certify a rule.

Until then it is a **useful static+linked-test advisor**, not a complete
business-logic test system.

---

## 12. Execution log

- 2026-12-13 - lifecycle approval/dismiss/reopen, authoritative links, coverage table.
- 2026-12-13 - repo-local `st3.test.json`, argv runner, optional worktree, redaction.
- 2026-12-13 - rules approve/dismiss UI; tests 206 skill / 196 board.
- 2026-12-13 - pending: full Rules tab, test proposals, failing live UI, `st3 rules run`, cross-project.

- 2026-12-13 - test proposals (patch-only, explicit approval), `st3 rules` CI command, proposal UI.
- 2026-12-13 - pending: full Rules tab/detail, live failing UI e2e, cross-project.

- 2026-12-13 - live failing rule: approved -> 3 linked tests -> FAIL badge; temp test/rule/block removed.
- 2026-12-13 - empty POST body parsing fixed for approve/dismiss/reopen.

- 2026-12-13 - live pass-after-fail verified; temp test/rule/block removed.

- 2026-12-13 - watcher verified: touching a test refreshes index and relinks rules.

- 2026-12-13 - auto-codeRefs disabled by default for analysis; opt-in ST3_ANALYSIS_AUTO_REFS=on.
- 2026-12-13 - test_index dedupes it.each names; unique test_id per occurrence.
