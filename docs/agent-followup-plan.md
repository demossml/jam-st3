# Agent behaviour follow-up plan: live UI, tab memory, approvals, leases, plans, decisions, self-check

Status: implemented core (see residuals)
Scope: remaining ideas 4, 5, 6, 9, 10, 11, 12 from `docs/agent-ideas-backlog.md`.
Base: `docs/agent-reliability-plan.md` (P1/P2/P3/P7/P8 implemented).

## Goal

Make the board/agent loop predictable at the collaboration boundary:

- the UI knows exactly which tab/document is active;
- each tab carries its own decisions, open questions and verification state;
- risky actions require explicit approval;
- concurrent agents cannot silently overwrite each other;
- plans and decision memory stay truthful as the repository changes;
- the agent ends every task with an explicit verification/risk statement.

## Shared principles

- One source of truth: board snapshot for document state, bridge SQLite for
  session/lease/approval state, repository files for durable project memory.
- Every state transition has an explicit `rev`/`version`/`etag`.
- Fail closed on identity, lease, approval and stale-version conflicts.
- Never persist secrets in memory/decision/context files.
- All new MCP tools are read-only by default unless a write approval is
  granted.

## Rollout order

| Order | Item | Why first |
|---|---|---|
| 1 | 4. Active-tab/live UI contract | foundation for leases, context and UI feedback |
| 2 | 6. Approval gates by risk | safety boundary before destructive tools |
| 3 | 9. Multi-agent tab leases | prevents concurrent tab corruption |
| 4 | 5. Per-tab memory/context manifest | makes active tab useful and bounded |
| 5 | 11. Decision memory | durable project knowledge, feeds context |
| 6 | 10. Auto-updated plans | keeps checklists honest |
| 7 | 12. Final self-check | closes the loop on every turn |

---

## 4. Active-tab / live UI contract

### Problem

Current UI uses SSE + 3s polling, but events are best-effort, not versioned,
and a stale tab or another browser window can miss an activation. The agent
cannot prove that the UI applied the requested tab.

### Design

Add a versioned session state in bridge SQLite:

```sql
CREATE TABLE IF NOT EXISTS active_tab_state (
  doc_id TEXT PRIMARY KEY,
  tab_id TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  client_id TEXT
);
```

Transition API:

```http
GET  /st3/active-tab?docId=...
POST /st3/active-tab  { docId, tabId, expectedVersion?, clientId }
```

Response:

```json
{
  "docId": "doc-...",
  "tabId": "tab-3",
  "version": 17,
  "updatedAt": 1797260000000,
  "eventId": "tab-17"
}
```

SSE event contract:

```text
event: tab.activate
id: 17
data: {"type":"tab.activate","docId":"doc-...","tabId":"tab-3","version":17}
```

UI behavior:

- `EventSource` reconnects with `Last-Event-ID`;
- on version gap or reconnect, call `GET /st3/active-tab` and reconcile;
- polling fallback every 3s remains;
- event with another `docId` is ignored and shows identity warning (existing);
- UI sends `POST /st3/active-board` on mount;
- if loaded JS is older than bridge `minClientVersion`, show
  "Refresh tab" banner.

MCP tools:

```text
board_active_tab_get { docId } -> { tabId, version }
board_tab_activate { docId, tabId, expectedVersion? }
```

`board_tab_activate` returns `applied: false` with `version` if UI has not
acknowledged within timeout; UI sends `/st3/active-tab/ack` after applying.

### Files

- `tools/st3-skill/src/db.ts`
- `tools/st3-skill/src/board/tab-state.ts`
- `tools/st3-skill/src/actions.ts`
- `tools/st3-skill/bin/st3-bridge.ts` (SSE sequence/ack)
- `tools/st3-skill/src/mcp/tools.ts`
- `packages/board/src/board/BoardApp.tsx`

### Tests

- event carries monotonic version and docId;
- reconnect with `Last-Event-ID` does not replay stale or duplicate tabs;
- wrong docId event is ignored with warning;
- UI ack is recorded; timeout returns `applied:false`;
- fallback polling reconciles after missed SSE;
- version gap triggers snapshot/tab reload.

### Acceptance

- Agent can verify the UI applied a tab activation.
- Reconnect/missed event cannot leave UI silently on the wrong tab.
- Wrong-document events never switch the active board.

---

## 6. Approval gates by risk

### Problem

Some tools can delete/clear/split/share/auth/execute shell. The agent should
not decide unilaterally whether a risky operation is acceptable.

### Risk classes

```ts
type RiskClass =
  | "read"       // no mutation
  | "low"        // create/update block metadata
  | "medium"     // move, layout, split sections, bulk refs
  | "high"       // delete, clear, replace snapshot, share/auth changes
  | "critical";  // shell/test runner, production deploy, secret access
```

Examples:

| Tool | Risk |
|---|---|
| `board_outline`, `board_tab_context` | read |
| `board_draw`, `board_patch_parts` | low |
| `board_split_sections`, `board_align`, `board_layout` | medium |
| `board_clear`, `board_delete_parts`, `board_split_sections` with replace | high |
| any shell/test command | critical |
| share role/auth/public link change | high |

### Design

Add policy table:

```sql
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  args_hash TEXT NOT NULL,
  risk TEXT NOT NULL,
  status TEXT NOT NULL, -- pending | approved | denied | expired
  requested_by TEXT NOT NULL,
  approved_by TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
```

Flow:

1. A mutating tool checks `riskClass(tool,args)`.
2. If class >= configured threshold, tool returns
   `approval_required` instead of executing:
   ```json
   {
     "error": "approval_required",
     "approvalId": "appr-...",
     "tool": "board_clear",
     "risk": "high",
     "summary": "Delete 178 objects and 183 connectors",
     "expiresAt": 1797260600000
   }
   ```
3. User approves in board UI or through a dedicated tool:
   ```text
   board_approval_list { docId }
   board_approval_resolve { approvalId, decision: "approve" | "deny" }
   ```
   In T3/agent mode, approval must come from a human-facing control, not the
   same agent tool loop. The UI renders a confirmation card with object counts
   and affected tabs.
4. Approved tool retry includes `approvalId`; bridge verifies docId, tool
   name, args hash, expiry, one-time use.
5. All attempts (requested/approved/denied/expired/executed) are recorded in
   `agent_actions`.

Never auto-approve:
- `board_clear` without explicit scope;
- `board_delete_parts` for > N objects;
- share/auth changes;
- shell/test commands outside configured sandbox.

### Files

- `tools/st3-skill/src/approvals.ts` (new)
- `tools/st3-skill/src/actions.ts`
- `tools/st3-skill/src/mcp/tools.ts`
- `packages/board/src/board/BoardApp.tsx` / approval card
- `docs/pilot-runbook.md`

### Tests

- high-risk tool without approval returns `approval_required`, no mutation;
- denied approval leaves board unchanged;
- approved retry executes once and expires;
- args hash mismatch / wrong docId / expired approval rejected;
- low-risk tools still work without approval;
- UI approval card shows object/tab counts.

### Acceptance

- Destructive/share/auth/shell actions cannot run without explicit human
  approval.
- Approval is scoped to one action, one doc, one args hash, one use.
- Every approval decision is in the action ledger.

---

## 9. Multi-agent tab leases

### Problem

Two agents or a user and an agent can edit the same tab concurrently. Board
rev conflicts help at snapshot level, but they are late and do not establish
which agent owns a tab.

### Design

Add leases in bridge SQLite:

```sql
CREATE TABLE IF NOT EXISTS tab_leases (
  doc_id TEXT NOT NULL,
  tab_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  session_id TEXT,
  expires_at INTEGER NOT NULL,
  renewed_at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, tab_id)
);
```

MCP tools:

```text
board_lease_acquire { docId, tabId, ttlSec?, ownerId? }
board_lease_renew   { docId, tabId, leaseId }
board_lease_release { docId, tabId, leaseId }
board_lease_list    { docId }
```

Rules:

- A mutating tool on a tab with an active foreign lease returns
  `tab_lease_conflict: owned by <agent> until <time>`.
- A lease requires an explicit tab ID (or active tab resolved by tool);
  `All` cannot be leased as a mutation scope.
- TTL default 10 min; renew while working; expired lease can be reclaimed with
  `lease_expired` diagnostic.
- Board UI shows lease owner badge next to tab title.
- A lease does not prevent human edits; it prevents competing agents and warns
  before overwrite.
- `board_action_undo` requires lease on the action's tab unless no lease exists.

### Files

- `tools/st3-skill/src/leases.ts` (new)
- `tools/st3-skill/src/actions.ts`
- `tools/st3-skill/src/mcp/tools.ts`
- `packages/board/src/board/section-tabs.tsx` / `BoardApp.tsx`

### Tests

- first agent acquires; second gets conflict;
- renew extends; release frees;
- expired lease can be acquired;
- mutating tool respects lease; read-only tools work;
- UI shows owner and lease expiry;
- All-scope mutation requires explicit tab leases or approval.

### Acceptance

- Two agents cannot silently edit the same tab.
- Stale leases expire and are visible; no permanent lockout.
- Lease conflicts are deterministic and include owner/TTL.

---

## 5. Per-tab memory / context manifest

### Problem

`board_tab_context` returns objects/connectors/codeRefs but not what the team
has already decided, checked, or left unresolved. The agent re-asks questions
and mixes context from other tabs.

### Data model

Extend tab metadata in `doc.tabs` (already supports optional fields):

```ts
type TabMemory = {
  summary: string;
  openQuestions: string[];
  decisions: string[];       // decision IDs from decision memory
  changedFiles: string[];
  linkedTests: string[];
  linkedRules: string[];
  analysisRunIds: string[];
  verified: string[];
  unknowns: string[];
  updatedAt: number;
  sourceRev: number;
};
```

Add optional `memory?: TabMemory` to `zBoardTab` and skill `IBoardTab`.
Storage:
- small summary/decisions in `doc.tabs[].memory` so version/duplicate includes it;
- full context snapshots cache in bridge SQLite `tab_context_cache(doc_id, tab_id, rev, hash, payload_json, updated_at)`.

Context builder:

```text
board_tab_context { docId, tabId?, detail: "summary"|"normal"|"full" }
```

Levels:

- `summary` (default): tab stats, summary, open questions, verified/unknown,
  top decisions, linked tests/rules;
- `normal`: object list/compact text + connectors + codeRefs + tests;
- `full`: provenance, evidence, findings, expansion tree, coverage.

`All` returns summaries of all tabs + cross-tab edges, never concatenates full
text of all tabs.

MCP write:
```text
board_tab_memory_update {
  docId, tabId, summary?, openQuestions?, verified?, unknowns?,
  expectedRev?
}
```
Requires tab lease or approval; updates `sourceRev` and `updatedAt`.

Context budget:
- hard token/char budget per tab (`ST3_TAB_CONTEXT_BUDGET`, default 16KB);
- drop oldest low-priority details first;
- return `truncated: true` and omitted counts, never silently truncate.

### Files

- `packages/protocol/src/index.ts`
- `packages/board/src/board/model.ts`
- `tools/st3-skill/src/protocol/types.ts`
- `tools/st3-skill/src/board/tabs.ts` / `tab-context.ts`
- `tools/st3-skill/src/db.ts`
- `tools/st3-skill/src/actions.ts`
- `tools/st3-skill/src/mcp/tools.ts`
- `packages/board/src/board/rules-ui.tsx` or tab detail panel

### Tests

- summary context fits budget and omits unrelated tab content;
- `All` returns summaries and cross-tab edges, not full objects;
- memory survives version/duplicate snapshots;
- stale sourceRev/board rev invalidates cache;
- update requires lease/approval and increments board rev;
- truncated context reports counts.

### Acceptance

- Working in one tab cannot accidentally pull full context from unrelated tabs.
- Decision/questions/verified/unknown are visible to the next agent.
- All gives a compact global view and allows drill-down by tab.

---

## 11. Decision memory per project

### Problem

Important decisions live only in chat history and are re-litigated. Examples:
"tabs are logical and do not move the board", "auto-refs are off by default".

### Design

Store durable decisions in repository:

```text
docs/decisions/
  DEC-0001-logical-tabs.md
  DEC-0002-auto-refs-off.md
  index.json
```

Schema:

```json
{
  "id": "DEC-0001",
  "title": "Tabs are logical, not physical sections",
  "status": "accepted",
  "scope": ["packages/board", "tools/st3-skill"],
  "date": "2026-12-14",
  "decidedBy": "human",
  "reason": "...",
  "alternatives": ["move objects into sections", "separate docs"],
  "consequences": ["All preserves original layout"],
  "evidence": ["packages/board/src/board/section-tabs.tsx", "docs/tabs-context-autosplit-plan.md"]
}
```

MCP tools:

```text
decision_list { query?, scope?, status? }
decision_get { id }
decision_record { title, reason, alternatives, scope, consequences, evidence, status }
```

Rules:

- recording a decision requires human or explicit approved action;
- superseded decisions remain with `supersededBy`;
- decisions can be attached to tabs via `TabMemory.decisions`;
- context builder includes relevant decisions for active tab scope;
- never store secrets/personal data.

### Files

- `docs/decisions/` (new)
- `tools/st3-skill/src/decisions.ts` (new)
- `tools/st3-skill/src/cli.ts` (`st3 decisions list/show/add`)
- `tools/st3-skill/src/mcp/tools.ts`
- `tools/st3-skill/src/board/tabs.ts` context integration

### Tests

- add/list/search decision;
- superseded decision excluded from default active context;
- tab context includes decisions matching scope;
- duplicate ID rejected; malformed evidence rejected;
- no secrets printed/logged.

### Acceptance

- Agent/team can query why a design exists without chat history.
- Decisions are versioned in git and referenced by tabs/context.

---

## 10. Auto-updated plans from repository state

### Problem

Checklists can show `[x]` for work that is not verified. Old plan files also
became stale during this project.

### Design

Introduce plan manifest, separate from human Markdown:

```json
{
  "id": "pilot",
  "version": 3,
  "items": [
    {
      "id": "tabs-source-of-truth",
      "title": "Tabs stored in snapshot",
      "status": "verified",
      "evidence": {
        "tests": ["tools/st3-skill/tests/regressions-p0.test.ts"],
        "commits": ["2717997"],
        "files": ["packages/protocol/src/index.ts"]
      },
      "updatedAt": "2026-12-14"
    }
  ]
}
```

Statuses: `todo | in-progress | implemented | verified | blocked | partial`.

Rules:

- `verified` requires at least one existing evidence test/command;
- CI runs `st3 plan check` and fails on missing evidence for `verified`;
- Markdown checklist is generated from manifest (`st3 plan render`);
- `st3 plan stale` flags items whose evidence files changed after `updatedAt` or
  whose tests fail;
- `st3 plan sync-board` can write a compact summary section to a board tab
  using existing plan tools (read-only/report only by default);
- `docs/agent-reliability-plan.md`, `pilot-checklist.md`, etc. link to plan
  manifests instead of hand-maintained checkboxes where practical.

### Files

- `plans/` or `docs/plans/*.json` (new manifests)
- `tools/st3-skill/src/plans/registry.ts` (new)
- `tools/st3-skill/src/cli.ts`
- CI script / package script
- `docs/pilot-checklist.md`

### Tests

- verified without evidence fails;
- missing test file fails;
- generated Markdown matches manifest deterministically;
- stale detection triggers on changed evidence/hash;
- blocked/partial items are not rendered as checked.

### Acceptance

- No manual `[x]` without a verifiable test/commit/file.
- "What remains" report is generated, not remembered.
- Plan docs don't drift silently.

---

## 12. Final self-check before agent answers

### Problem

Agent often reports "done" while some checks were not run, assumptions are
hidden, or a partial fix looks closed.

### Design

Two layers:

1. **Skill instruction in `SKILL.md` / READMEs** with mandatory verification
   block before final answer.
2. **Structured result contract** for tools/evals:
   ```json
   {
     "summary": "...",
     "changedFiles": [],
     "checks": [{"command": "...", "result": "pass|fail|not-run"}],
     "notVerified": [],
     "assumptions": [],
     "risks": []
   }
   ```
   Add CLI `st3 selfcheck --files ... --checks ... --json` that validates:
   - no "passed" check without command/evidence;
   - no claim "done" for item with status `partial/mitigated`;
   - changed files exist;
   - risk list present if `notVerified` non-empty.
3. **Prompt rule** for T3/agents: final answer must explicitly list checks run
   after last edit, their results, unverified items and residual risks.
4. For findings/registry: status `verified` requires test evidence; agent
   cannot upgrade status in the same turn without running verification.

### Files

- `tools/st3-skill/SKILL.md` / READMEs
- `tools/st3-skill/src/selfcheck.ts` (new)
- `tools/st3-skill/src/cli.ts` (`st3 selfcheck`)
- `tools/st3-skill/tests/selfcheck.test.ts`
- agent prompt templates in README

### Tests

- rejects `checks.passed` without command/result evidence;
- rejects `done` when status is `partial` or `mitigated`;
- rejects missing changed files;
- accepts complete verification block with residual risks;
- CLI exits nonzero on invalid self-check.

### Acceptance

- Every agent final answer can be mechanically checked for verification
  completeness.
- Partial fixes are reported as partial.
- The user can see what was run, what was not run, and what remains risky.

---

## Cross-cutting data and safety

- Never put secrets/tokens/credentials into memory, decision, plan or context
  files.
- Context/decision files are repository-visible; treat them as public to the
  project.
- Lease/approval/action tables stay in bridge SQLite and are pruned by retention
  policy (actions 50/doc; approvals 30 days; leases TTL 10 min).
- All new state transitions must be compatible with existing boards, versions,
  bridge SQLite and tab metadata.
- Existing `doc.tabs` optional fields remain backward compatible.

## Definition of done for the follow-up plan

- Active tab has a versioned contract, ack and reconnect-safe UI behavior.
- High/critical actions require explicit, one-use, expiring approval.
- Concurrent agents cannot silently mutate a leased tab.
- Every tab has bounded summary/context with decisions, open questions and
  verified/unknown state; All returns summaries.
- Project decisions are recorded in repo files and searchable by agents.
- Plan checkboxes are generated/verified from evidence; CI rejects false `[x]`.
- Final self-check catches incomplete verification reports.
- Existing boards and user data remain intact; all tests/typecheck/build pass.


## Execution status

- [x] Active-tab versioning: version/eventId in SQLite, GET/POST responses, SSE ids, optimistic version conflict.
- [x] Approval gates: risk classes, approvals table, one-use/TTL/args-hash checks, HTTP/MCP endpoints, Activity UI Approve/Deny.
- [x] Tab leases: acquire/renew/release/list, foreign-lease mutation conflicts, tests.
- [x] Tab memory/context: `memory` in snapshot tabs, update tool, selected memory in context, All summaries only, context budget truncation.
- [x] Decision memory: `docs/decisions`, CLI/MCP list/get/record, secret rejection and evidence validation.
- [x] Plan manifests: `plans/agent-reliability.json`, check/render/stale CLI, evidence validation, tests.
- [x] Self-check: validator + CLI + SKILL.md final verification block, tests.

Residual: active-tab UI acknowledgement/reconnect replay is versioned and event-id based but does not yet have a dedicated ack timeout; lease owner badge is API-level; plan sync-to-board is CLI report-only; decision context is linked by tab memory IDs rather than auto-expanded.
