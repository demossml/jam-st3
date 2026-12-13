# St3 master implementation plan

Status: active
Scope: bring St3 from working prototype to a pilot-ready tool for one real
project.
Source documents:

- [`mvp-plan.md`](mvp-plan.md) - pilot scope and go/no-go;
- [`expansion-ux-plan.md`](expansion-ux-plan.md) - expansion UX;
- [`analysis-skill-plan.md`](analysis-skill-plan.md) - analysis skill;
- [`auto-code-refs-plan.md`](auto-code-refs-plan.md) - auto-codeRefs.

This file is the execution master plan. Detailed plans remain the source for
their areas; this file defines order, exact files, interfaces, tests and
acceptance.

---

## 0. Pilot definition

Pilot target:

```text
one real project
one Jam board doc
one bridge instance
one T3 project/thread
one code root
one tenant
```

Pilot loop:

```text
open board
-> draw / validate
-> link code
-> focus / expand
-> T3 implements one block
-> tests pass
-> board marked implemented
-> analysis produces evidence-backed findings
-> human reviews
-> fix
-> re-analysis and diff
```

Pilot is not:

- multi-tenant;
- autonomous implementation without a T3 turn;
- semantic analysis as truth;
- full L3 source editing;
- Cloudflare production deployment;
- automatic merge/push.

---

## 1. Current baseline

Already implemented:

- [x] board MCP read/draw/diagram/validate;
- [x] issues and hypotheses/provenance;
- [x] codeRefs and code-to-diagram sync;
- [x] Focus API and MCP tools;
- [x] expansion draft/fresh/collapse;
- [x] recursive collapse;
- [x] colored branches and overlap-free placement;
- [x] auto-codeRefs resolution;
- [x] analysis deterministic + LLM pass;
- [x] analysis panel/issues/proposals/refs/diff;
- [x] tenant doc allowlist;
- [x] 198 skill tests, 196 board tests.

Known blockers:

- [ ] Focus scopes are in-memory and lost on MCP restart;
- [ ] API/UI/bridge are not supervised as one pilot stack;
- [ ] no start/stop/status scripts for the pilot;
- [ ] no backup/restore drill;
- [ ] bridge crash during job can leave stale/job state;
- [ ] no live full-cycle e2e;
- [ ] analysis must be deterministic-first in the pilot;
- [ ] README/runbook must match the final runtime.

---

## 2. Workstream A - baseline and backup

### A1. Freeze the pilot

Files: git only.

Commands:

```bash
git switch st3-focus-integration
git tag -a st3-mvp-baseline -m "St3 MVP baseline"
git push --no-verify origin st3-mvp-baseline
```

Acceptance: tag exists, current branch clean.

### A2. Backup script

New file: `scripts/pilot/backup.sh`.

Responsibilities:

- stop API service if running;
- copy `packages/api/.wrangler` to `backups/YYYY-MM-DD-HHMM/wrangler`;
- copy bridge SQLite;
- copy `~/.config/st3/config.json` with mode `0600`;
- do not print secrets;
- write a manifest with commit SHA and timestamp;
- restart API.

New file: `scripts/pilot/restore.sh`.

Acceptance:

- restore into a temporary path;
- board opens with the restored snapshot;
- bridge DB contains jobs/analysis runs.

### A3. Restore drill

- [x] delete temporary Wrangler state;
- [x] restore backup;
- [ ] open board;
- [x] verify Wrangler state and bridge DB after restore;
- [ ] verify analysis run and Focus scope after P2.

---

## 3. Workstream B - supervised pilot runtime

### B1. Runtime roles

```text
API       127.0.0.1:8787   wrangler dev --local --enable-containers=false
UI        127.0.0.1:5175   built Vite app
Bridge    127.0.0.1:8790   node dist/bridge.js
```

UI must use the built app for the pilot, not the Vite dev server.

### B2. Scripts

New files:

```text
scripts/pilot/start.sh
scripts/pilot/stop.sh
scripts/pilot/status.sh
scripts/pilot/logs.sh
```

`start.sh`:

1. check ports;
2. start API;
3. start UI;
4. start bridge;
5. wait for health;
6. print board URL.

`stop.sh` stops bridge, UI, API.

`status.sh` checks:

- API `GET /api/docs`;
- UI `GET /`;
- bridge `GET /healthz`;
- bridge tenant/docs;
- pending outbox count.

### B3. Supervisor

Add launchd plists:

```text
scripts/pilot/launchd/app.st3.api.plist
scripts/pilot/launchd/app.st3.ui.plist
scripts/pilot/launchd/app.st3.bridge.plist
```

Each plist must:

- use absolute node/pnpm paths;
- set `WorkingDirectory`;
- redirect stdout/stderr to `~/.local/state/st3/logs`;
- `KeepAlive=true`;
- `RunAtLoad=true`.

Acceptance:

- kill any process -> it restarts;
- reboot -> stack returns;
- no manual terminal required.

### B4. Pilot config

One config, one board, one bridge:

```json
{
  "tenantId": "pilot-project",
  "jamApi": "http://127.0.0.1:8787",
  "jamDocs": ["<board-id>"],
  "port": 8790,
  "dbPath": "<path>/pilot.sqlite",
  "t3ProjectId": "<project>",
  "t3ThreadId": "<thread>",
  "codeRoots": ["<repo>"]
}
```

Startup must fail when:

- `jamDocs` is empty;
- a requested doc is outside the allowlist;
- `codeRoots` is missing for code expansion/analysis.

---

## 4. Workstream C - Focus persistence

### C1. DB schema

File: `tools/st3-skill/src/db.ts`.

```sql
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
```

### C2. Store API

File: `src/focus/scope.ts`.

Add:

```ts
type IFocusStore = {
  create(input: ICreateScope): IFocusScope;
  get(focusId: string): IFocusScope | null;
  close(focusId: string): boolean;
  list(docId: string): IFocusScope[];
};
```

Add `createDbScopeStore(db)` with the same interface.

### C3. MCP wiring

File: `src/mcp/tools.ts`.

- `board_focus_create` uses DB store when `context.db` exists;
- `board_focus_get` loads from DB;
- `board_focus_close` deletes DB rows;
- in-process cache is optional, DB is authoritative.

### C4. Tenant guards

- `focus_sessions.tenant_id` must match bridge tenant;
- `doc_id` must be in `JAM_DOCS`;
- a foreign focus id returns 404/403, never leaks objects.

### C5. Tests

New tests:

- create -> restart MCP -> get;
- close -> get null;
- foreign doc -> reject;
- scope patch outside ids -> reject.

Acceptance: Focus survives MCP and bridge restart.

---

## 5. Workstream D - bridge recovery and jobs

### D1. Health

File: `src/health.ts` / bridge entry.

Add:

```json
{
  "ok": true,
  "tenantId": "pilot-project",
  "docs": ["doc"],
  "pendingOutbox": 0,
  "runningJobs": 0,
  "jamApi": true,
  "t3": true,
  "uptimeSec": 123
}
```

### D2. Startup recovery

On bridge start:

- replay only `outbox.status = 'pending'`;
- jobs `running` older than lease -> `failed` with `error = 'restart'`;
- never send a prompt twice for the same `job_blocks` row;
- log every recovery decision.

### D3. Idempotency

- `board_job_progress` on the same object/status is a no-op;
- expansion complete on the same expansion id is a no-op;
- analysis apply does not duplicate issues/proposal blocks.

### D4. Tests

- kill bridge during running job;
- restart;
- job becomes failed/queued, not stuck running;
- outbox sends once;
- no duplicate child blocks or prompts.

---

## 6. Workstream E - pilot UX completion

### E1. Expansion

Files:

```text
packages/board/src/board/expand-ui.tsx
packages/board/src/board/BoardApp.tsx
packages/board/src/board/board.css
tools/st3-skill/src/expand/apply.ts
```

Checklist:

- [x] right-click menu;
- [x] Russian labels;
- [x] terminator guard;
- [x] draft placeholder;
- [x] parent pulse;
- [x] colored branch;
- [x] colored connectors;
- [x] free-space placement;
- [x] recursive collapse;
- [ ] explicit L1/L2/L3 mode labels in menu;
- [ ] error toast with bridge message;
- [ ] loading state until `fresh/error`;
- [ ] code map empty/error states;
- [ ] collapse/expand live check after bridge restart.

### E2. Analysis

Files:

```text
packages/board/src/board/analysis-ui.tsx
tools/st3-skill/src/analysis/*
```

Checklist:

- [x] panel;
- [x] severity filter;
- [x] issues;
- [x] proposals;
- [x] auto-refs;
- [x] diff;
- [ ] show auto-ref badge/source;
- [ ] disable auto-apply in pilot;
- [ ] empty state when no findings;
- [ ] run history selector.

---

## 7. Workstream F - pilot-safe analysis

### F1. Defaults

Add env:

```text
ST3_ANALYSIS_LLM=advisory|off
```

Pilot default: deterministic only; LLM on explicit user action or `advisory`.

### F2. Evidence policy

- deterministic findings primary;
- semantic finding requires valid `file#symbol`;
- missing-claim dropped if symbol exists;
- file-mismatch with confidence < 0.85 dropped;
- no auto-apply;
- findings show confidence and evidence.

### F3. Persistence

- analysis runs/findings survive restart;
- keep at most 50 runs per doc;
- `analysis_diff` works after restart.

### F4. Tests

- scoped run;
- apply one issue;
- apply one proposal;
- persist one auto-ref;
- restart bridge;
- findings/diff still available.

---

## 8. Workstream G - live e2e

New file: `scripts/pilot/e2e.mjs`.

Scenario:

1. health API/UI/bridge;
2. create/open test board;
3. draw small diagram;
4. validate;
5. add codeRefs;
6. create Focus;
7. expand L2;
8. collapse/expand;
9. analysis;
10. apply one issue;
11. apply one proposal;
12. verify board DOM;
13. restart bridge;
14. verify board, expansion, Focus, analysis;
15. diff two runs.

Acceptance:

- script exits 0;
- no duplicate blocks/prompts;
- board snapshot rev is monotonic;
- secrets not logged.

---

## 9. Workstream H - runbook and docs

New file: `docs/pilot-runbook.md`.

Sections:

- start/stop/status;
- install/update MCP;
- restart T3 MCP session;
- rotate Jam token/cookie;
- recover stale job/outbox;
- restore backup;
- logs;
- tests;
- rollback to baseline.

Update:

- root `README.md` with pilot runtime;
- `tools/st3-skill/README.md` with persistence/recovery;
- `docs/mvp-plan.md` statuses.

---

## 10. Execution order

1. A - baseline + backup.
2. B - supervised runtime.
3. C - Focus persistence.
4. D - bridge recovery.
5. F - pilot-safe analysis.
6. E - UX completion.
7. G - live e2e.
8. H - runbook.
9. Go/no-go.

No multi-tenant, L3 editing or autonomous coding before this list is green.

---

## 11. Go/no-go checklist

- [ ] tag `st3-mvp-baseline`;
- [ ] one-command start/stop/status;
- [ ] services survive reboot;
- [ ] board survives API restart;
- [ ] Focus survives MCP restart;
- [ ] expansion survives bridge restart;
- [ ] analysis survives bridge restart;
- [ ] live e2e passes;
- [ ] backup restore demonstrated;
- [ ] tenant rejects foreign doc;
- [ ] deterministic analysis default;
- [ ] one real T3 block implemented with tests;
- [x] human-review workflow in panel; no auto-apply.
- [ ] no secrets in settings/logs.

If any item fails, pilot is not approved.

---

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Focus lost | SQLite store |
| Bridge dies | launchd + KeepAlive + health |
| Stale job stuck | startup recovery |
| Duplicate prompts | idempotent outbox/jobs |
| Board overwrite | revision guard + pending save |
| Analysis false positives | deterministic default + evidence + review |
| Expansion overlap | free-space allocator + validate |
| Secret leak | 0600 config, env refs, log redaction |
| Backup unusable | restore drill |
| Project mixing | one bridge per tenant |

---

## 13. Definition of done

The board is pilot-ready when:

- one project is isolated;
- the stack starts without a chat terminal;
- state is persistent and restart-safe;
- expansion and analysis are usable from the board;
- analysis is advisory with evidence;
- backup/restore and runbook exist;
- live e2e passes on the real local stack.

Until then it remains a working prototype.

---

## 14. Execution log

- 2026-12-13 - Focus SQLite persistence, bridge recovery, pilot scripts, runbook, live e2e.
- 2026-12-13 - `scripts/pilot/e2e.mjs` passed with Focus surviving MCP restart.
- 2026-12-13 - skill tests 201 passed / board 196 passed.
- 2026-12-13 - backup/restore drill passed into /tmp; launchd installer and live e2e present.

- 2026-12-13 - launchd installed; KeepAlive verified by killing bridge and observing restart.
- 2026-12-13 - production-build browser smoke: context menu + Analysis panel.
- 2026-12-13 - analysis fix/re-analysis e2e: missing-test finding disappears after test added.
- 2026-12-13 - reboot test NOT executed (requires machine reboot).
