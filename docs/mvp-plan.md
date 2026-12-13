# St3 MVP plan: first real project

Status: proposed
Goal: reach a **minimum viable pilot** where one real project can use the board
with T3 Code without losing state, without manual process babysitting, and
without trusting unverified AI analysis.

This is not a production/multi-tenant plan. MVP scope is deliberately one
project, one board, one bridge, one T3 thread and one code root.

---

## 1. MVP definition

A pilot is successful when this loop works repeatedly:

```text
open board -> draw/validate -> link code -> focus/expand
-> T3 implements a block -> tests pass -> mark implemented
-> analysis finds evidence-backed issues -> human reviews
-> fix -> re-analysis -> diff
```

Hard requirements:

- one project = one board doc;
- one bridge instance;
- one T3 project/thread;
- one `ST3_CODE_ROOTS`;
- bridge/API/UI survive restart and do not require a chat terminal;
- Focus scopes survive MCP restart;
- analysis is advisory and deterministic-first;
- no secrets in T3 settings;
- a documented backup/restore path exists;
- one scripted e2e passes against the real local stack.

Explicitly out of scope for MVP:

- multi-tenant shared bridge;
- autonomous code implementation without a T3 turn;
- semantic analysis treated as truth;
- full L3 source viewer;
- Cloudflare production deployment;
- mobile/Windows service support;
- merge/push automation.

---

## 2. Current state

### Already usable

- [x] Board draw/read/validate through MCP.
- [x] Diagram compiler and validation.
- [x] Issues and hypotheses/provenance.
- [x] `codeRefs` and code -> diagram sync.
- [x] Focus API and MCP tools.
- [x] Expansion draft/fresh/collapse, colored branches, free-space placement.
- [x] Recursive collapse of nested expansions.
- [x] Auto-codeRefs resolution by block text.
- [x] Analysis deterministic rules + optional DeepSeek pass.
- [x] Analysis UI with issues/proposals/refs/diff.
- [x] Tenant doc allowlist.
- [x] Unit/board tests: 198 + 196.

### Blockers for a real pilot

- [ ] Focus scopes are in MCP process memory and are lost on restart.
- [ ] API/UI/bridge are started manually; background processes have died.
- [ ] No single start/stop/status command for the whole pilot stack.
- [ ] No scheduled backup/restore procedure for `.wrangler` and bridge DB.
- [ ] No complete live e2e covering draw -> code -> implemented -> analysis.
- [ ] Analysis LLM can produce false positives; no pilot-safe default.
- [ ] Expansion UI live cycle is not fully verified after service restarts.
- [ ] No runbook for recovering a stale bridge/outbox/job.

---

## 3. Phase P0 - freeze and baseline

### P0.1 Create a pilot branch

- [ ] Freeze the pilot on `st3-focus-integration` or a new `st3-mvp`.
- [ ] Tag the current commit as `st3-mvp-baseline`.
- [ ] Record the commit SHA in this file.

### P0.2 Backup current state

- [ ] Stop API before copying Wrangler state.
- [ ] Copy `packages/api/.wrangler` to `backups/YYYY-MM-DD/wrangler`.
- [ ] Copy `~/.config/st3/config.json` without printing secrets.
- [ ] Copy `data/bridge.sqlite`.
- [ ] Verify restore into a temporary path.

Acceptance: a board snapshot can be restored and opened after deleting the
temporary state.

---

## 4. Phase P1 - one-command pilot runtime

### P1.1 Split runtime roles

Use three supervised processes:

```text
Jam API     127.0.0.1:8787   wrangler dev --local --enable-containers=false
Jam UI      127.0.0.1:5175   built Vite app (preview or static server)
St3 bridge  127.0.0.1:8790   node dist/bridge.js
```

- [ ] Build the app once with `pnpm --filter @uikit/app build`.
- [ ] Serve the built app instead of the dev server for the pilot.
- [ ] Add `scripts/pilot/start.sh`, `stop.sh`, `status.sh`.
- [ ] Add launchd plist files for API/UI/bridge (or use one supervisor).
- [ ] Enable restart on crash.
- [ ] Keep logs in `~/.local/state/st3/logs`.
- [ ] Health endpoints:
  - API `/api/docs`;
  - bridge `/healthz`;
  - UI `/`.

### P1.2 One config file

Pilot config must contain:

```json
{
  "tenantId": "pilot-project",
  "jamApi": "http://127.0.0.1:8787",
  "jamDocs": ["<board-id>"],
  "port": 8790,
  "dbPath": "<path>/pilot.sqlite",
  "t3ProjectId": "<t3-project>",
  "t3ThreadId": "<t3-thread>",
  "codeRoots": ["<repo>"]
}
```

- [ ] Pin exactly one doc, one thread, one code root.
- [ ] Reject startup when `jamDocs` is empty.
- [ ] Reject a doc outside the allowlist.

### P1.3 Startup order

1. API.
2. UI.
3. bridge.
4. T3 MCP server.

Acceptance:

- `./scripts/pilot/start.sh` brings all three up;
- `status.sh` reports health;
- killing any process restarts it;
- a browser refresh shows the same board.

---

## 5. Phase P2 - persistence

### P2.1 Persist Focus scopes

Add SQLite tables in `src/db.ts`:

```text
focus_sessions(focus_id, tenant_id, doc_id, depth, created_at)
focus_objects(focus_id, object_id)
focus_edges(focus_id, edge_id)
```

- [ ] Replace the in-memory `createScopeStore` in MCP with a DB-backed store.
- [ ] Load scope on `board_focus_get`.
- [ ] Delete scope on `board_focus_close`.
- [ ] Enforce tenant/doc ownership on load.
- [ ] Keep an in-process cache for speed, but DB is authoritative.

Acceptance: create a scope, restart MCP, `board_focus_get` returns it.

### P2.2 Expansion persistence

Already stored on board objects:

- [ ] Verify after API restart:
  - parent expansion;
  - child `parentId`;
  - `connectorIds`;
  - collapse state;
  - branch colors.
- [ ] Add H-codes for broken expansion records.

### P2.3 Analysis persistence

Already in SQLite:

- [ ] Verify runs/findings survive bridge restart.
- [ ] Add a retention limit, e.g. keep the last 50 runs per doc.
- [ ] Add `analysis_findings --run` and diff after restart.

---

## 6. Phase P3 - stability and recovery

### P3.1 Bridge heartbeat/watchdog

- [ ] Add `/healthz` readiness checks for Jam API and T3 MCP.
- [ ] Log bridge uptime, tenant, doc list, pending outbox.
- [ ] Add a watchdog that restarts a dead child process.
- [ ] Do not replay a job prompt twice after restart.

### P3.2 Outbox/job recovery

- [ ] On startup, replay only pending outbox entries.
- [ ] Jobs left `running` after a crash go to `failed` or `queued` with an
      explicit retry flag; never silently remain running.
- [ ] `board_job_progress` is idempotent for the same object/status.

### P3.3 Board save safety

- [ ] Confirm revision conflicts return 409 and merge path.
- [ ] Confirm pending-save recovery in the browser.
- [ ] Verify a stale tab cannot overwrite a newer board.

Acceptance: kill bridge during a job, restart, and finish the job without
duplicating blocks or prompts.

---

## 7. Phase P4 - pilot UX polish

- [ ] Expansion menu:
  - Russian labels;
  - loading/pulsing;
  - error toast;
  - L1/L2/L3 modes;
  - terminator guard.
- [ ] Collapse:
  - descendants and connectors;
  - nested collapsed state preserved.
- [ ] Branch:
  - distinct color;
  - distinct arrows;
  - no overlap;
  - placeholder while waiting.
- [ ] Code map:
  - files/symbols/statements;
  - codeRefs evidence;
  - empty state when no codeRefs.
- [ ] Analysis panel:
  - findings;
  - severity filter;
  - issues/proposals;
  - auto-refs;
  - run diff.
- [ ] Remove debug-only controls from the pilot board.

Acceptance: all actions reachable without knowing object ids.

---

## 8. Phase P5 - pilot-safe analysis

### P5.1 Default mode

- [ ] Add `ST3_ANALYSIS_LLM=advisory|off`.
- [ ] Pilot default: deterministic only, LLM advisory/manual.
- [ ] Never auto-apply analysis findings.
- [ ] Require human confirmation for issues/proposals.

### P5.2 Evidence rules

- [ ] Deterministic findings are primary.
- [ ] Semantic findings require valid `file#symbol`.
- [ ] Missing-claim cannot survive if the symbol exists.
- [ ] File-mismatch claims with low confidence are dropped.
- [ ] Show confidence and evidence in UI.
- [ ] Mark auto-resolved refs as `auto` in the UI.

### P5.3 Analysis e2e

- [ ] Run on scoped block.
- [ ] Apply one issue.
- [ ] Create one proposal.
- [ ] Persist one auto-ref.
- [ ] Compare two runs.
- [ ] Verify findings survive bridge restart.

Acceptance: analysis is useful but never blocks the pilot on false positives.

---

## 9. Phase P6 - live e2e

Create `scripts/pilot/e2e.mjs`.

Scenario:

1. Health check API/UI/bridge.
2. Create/open a test board.
3. Draw a small diagram.
4. Validate.
5. Add codeRefs.
6. Create a Focus scope.
7. Expand a block (L1 or L2).
8. Collapse and restore.
9. Run analysis.
10. Apply one issue and one proposal.
11. Open the board in the browser.
12. Verify issue/proposal/badge/code map.
13. Restart bridge.
14. Verify board, expansion, scope, analysis run.
15. Compare analysis runs.

Acceptance: script exits 0 against the real stack, not mocks.

---

## 10. Phase P7 - runbook

Create `docs/pilot-runbook.md`:

- start/stop/status;
- how to open the board;
- how to install/update the MCP server;
- how to rotate Jam token/cookie;
- how to restart T3 MCP session;
- how to recover a stale job/outbox;
- how to restore a backup;
- how to inspect logs;
- how to run tests;
- how to roll back to the baseline tag.

---

## 11. Phase P8 - go/no-go

Pilot is allowed only when all are true:

- [ ] start/stop/status works from a clean shell;
- [ ] services restart after crash and reboot;
- [ ] board survives API restart;
- [ ] Focus survives MCP restart;
- [ ] expansion survives bridge restart;
- [ ] analysis survives bridge restart;
- [ ] e2e script passes;
- [ ] backup and restore demonstrated;
- [ ] no secrets in settings/logs;
- [ ] tenant allowlist rejects a foreign doc;
- [ ] one real T3 implementation block passed tests and was marked implemented;
- [ ] human reviewed analysis findings.

If any item fails, the pilot is not approved.

---

## 12. Minimal execution order

1. P0 backup + baseline tag.
2. P1 supervised pilot runtime.
3. P2 Focus persistence.
4. P3 job/outbox recovery.
5. P5 pilot-safe analysis defaults.
6. P4 UX polish.
7. P6 live e2e.
8. P7 runbook.
9. P8 go/no-go.

Do not start multi-tenant work, L3 source editing, or autonomous implementation
before the pilot checklist is green.

---

## 13. Risks

| Risk | Mitigation |
|---|---|
| Focus lost on restart | SQLite-backed store |
| Bridge dies silently | supervisor + health + restart |
| Board overwritten by stale tab | revision guard + pending save |
| Analysis false positives | deterministic default + evidence + human review |
| Duplicate prompts after restart | idempotent outbox/jobs |
| Expansion overlaps blocks | free-space allocator + validation |
| Secrets leak | 0600 config, `${ENV}` only, log redaction |
| Backup not restorable | restore drill before pilot |
| Multiple projects mix | one instance per tenant |

---

## 14. Pilot acceptance summary

The board is ready for the first real project when it is:

- one project;
- one bridge;
- persistent;
- restart-safe;
- backed up;
- human-reviewed for analysis;
- e2e verified.

Until then it is a working prototype, not a pilot-ready tool.
