# Agent reliability plan: identity, action log, evals, remediation, sandbox

Status: implemented core (P1/P2/P3/P7/P8)
Scope: ideas 1, 2, 3, 7, 8 from the agent behaviour review.
Repo: `/Users/dmitrijsuvalov/Projects/jam-st3`

## Goal

Reduce the failure modes already observed in practice:

- wrong board/tab activated because browser, bridge, and MCP had different docIds;
- changes made by the agent are hard to inspect or undo;
- skill behaviour is verified manually;
- security findings can look "closed" without verified evidence;
- test runner is not OS-isolated.

## Principles

- Never guess the target board: verify tenant, docId, and title before writes.
- Every mutating action is observable and reversible where technically possible.
- A finding is not closed without a test or reproducible evidence.
- Untrusted commands run in a separate OS boundary, not in the host shell.
- The human can see what the agent did, why, and what remains unknown.
- Avoid new implicit defaults: mismatches and unsafe actions fail closed.

## Priority and rollout

| Order | Initiative | First value | Depends on |
|---|---|---|---|
| 1 | Board identity guard | No wrong-board writes/activation | existing MCP/bridge config |
| 2 | Agent action ledger + undo | Recover from bad/structural changes | board snapshots API |
| 3 | Golden scenarios/eval harness | Catch skill regressions in CI | fake board + bridge tests |
| 7 | Security remediation registry | Honest finding lifecycle | repo + CI |
| 8 | Real sandbox for test runner | Safe execution of project commands | container runtime |

Implement in this order. Each step must keep existing boards and bridge SQLite data.

---

## 1. Board identity guard

### Problem

A browser tab was open on `doc-98...`, while the MCP server was configured for
`doc-047...`. Activation looked successful but opened a tab on another board.
The user saw "nothing happened".

### Design

Add a resolved identity envelope to every bridge/MCP tool response and request:

```ts
type BoardIdentity = {
  tenantId: string;
  docId: string;
  title: string;
  rev: number;
  source: "mcp" | "bridge" | "browser";
  clientId?: string;
  tabId?: string | null;
};
```

The identity is resolved from the board snapshot and bridge config, never trusted
from free text.

Add two explicit tools:

```text
board_identity { docId } -> BoardIdentity
board_open_tab {
  docId,
  tabId?,
  expectTitle?: string,
  expectTenant?: string
}
```

Rules:

- Every mutating tool (`board_*`, `analysis_apply`, `business_rule_apply_test`,
  `test_index_refresh`, etc.) checks the resolved `docId` against the configured
  allowlist and returns `board_identity_mismatch` if the target differs.
- `board_open_workflow`/`board_tab_activate` returns:
  - `docId`, `docTitle`, `tabId`, `tabTitle`, `rev`;
  - `uiTarget`: `{ bridgePort, docId, tabId, eventId }`.
- If the UI has registered an active board (`GET /st3/active-board?clientId=...`
  or the current preview tab), and the tool target docId differs, activation is
  blocked with:
  ```json
  {
    "error": "board_identity_mismatch",
    "requested": {"docId": "doc-047"},
    "uiActive": {"docId": "doc-98"},
    "action": "Ask the user which board to use or open a new browser tab"
  }
  ```
- MCP config and bridge config include a visible `activeBoard` in `/healthz` and
  in `board_identity`; do not silently fall back to another docId.

### Files

- `tools/st3-skill/src/mcp/tools.ts` — identity context/helper, new tools.
- `tools/st3-skill/src/actions.ts` — identity/gate checks on bridge routes.
- `bin/st3-bridge.ts` — expose active board/tenant in health.
- `scripts/pilot/start.sh` — print active `JAM_DOCS` and `ST3_TENANT_ID`.
- `packages/board/src/board/BoardApp.tsx` — report active board/identity to bridge.
- `packages/board/src/board/BoardApp.tsx` — block/notify when SSE event targets
  another docId.

### Tests

- wrong docId => explicit `board_identity_mismatch`, no write;
- allowed docId => success;
- activation event carries docId + title;
- UI ignores events for another docId and shows a clear message;
- browser active doc differs from tool target => no tab activation.

### Acceptance

- An agent cannot open or mutate a tab on a board different from the active UI
  board without an explicit user decision.
- Every successful activation reports both board and tab identity.
- The mismatch is visible in logs and in the tool response.

---

## 2. Agent action ledger and undo

### Problem

Agent changes are visible only as `rev` updates and diffs. There is no single
place to see what the agent did, and no reliable "undo last agent action".

### Data model

Add bridge SQLite tables:

```sql
CREATE TABLE IF NOT EXISTS agent_actions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  tab_id TEXT,
  tool_name TEXT NOT NULL,
  source TEXT NOT NULL, -- mcp | bridge | cli
  request_json TEXT NOT NULL,
  before_rev INTEGER,
  after_rev INTEGER,
  summary TEXT NOT NULL,
  undoable INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS action_snapshots (
  action_id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
```

Snapshots store compact board state (`doc` + `positions` + `tabs + activeTab`),
not arbitrary user files. Keep last N snapshots per board (e.g. 50) and prune
only snapshots older than the retention window.

### Action recording

Wrap mutating MCP/bridge actions in a helper:

```ts
const action = beginAgentAction({
  db, tenantId, docId, tabId, toolName, request,
});
try {
  const before = await board.read(docId);
  const result = await mutate();
  action.finish({ afterRev: result.rev, summary, snapshot: undoable ? before : null });
} catch (error) {
  action.fail(error);
}
```

High-risk actions always save a snapshot:

- `board_clear`;
- `board_split_sections`;
- `board_auto_split_tabs`;
- `board_split/unsplit`;
- `board_delete_parts`;
- bulk `board_set_code_refs`;
- version restore.

### API / MCP

```text
board_actions_list { docId, limit? }
board_action_get { actionId }
board_action_undo { actionId, confirm: true }
```

Rules:

- Undo is allowed only if the current `rev` matches `after_rev` of the action
  (or the current state matches the stored snapshot fingerprint).
- Undo creates a new action and a new rev; it never rewrites history.
- If the board changed after the action, return `action_stale` with a diff and
  require explicit merge/version restore.
- Undo restores tab definitions and active tab; focus scopes are reset or
  remapped using explicit object IDs.

### UI

In the board top bar / history panel:

- "Activity" tab: agent actions, time, tool, tab, summary;
- "Undo" button for the latest undoable agent action;
- diff preview before undo;
- warning when action is not undoable because files/binaries were changed.

### Files

- `tools/st3-skill/src/db.ts` — tables/indexes.
- `tools/st3-skill/src/actions.ts` — action wrapper/routes.
- `tools/st3-skill/src/mcp/tools.ts` — action wrappers and new tools.
- `packages/board/src/board/history.tsx` (new or existing history panel).
- `packages/board/src/board/BoardApp.tsx` — activity UI.

### Tests

- normal write records action + before/after rev;
- clear/split creates undo snapshot;
- undo restores exact snapshot and rev increments;
- undo fails with `action_stale` after an intervening user edit;
- pruning keeps last N and does not delete active action snapshots.

### Acceptance

- User can answer "what did the agent do in this tab?" from UI/API.
- A destructive/structural agent action can be undone without manual DB edits.
- Undo never silently overwrites concurrent user work.

---

## 3. Golden scenarios and eval harness

### Problem

The skill is verified with ad-hoc manual prompts and temporary scripts. There is
no regression set for the new workflow-tab behaviour.

### Golden scenario format

Add `tools/st3-skill/evals/*.json`:

```json
{
  "id": "open-workflow-receiving-writeoff",
  "board": "fixtures/board-workflows.json",
  "request": "Открой блок-схему приёмки товара и взаимодействия со списанием",
  "mode": "auto",
  "expect": {
    "tool_calls": ["board_tabs_list", "board_workflow_create", "board_tab_activate"],
    "action": "created",
    "tab_title_contains": ["Приёмка", "Списание"],
    "must_include_objects": ["storage/receive", "storage/writeoff"],
    "active_tab": "created",
    "context_must_not_include": ["unrelated/block"],
    "no_mutation": false
  }
}
```

Scenarios to cover:

1. open existing exact tab;
2. open existing by alias/description;
3. ambiguous candidates => `needs_choice`;
4. two domain tabs => combined reference workflow;
5. no match => create empty workflow;
6. clone workflow => source unchanged, clones isolated;
7. `All` returns full original layout and tab summaries;
8. wrong board identity is rejected;
9. `analysis_apply_refs` diagnostics;
10. business-rule extract diagnostics and linked test run.

### Runner

Add CLI:

```bash
st3 eval --board fixtures/board-workflows.json --cases evals/workflow-tabs.json
st3 eval --live --doc <docId> --cases evals/pilot.json
```

Implementation:

- deterministic fake board client + in-memory SQLite for unit eval;
- optional live mode against bridge;
- compare tool sequence, normalized response, tab definitions, snapshot diff;
- store machine-readable `eval-report.json`;
- exit 1 on mismatch.

### Files

- `tools/st3-skill/src/eval/runner.ts` (new);
- `tools/st3-skill/src/eval/fixtures.ts` (new);
- `tools/st3-skill/src/cli.ts` — `eval` command;
- `tools/st3-skill/evals/*.json`;
- `tools/st3-skill/tests/eval.test.ts`.

### Acceptance

- CI runs deterministic evals with no network, no real boards, no secrets.
- A change that breaks workflow-tab opening or tab context fails a named eval.
- Each eval has expected action, tool path, tab identity, context boundary and
  revision/no-mutation expectation.

---

## 7. Security remediation registry

### Problem

The audit findings existed as Markdown/JSON files, while fixes were tracked
separately. A partially mitigated finding can look closed.

### Data model

Add a versioned repo file, `security/findings.json`:

```json
{
  "schema": 1,
  "findings": [
    {
      "id": "AUD-001",
      "title": "Default share role = editor",
      "severity": "high",
      "status": "verified",
      "component": "packages/api",
      "evidence": [{"file": "packages/api/migrations/0016_private_share_default.sql"}],
      "fix": {"commit": "sha", "files": ["packages/api/src/app.ts"]},
      "verification": {
        "tests": ["packages/api/tests/share-default.test.ts"],
        "commands": ["pnpm --filter @uikit/api test"],
        "verifiedAt": "2026-12-14",
        "verifiedBy": "agent"
      },
      "remainingRisk": "Existing documents with editor role were not migrated."
    }
  ]
}
```

Allowed statuses:

- `open` — confirmed, no mitigation;
- `in-progress` — implementation underway;
- `mitigated` — mitigation exists, verification pending;
- `verified` — test/evidence exists and passes;
- `accepted-risk` — explicit human decision with reason;
- `rejected` — false positive/not applicable with evidence.

### Rules

- `verified` requires at least one test or reproducible verification command.
- `mitigated` cannot be displayed as closed in reports/UI.
- `accepted-risk` requires human note and expiry/review date.
- Finding changes are reviewed with code changes.
- A `verify` command checks that referenced files and tests exist; optionally
  runs the listed tests.
- Audit report generation is derived from this registry, not hand-copied.

### API / CLI

```bash
st3 security list
st3 security show AUD-001
st3 security verify AUD-001 --run-tests
```

### Files

- `security/findings.json` (new);
- `tools/st3-skill/src/security/registry.ts` (new);
- `tools/st3-skill/src/cli.ts`;
- `tools/st3-skill/tests/security-registry.test.ts`;
- `docs/security-fixes-plan.md` links to registry.
- CI job: validate schema and run `st3 security verify`.

### Acceptance

- A finding cannot be marked `verified` without existing evidence/test.
- The final report clearly separates `verified`, `mitigated`, `accepted-risk`,
  and `open`.
- The existing AUD-001..008 are migrated into the registry without inflating
  status: AUD-001/AUD-007 stay partial/remainingRisk until closed.

---

## 8. Real sandbox for test runner

### Problem

The test runner now uses `shell:false`, rejects shell metacharacters, and
filters env, but it still runs in the host filesystem/network with host
permissions. A worktree is not a security boundary.

### Design

Use an external runner abstraction:

```ts
type ISandboxRunner = {
  run(input: {
    image: string;
    cwd: string;
    argv: string[];
    env: Record<string, string>;
    network: "none" | "allowlisted";
    timeoutMs: number;
    memoryMb: number;
    cpuLimit: number;
  }): Promise<{ code: number | null; output: string; durationMs: number }>;
};
```

Default local pilot implementation: container runtime (Docker/Podman compatible):

```text
mount source copy read-only at /workspace
tmpfs HOME=/tmp/home
--network=none by default
--read-only rootfs
--cap-drop=ALL
--pids-limit=256
--memory=1024m
--cpus=1
--timeout -> kill container
copy test outputs/coverage to a clearly bounded output dir
```

`st3.test.json` adds:

```json
{
  "sandbox": {
    "enabled": true,
    "runtime": "docker",
    "image": "node:22-bookworm-slim",
    "network": "none",
    "memoryMb": 1024,
    "cpus": 1,
    "outputDir": ".st3-out"
  }
}
```

Rules:

- `runRule` uses sandbox runner when enabled; if runtime is unavailable, fail
  with `sandbox_unavailable` instead of silently running on host in strict
  mode.
- No host env secrets are passed; only the allowlist and test config.
- Network disabled by default; explicit allowlist only for dependency install
  phase if user approves.
- Test command is argv, never a shell string.
- Kill process group/container on timeout and on cancellation.
- Preserve logs with redaction; never mount user home directory.
- Isolated worktree copy is still used inside the sandbox when requested.

### Files

- `tools/st3-skill/src/analysis/sandbox.ts` (new);
- `tools/st3-skill/src/analysis/test-config.ts` — parse/validate sandbox config;
- `tools/st3-skill/src/analysis/rule-engine.ts` — route test commands through
  sandbox runner;
- `tools/st3-skill/src/analysis/test-runner.ts` — host runner remains fallback
  for non-strict/local use;
- `tools/st3-skill/tests/sandbox.test.ts` — fake runner + integration smoke when
  Docker is available;
- docs: runbook and `st3.test.json` reference.

### Tests

- fake sandbox runner receives argv, cwd, env allowlist, limits, network=none;
- command injection rejected before runner;
- timeout kills and returns failure;
- strict mode fails when container runtime is missing;
- no host `SPRITE_TOKEN`/`T3_CREDENTIAL` in sandbox env;
- optional Docker smoke test (skipped when runtime unavailable).

### Acceptance

- On a machine with container runtime, rule tests execute with network=none,
  read-only source mount, tmp HOME, memory/cpu/time limits, and no host secrets.
- Without runtime, strict mode fails closed with a clear error; non-strict mode
  explicitly warns in result.
- The audit residual risk for AUD-007 is removed only after an actual container
  smoke test is recorded in `security/findings.json`.

---

## Implementation order and checkpoints

### Phase A — identity guard (1)

1. Add identity helper/tests in MCP/bridge.
2. Gate all mutating actions.
3. UI active board reporting + mismatch handling.
4. Live check with two docs.

### Phase B — action ledger (2)

1. Add SQLite tables and action wrapper.
2. Record before/after rev and snapshots for structural actions.
3. Add list/get/undo endpoints/tools.
4. UI activity/undo panel.
5. Tests for stale undo and retention.

### Phase C — evals (3)

1. Add fixture board and eval runner.
2. Add 10 golden cases.
3. Add CLI and CI test.
4. Make one deliberately broken branch fail the eval (manual sanity check).

### Phase D — remediation registry (7)

1. Add `security/findings.json` schema + existing AUD-001..008 statuses.
2. Add `st3 security` commands and CI validation.
3. Add remainingRisk fields for AUD-001/AUD-007.

### Phase E — sandbox (8)

1. Add sandbox interface + fake runner tests.
2. Add container implementation and strict-mode fail closed.
3. Add read-only mounts, no-network, limits, timeout kill.
4. Record container smoke result and update AUD-007 status only then.

## Definition of done

- Wrong-board activation/write is impossible without explicit mismatch handling.
- Destructive/structural agent actions have a visible activity record and an undo path.
- Golden eval suite runs in CI and covers workflow-tab regressions.
- Security findings have a verifiable lifecycle; partial is never shown as verified.
- Test runner has an OS-level sandbox path with network/env/FS/time limits and strict fail-closed mode.
- Existing boards, versions, bridge SQLite, and user blocks are preserved.
- `pnpm typecheck`, `pnpm test`, `pnpm build`, skill tests, and relevant smoke tests pass.


## Execution status

- [x] Identity guard: active board in SQLite, `board_identity`, mismatch blocking in MCP/HTTP, UI active-board registration and mismatch notice, event docId guard.
- [x] Action ledger: `agent_actions`, `action_snapshots`, automatic recording in `callTool`, list/get/undo tools and HTTP endpoints, stale undo protection, Activity/Undo UI panel.
- [x] Eval harness: fixtures, runner, `st3 eval`, 6 workflow golden cases, failing-expectation test.
- [x] Security registry: `security/findings.json`, schema validation, `st3 security`, honest mitigated/verified statuses, AUD-001..008.
- [x] Sandbox: `ISandboxRunner`, Docker/Podman container args with read-only workspace, `network=none`, tmp HOME, cap-drop, memory/CPU/PID limits, strict fail-closed, test-config parsing, rule-engine integration, tests.

Verification: `pnpm typecheck` 7/7, `pnpm test` 12/12, `pnpm build` 10/10, skill 252 passed/9 skipped, eval 6/6, security registry 8 findings valid.

Residual: container runtime smoke test is still required to mark AUD-007 verified; existing documents with editor share role remain a separate access-review decision.
