# Board analysis skill plan

Status: proposed  
Scope: separate analysis capability for the St3 board skill  
Goal: analyze an application from the board scheme + code + hypotheses, find implementation and business-logic gaps, and produce evidence-backed findings.

---

## 1. Problem

A board may contain:

- implemented blocks mapped to code;
- blocks with no code (`codeRefs` missing);
- hypotheses (`proposed/approved`) that are not in code yet;
- issues and recommendations;
- nested expansions;
- tests, API contracts, storage schemas and data flow spread across files.

The skill must answer:

- what is implemented and where;
- what is specified on the board but missing in code;
- what exists in code but is missing from the board;
- where business logic, types, API, storage or data flow contradict each other;
- which hypotheses are still unvalidated;
- what tests are missing;
- what should be fixed first.

The analysis must be evidence-backed, scoped and repeatable.

---

## 2. Principles

1. Board is specification and intent; code is implementation.
2. Hypotheses are not facts; they must be marked as hypotheses.
3. Deterministic checks run before LLM reasoning.
4. LLM is used only for semantic comparison and explanation, never as the only evidence.
5. Every finding cites block ids, code refs and line numbers.
6. Analysis does not change code and does not mark a block implemented.
7. Findings are written as issues or proposed hypotheses, never silently applied.
8. Analysis is scoped: whole app, one branch, one block or one focus scope.
9. Results are cached and invalidated by board rev + code hash.
10. Confidence and severity are explicit.

---

## 3. Separate skill boundary

The analysis skill is a separate module/package, not part of board rendering.

Proposed layout:

```text
tools/st3-skill/src/analysis/
  types.ts
  graph.ts
  evidence.ts
  rules.ts
  code-extractors.ts
  llm.ts
  report.ts
  store.ts
  index.ts
tools/st3-skill/src/mcp/analysis-tools.ts
tools/st3-skill/skills/st3-analysis/SKILL.md
```

Board, bridge and focus remain unchanged except for analysis tools and finding display.

The skill owns:

- analysis run lifecycle;
- evidence graph;
- rule engine;
- LLM prompts and JSON schema;
- finding dedupe/severity;
- report generation;
- analysis persistence.

The board owns:

- visual status;
- issue/proposal rendering;
- user confirmation.

---

## 4. Inputs and scope

Analysis input:

```ts
type IAnalysisInput = {
  docId: string;
  focusId?: string;
  rootObjectIds?: string[];
  depth?: number;
  codeRoots: string[];
  codeRev?: string;       // git commit or file hash aggregate
  includeTests: boolean;
  includeHypotheses: boolean;
  categories?: FindingCategory[];
};
```

Scope levels:

- whole board;
- focus scope;
- a branch (block + descendants);
- one block.

Rules:

- if `focusId` exists, analysis reads only that scope;
- if no scope, whole board but with budget limits;
- code roots are tenant-scoped;
- no files outside code roots.

---

## 5. Evidence graph

Everything must link to evidence.

```ts
type IEvidence =
  | { kind: "block"; objectId: string; text: string; state: ProvenanceState }
  | { kind: "hypothesis"; objectId: string; proposalId: string; note?: string }
  | { kind: "code"; file: string; symbol: string; startLine: number; endLine: number; hash: string }
  | { kind: "test"; file: string; symbol?: string; hash: string }
  | { kind: "api"; method: string; path: string; file: string; line: number }
  | { kind: "storage"; mechanism: "d1" | "r2" | "do" | "sqlite" | "localStorage"; tableOrKey: string; file: string; line: number }
  | { kind: "type"; name: string; file: string; line: number };

type IFinding = {
  id: string;
  runId: string;
  category: FindingCategory;
  severity: "blocker" | "high" | "medium" | "low";
  confidence: number; // 0..1
  title: string;
  detail: string;
  recommendation: string;
  evidence: IEvidence[];
  blockIds: string[];
  codeRefs: string[];
  status: "open" | "accepted" | "dismissed" | "fixed";
};
```

Graph edges:

- `block -> code` via explicit or auto-resolved `codeRefs`;
- `block -> hypothesis` via provenance;
- `block -> issue`;
- `code -> test`;
- `api -> handler -> service -> storage`;
- `type -> field -> storage`.

---

## 6. Analysis categories

### Implementation coverage

- block implemented but no codeRefs;
- codeRefs point to missing files/symbols;
- block proposed/approved but no implementation;
- code exists but no board block;
- expansion stale.

### Business logic

- decision has no condition in code;
- code branch has no board representation;
- unreachable flow;
- conflicting rules;
- missing error/retry path;
- hypothesis contradicts code.

### Types and contracts

- block fields vs TypeScript types;
- API request/response vs board data;
- nullable/optional mismatch;
- enum/status mismatch;
- serialization/validation mismatch.

### Data and storage

- board data flow vs actual storage;
- missing table/column/index;
- D1/R2/DO usage mismatch;
- retention/deletion rules;
- localStorage vs backend mismatch;
- migration missing.

### Tests

- implemented block without tests;
- test exists but no assertion;
- untested branch;
- stale test refs.

### Security/performance

- auth/permission missing;
- secret leakage;
- unbounded query/loop;
- N+1;
- missing pagination;
- unsafe external input.

---

## 7. Pipeline

```text
1. Load board scope
2. Load focus scope and expansion tree
3. Resolve codeRefs (explicit -> auto search)
4. Build code index (symbols, types, routes, storage, tests)
5. Build evidence graph
6. Run deterministic rules
7. Run scoped LLM semantic analysis
8. Merge/dedupe findings
9. Assign severity/confidence
10. Persist analysis run and findings
11. Write board issues/proposals
12. Return summary/report
```

### 7.1 Deterministic rules

Examples:

- `A101` implemented block without codeRefs;
- `A102` codeRef points to missing symbol;
- `A103` proposed block has no code;
- `A104` code symbol not referenced by any block;
- `A105` expansion stale;
- `A106` decision block without branch code;
- `A107` API route not on board;
- `A108` storage table not on board;
- `A109` type field mismatch;
- `A110` implemented block without tests;
- `A111` board hypothesis contradicts code;
- `A112` missing auth on endpoint;
- `A113` unbounded query/loop.

### 7.2 LLM pass

LLM receives only:

- scoped blocks and edges;
- codeRefs and symbol signatures;
- relevant types/routes/storage;
- hypothesis notes;
- deterministic findings.

LLM must return JSON:

```json
{
  "findings": [
    {
      "category": "business_logic",
      "severity": "high",
      "confidence": 0.8,
      "title": "...",
      "detail": "...",
      "recommendation": "...",
      "blockIds": ["..."],
      "codeRefs": ["file#symbol"],
      "evidence": [{"kind":"code","file":"...","symbol":"...","startLine":1,"endLine":2}]
    }
  ]
}
```

Rules:

- no code edits;
- no evidence -> drop finding;
- confidence < 0.5 -> needs review;
- max findings per scope;
- dedupe by category+blockIds+codeRefs+title hash.

---

## 8. Persistence

```sql
analysis_runs(
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  focus_id TEXT,
  scope_hash TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

analysis_findings(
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

analysis_cache(
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
```

Invalidation:

- board `rev`;
- scope hash;
- code file hashes;
- generator version.

---

## 9. Tools/API

MCP:

```text
analysis_start {docId, focusId?, rootObjectIds?, depth?, options?}
analysis_status {runId}
analysis_findings {runId, severity?, category?}
analysis_explain {findingId}
analysis_apply {runId, findingIds, mode:"issues"|"proposals"|"both"}
analysis_cancel {runId}
analysis_diff {runId}
```

HTTP bridge:

```text
POST /st3/analysis/start
GET  /st3/analysis/:id
GET  /st3/analysis/:id/findings
POST /st3/analysis/:id/apply
POST /st3/analysis/:id/cancel
```

Rules:

- `analysis_start` returns runId immediately;
- work runs as a job/worker;
- progress events: `resolving_code`, `indexing`, `rules`, `llm`, `writing`;
- analysis never writes code;
- `analysis_apply` writes only issues/proposals, after confirmation.

---

## 10. Board integration

- Findings are written as:
  - issue metadata + red outline for blockers/high;
  - proposed hypotheses (blue) for suggested design changes;
  - analysis note for low/medium summary.
- Each finding links to block ids and codeRefs.
- Stale analysis badge when board/code changed.
- Analysis panel:
  - run status;
  - severity filters;
  - category filters;
  - confidence;
  - "open issue" / "make proposal";
  - dismiss/accept.
- Do not mark blocks implemented automatically.

---

## 11. Scope and context budget

- Focus scope limits block/code context.
- Code context:
  - symbols only, not full files unless needed;
  - per-file token budget;
  - tests as names/assertions, not full source.
- LLM prompt budget configurable.
- Large app: analyze in slices (branch/phase), merge findings.
- Whole-board analysis is a batch of scoped analyses.

---

## 12. Phases

### P1. Analysis skeleton

- types, run model, SQLite tables;
- `analysis_start/status/cancel`;
- board scope + evidence graph;
- no LLM.

### P2. Deterministic checks

- code index integration;
- codeRefs resolution;
- A101-A110;
- findings + report JSON.

### P3. Code extractors

- API routes;
- storage (D1/R2/DO/SQLite/localStorage);
- types/contracts;
- tests.

### P4. LLM semantic pass

- scoped prompt;
- JSON schema validation;
- dedupe/confidence;
- no evidence -> drop.

### P5. Board findings

- issues/proposals;
- analysis panel;
- stale badge;
- accept/dismiss.

### P6. Incremental/cache

- scope hash + code hash;
- reuse fresh runs;
- diff findings between runs.

### P7. Tests/e2e

- sample app fixtures;
- missing codeRef;
- API mismatch;
- type mismatch;
- hypothesis contradiction;
- stale invalidation;
- tenant isolation.

---

## 13. Acceptance criteria

- Analysis never changes code.
- Every finding has evidence and confidence.
- Implemented block without codeRef is found.
- Proposed block without code is found.
- Code route/storage/type not on board is found.
- Hypothesis contradicting code is found.
- Whole-board analysis is split into scoped runs.
- Re-run with unchanged inputs uses cache.
- Findings are written to the board only after confirmation.
- Tenant/codeRoots boundaries are enforced.
- All tests green.

---

## 14. Risks

- LLM false positives -> deterministic evidence required.
- CodeRefs auto-resolution can be wrong -> confidence + review.
- Large codebase cost/time -> scoped slices, cache.
- Board hypotheses may be intentionally ahead of code -> category separate from bug.
- Dynamic code (runtime routes, env) -> extractor limits must be visible.
- Schema differences may be intentional -> severity depends on evidence.
- Writing too many issues -> dedupe and severity caps.

---

## 15. What not to do

- do not let analysis edit code;
- do not mark blocks implemented automatically;
- do not trust LLM without evidence;
- do not analyze the whole repo in one prompt;
- do not create duplicate issues every run;
- do not hide low-confidence findings;
- do not cross tenant/code roots.

---

## 16. Implementation status

- [x] P1 analysis run model + SQLite tables + scope.
- [x] P1 analysis_start/findings/apply/cancel MCP tools.
- [x] P1 HTTP /st3/analysis/start and /st3/analysis/apply.
- [x] P2 deterministic A101/A102/A103/A105/A107/A108/A110 checks.
- [x] P2 findings dedupe + aggregation by category/title + scoped code filtering.
- [x] P3 API/storage/test extractors.
- [~] P3 type extractors (basic via TypeScript symbol index; no field-level comparison yet).
- [x] P4 LLM semantic pass (DeepSeek, JSON findings, evidence validation; optional `useLlm=false`); live run produced 9 semantic findings.
- [x] P5 findings -> issues or proposed hypothesis blocks; analysis panel with severity filter.
- [x] P6 same scope/codeHash cache + `analysis_diff` between runs.
- [~] P7 unit tests for analysis/rules/apply; full UI e2e pending.

Live scoped check: 7 blocks, 2 code files, 1 finding (`Implemented block has no matching test`).

## 17. Execution log

- 2026-12-13 — analysis backend, rules, extractors, MCP/HTTP, tests — d0b7fd3
- 2026-12-13 — analysis UI panel, apply issues, run cache — 0792fe0
- 2026-12-13 — blockless findings blocks and analysis diff — 369caa1
- 2026-12-13 — proposals mode, severity filter and blockless proposals — 34b3f17
- 2026-12-13 — UI diff between analysis runs — a8ae750
- 2026-12-13 — grouped findings (59 -> 8) and cache versioning — 38e09fa
- 2026-12-13 — DeepSeek semantic pass + evidence validation — 8a9f057
- 2026-12-13 — filter infrastructure storage noise, analysis cache v4, live semantic findings — ed76437
- 2026-12-13 — missing-claim validation in LLM pass, semantic findings 9 -> 4 — d50244e
- 2026-12-13 — auto-codeRefs for scoped analysis, cache v6 — ee4e695
- 2026-12-13 — whole-board auto-refs with exact/prefix threshold, cache v8, findings 43 -> 11 — c6e63d8
- 2026-12-13 — filter low-confidence file-mismatch semantic findings, cache v9, findings 11 -> 9 — 353883f
- 2026-12-13 — e2e analysis/issues/proposals/cache/diff test, codeRefs evidence in panel, cache v10 — 192d32c
- 2026-12-13 — persist auto codeRefs with unique-candidate guard, UI button, e2e — 5e43d59
- 2026-12-13 — strict semantic evidence validation, cache v13 — pending commit
