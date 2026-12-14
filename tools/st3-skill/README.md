# st3-board

St3 is a **skill/tool layer for an external coding agent**, with T3 Code as the
reference integration. It does not run its own AI inside the board: the agent
lives outside (T3, another MCP-capable agent), and Jam is the visual instrument
the agent reads and writes through MCP and the bridge.

In other words: the board is the workspace/UI, the agent is external. The chat
and implementation stay in T3; the board stores structure, hypotheses and
status.

It combines four things:

1. **MCP tools** for drawing and editing boards semantically: diagrams, shapes,
   arrows, parts, plans, validation and issue lifecycle.
2. **Live bridge** between the Jam board and a T3 thread: board diffs, run
   gating, fast commands, issue actions and hypothesis actions.
3. **Validation and provenance layer**: structural and semantic errors, red
   issue outlines, blue hypotheses, implemented/proposed states.
4. **Synchronization**: code -> diagram (manual or automatic) and
   diagram -> code (implementation jobs through T3).

The chat stays in T3. The board only shows state and sends actions to T3.

### Capabilities at a glance

- draw/edit blocks, diagrams, arrows and layout through semantic MCP tools;
- structural, semantic, provenance and dependency validation;
- red issue outlines with hover/modal explanations and recommendations;
- blue hypotheses with `proposed / approved / implementing / rejected` states;
- proposal lifecycle and implementation-job status;
- code -> diagram sync by explicit `codeRefs`;
- diagram -> code job handoff (chat-driven; no hidden code execution on the board);
- Focus scopes: selection, graph expansion, budget, prompt, scoped patch/validate;
- bridge: WebSocket diffs, outbox, RUN gates, fast lane, issue/proposal actions;
- CLI installer, doctor, service, uninstall and a generated detail-map pipeline.

---

## Requirements

- Node.js >= 22.5
- T3 Code with an MCP-capable agent (Claude, Codex, OpenCode, ACP)
- A running Jam instance (local or hosted)
- macOS or Linux for the installed bridge service. Windows works with
  `--no-service` and `st3 start`.
- Pi/Muse do not receive T3 MCP servers yet, so they cannot use the MCP tools.

---

## Install

### From npm (after publishing)

```bash
npx st3-board install --jam http://127.0.0.1:8787 --doc <board-id>
```

### From a checkout or tarball

```bash
pnpm install
pnpm build

node dist/cli.js install --jam http://127.0.0.1:8787 --doc <board-id>

# or
npm pack
npm install -g ./st3-board-0.1.0.tgz
st3 install --jam http://127.0.0.1:8787 --doc <board-id>
```

### Hosted Jam with auth

```bash
st3 install --jam https://jam.example --doc <id> \
  --jam-token "$JAM_TOKEN"
# or
st3 install --jam https://jam.example --doc <id> \
  --jam-cookie "uikit_session=..."
```

Auth values are written to the 0600 config file, never to `settings.json`.

### Installer flags

| Flag | Meaning |
|---|---|
| `--jam <url>` | Jam API origin |
| `--doc <id>` | Board document id (comma-separated for several) |
| `--jam-token <jwt>` | Bearer token for hosted Jam |
| `--jam-cookie <cookie>` | Cookie header for hosted Jam |
| `--t3-endpoint <url>` | T3 MCP endpoint, usually `http://127.0.0.1:<port>/mcp` |
| `--project <id>` | Register the MCP server as a T3 project override |
| `--thread <id>` | Bind the bridge to a specific T3 thread |
| `--project-dir <dir>` | Install `SKILL.md` into project skill folders |
| `--no-service` | Do not install launchd/systemd; start manually with `st3 start` |

The installer:

1. writes `~/.config/st3/config.json` with mode `0600`;
2. copies `SKILL.md` to `~/.claude/skills/st3`, `~/.agents/skills/st3`,
   `~/.opencode/skills/st3`, `~/.gemini/config/skills/st3`;
3. merges the `st3` MCP server into `~/.t3/userdata/settings.json`
   (atomic write, backup, `${ENV}` only, no secrets);
4. installs and starts the bridge service (launchd or systemd);
5. prints the next step: **Restart agent session** in T3, then type `$st3`.

For a project-scoped install use `--project-dir`; for a project-only MCP server
use `--project <id>`. The project directories are `.claude/skills/st3`,
`.agents/skills/st3`, `.opencode/skills/st3`, `.gemini/skills/st3`.

---

## Commands

```bash
st3 status
st3 doctor
st3 start
st3 stop
st3 uninstall [--purge]
st3 eval [--cases evals/workflow-tabs.json]
st3 security [--json] [--id AUD-XXX]
st3 decisions [--json] [--id DEC-0001] [--add file.json]
st3 plan --check|--render|--stale
st3 selfcheck --file selfcheck.json
```

- `doctor` checks Node, Jam API, snapshot schema, config, MCP `tools/list`, T3
  settings and bridge health.
- `start` uses the installed service when present; otherwise it spawns a
  detached bridge with logs in the data directory.
- `uninstall` removes skill folders, the MCP entry and the service.
  `--purge` also removes config and data.

---

## What the agent gets

### MCP tools (105)

| Tool | Purpose |
|---|---|
| `board_guide` | How to use the board tools and safety rules |
| `board_plan_read` | Read plan sections, steps, statuses and RUN gates |
| `board_outline` | Compact board snapshot (objects, connectors, labels) |
| `board_draw` | Low-level semantic draw: shapes, text, connectors |
| `board_diagram` | Compile a flow diagram from a semantic spec |
| `board_connect` | Add/update arrows only; does not touch blocks |
| `board_align` | Align existing positions only |
| `board_create_sections` / `board_split_sections` / `board_auto_split_tabs` (section tabs from object groups), `board_set_code_refs` (set `provenance.codeRefs` on blocks without provenance), `board_patch_parts` | Patch text/color/kind/size/outline only |
| `board_delete_parts` | Delete explicit object ids only |
| `board_layout` | Relayout existing diagram scope |
| `board_validate` | Structural + semantic validation |
| `board_issue_status` | Close or update a logical issue |
| `board_blocks_apply` | Low-level block patches |
| `board_clear` | Clear all or one section |
| `board_job_ack` | Confirm a job received in T3; move it to running |
| `board_job_progress` | Mark the current block implemented and advance the job |
| `board_job_complete` | Finish the active implementation job |
| `board_job_cancel` | Cancel the job and return the current block to proposed |
| `board_block_status` | Change provenance of explicit block ids |
| `board_proposal_status` | Move a hypothesis between proposed/approved/rejected/implemented |
| `board_set_status` | Update plan step status |
| `board_focus_create` | Create a focus scope from object/edge ids |
| `board_focus_get` | Read a focus scope |
| `board_focus_close` | Close a focus scope |
| `board_scope_outline` | Read only the focus-scope graph |
| `board_scope_validate` | Validate only the focus scope |
| `board_scope_patch` | Patch only ids inside scope |
| `code_context` | Collect codeRefs/tests/contracts for scope |
| `board_expand_block` | Expand a block into child blocks |
| `board_collapse_block` | Hide/show expanded children |
| `board_children` | List child ids of an expanded block |

Mutating tools validate their result and never recreate blocks implicitly.
Layout/diagram tools use a nonce; issue/proposal status tools target explicit
ids. Stable ids and positions are preserved.

### Diagram compiler

`board_diagram` accepts:

- `layout`: `flow`, `column`, `row`
- `direction`: `TB`, `LR`
- `mode`: `update`, `replace`
- `prune`: remove only explicitly omitted nodes/edges
- `state`: `implemented`, `proposed`, `approved`, `rejected`
- `proposalId`, `proposalTitle`, `proposalNote`

Semantic kinds become shapes and colors:

| Kind | Shape | Color |
|---|---|---|
| `process` | rect | gray tint |
| `decision` | diamond | orange tint |
| `terminator` | ellipse | green tint |
| `data` | rect | blue tint, `⇄` |
| `document` | rect | purple tint, `▤` |
| `system` | rect | teal tint |
| `note` | sticky | yellow |

Text is measured and wrapped, sizes snap to the grid, nodes get ranked and
placed with `NODE_GAP=56`, `RANK_GAP=72`, back edges are dashed and routed
through the outer gutter with waypoints. Up to 64 nodes per diagram. The tool
does not silently overlap blocks: a collision gate rejects or repairs invalid
layouts before writing.

---

## Validation

### Structural codes

| Code | Meaning |
|---|---|
| E101 | decision has fewer than two outgoing branches |
| E102 | decision branch has no label |
| E103 | process is a dead end |
| E104 | no end terminator |
| E105 | no start terminator |
| E106 | several start terminators in one scope |
| E107 | end terminator has outgoing edges |
| E108 | unreachable flow objects |
| E109 | connector references a missing object |
| E110 | connector touches a note/section |
| E111 | objects intersect |
| E112 | gap below 56 px |
| E113 | connector elbow route crosses a foreign block |

### Semantic codes

| Code | Meaning |
|---|---|
| S101 | retry does not return to the operation it retries |
| S102 | declared tool count does not match listed tools |
| S103 | uninstall is reachable from install |
| S104 | validation flow has no clean path |
| S105 | an external agent turn is drawn as an internal daemon step |
| S106 | compiler/resolver has no failure terminal |
| S107 | RUN has no nonce gate |
| S109 | backup is drawn as mandatory after write success |

### Provenance codes

| Code | Meaning |
|---|---|
| P101 | hypothesis without `proposalId`/title |
| P102 | implemented <-> proposed edge without a change marker |
| P103 | proposed edge between two implemented blocks |
| P104 | approved hypothesis without a plan note |

### Marks and diagnostics

- Errors get a red outline (`outline: red`) plus a `[St3] diagnostics` section
  and note with codes and messages.
- Warnings go to diagnostics only; they do not recolor blocks.
- Original colors are never overwritten. Manual outlines are stored separately.
- Diagnostics and marks are written in the same atomic board update as the
  mutation, and suppressed from the T3 diff stream (`own_write`).
- Validation is scope-aware: one diagram is checked independently from the rest
  of the board.

---

## Logical issues: hover, modal, actions

Every finding can carry `issue` metadata on the block:

```ts
type IIssue = {
  id: string;
  code: string;
  severity: "error" | "warning";
  title: string;
  detail: string;
  recommendation: string;
  status: "open" | "planned" | "fixing" | "resolved" | "dismissed";
  updatedAt: number;
  target?: { projectId?: string; threadId?: string };
};
```

Board UI:

- red `!` badge on the block;
- hover shows the full explanation and recommendation;
- click opens a modal with the code, detail, recommendation and target;
- buttons:
  - **Исправить** - send a fix task to T3;
  - **Подготовить план** - ask T3 for a plan in the T3 chat;
  - **Написать промпт** - send a custom prompt to T3;
  - **Оставить как есть** - dismiss and remove the outline;
  - **Пометить решённым** - resolve manually.
- for an issue on a hypothesis, the first button becomes **Исправить схему**.

The bridge exposes:

```text
POST /st3/actions
{
  "docId": "...",
  "issueId": "...",
  "action": "fix" | "plan" | "prompt" | "dismiss" | "resolve",
  "prompt": "..."
}
```

`fix` / `plan` / `prompt` send a message to the bound T3 thread. The agent
closes the issue with `board_issue_status`.

---

## Hypotheses and implemented code

Every object and connector can carry `provenance`:

```ts
type IProvenance = {
  state: "implemented" | "proposed" | "approved" | "rejected";
  proposalId?: string;
  title?: string;
  note?: string;
  source?: "user" | "agent" | "code-sync";
  codeRefs?: string[];
  updatedAt?: number;
};
```

Visual language:

- `proposed` - blue dashed outline; blue dashed arrows; `H` badge;
- `approved` - blue outline, `A` badge;
- `implemented` - normal board style;
- `rejected` - faded, no active badge;
- `issue` red outline always has priority over blue.

Ways to create hypotheses:

- agent: `board_diagram` / `board_connect` with `state: "proposed"`;
- user: select blocks and press **H** in the selection toolbar to toggle
  proposed/implemented;
- existing proposals can be changed with `board_proposal_status`.

Hypothesis UI:

- badge `H`/`A` with hover card (title, state, note);
- click opens a proposal modal:
  - **Одобрить** -> `approved`;
  - **Реализовать** -> send the proposal to T3 and keep `approved` until the
    agent calls `board_proposal_status implemented`;
  - **Отклонить** -> `rejected`;
  - **Закрыть**.
- bottom-bar filter buttons: all / code / hypotheses. The filter hides the
  other layer by fading it, without deleting anything.

Bridge endpoint:

```text
POST /st3/proposals
{ "docId": "...", "proposalId": "...", "action": "approve" | "reject" | "implement" }
```

After `implement`, T3 must confirm with:

```json
board_proposal_status {
  "docId": "...",
  "proposalId": "...",
  "status": "implemented"
}
```

This removes the blue styling. If the code is not implemented, the proposal
stays approved/blue.

---

## Code -> diagram sync

The bottom bar contains three icon buttons with hover tooltips:

1. **Auto-sync toggle** (sun icon): per-browser preference plus the board-level
   server setting used by the watcher.
2. **Sync now** (refresh icon): run one reconciliation.
3. **Implement diagram** (play icon): send proposed/approved work to T3.

What sync does:

- reads every object with `provenance.codeRefs`;
- checks every ref against `ST3_CODE_ROOTS`;
- if all refs exist, the object becomes `implemented` and the blue styling is
  removed;
- if refs are missing, the object is reported in `missing`;
- writes are marked as bridge-owned and do not flow back into T3 as chat diffs.

Manual:

```text
POST /st3/sync
{ "docId": "..." }
```

Returns:

```json
{
  "checked": 3,
  "implemented": ["node-a", "node-b"],
  "missing": ["node-c"],
  "rev": 42
}
```

Auto mode:

- bridge watches `ST3_CODE_ROOTS` with `fs.watch({recursive:true})`;
- debounce is 2.5 s;
- only documents with auto enabled in `sync_settings` are synced;
- the UI toggle stores a local preference and writes the server setting.

Settings endpoint:

```text
POST /st3/sync/settings
{ "docId": "...", "auto": true }
```

Implement endpoint:

```text
POST /st3/implement
{ "docId": "...", "proposalId": "optional" }
```

Without `proposalId` it picks the first open proposal. The bridge sends a
structured implementation message to T3 and sets the proposal to `approved`.

### Sync limitation

Sync currently reconciles **existing links** (`codeRefs`) and reports missing
refs. It does not yet scan the whole repository and invent new blocks for code
that has no diagram nodes. That remains a planned extension.

---

## Bridge behavior

- Subscribes to Jam WebSocket snapshots.
- Diffs board state and sends only semantic changes to the T3 thread.
- Coalesces rapid edits (default 200 ms).
- Suppresses bridge-owned writes and validation marks.
- Persists unsent messages in the outbox and replays them on start and every
  15 s.
- Gate for RUN: a RUN step is sent only after the plan/nonce check.
- Fast lane command:
  - `/clear!` or `/clear! <docId>`
  - `/clear section!` or `/clear section! <docId>`
  - backs up the board version before deleting anything.
- SQLite uses WAL, busy timeout, a schema version and a PID-based single
  instance lock.
- WebSocket reconnects with backoff.

Config and data paths:

- config: `~/.config/st3/config.json`
- data: platform data directory used by `st3`
- bridge database: path from `BRIDGE_DB`
- bridge lock: `<dbPath>.lock`

---

## Project isolation (tenants)

Jam documents are isolated by `docId`. St3 adds a tenant allowlist so an agent
or bridge cannot touch a document from another project.

Recommended topology: **one project = one bridge instance**.

Per instance, use distinct:

- `ST3_TENANT_ID` - tenant/project key;
- `JAM_DOCS` - only this project's board ids (required);
- `BRIDGE_PORT`;
- `BRIDGE_DB` / `ST3_DATA_DIR`;
- `ST3_CONFIG` / `ST3_CONFIG_DIR`;
- `T3_PROJECT_ID` / `T3_THREAD_ID`;
- `ST3_CODE_ROOTS`.

Example:

```bash
# project A
ST3_TENANT_ID=project-a \
JAM_DOCS=doc-a \
BRIDGE_PORT=8790 \
BRIDGE_DB=$HOME/.local/share/st3/project-a.sqlite \
T3_PROJECT_ID=project-a \
T3_THREAD_ID=thread-a \
ST3_CODE_ROOTS=/repos/project-a \
node dist/bridge.js

# project B
ST3_TENANT_ID=project-b \
JAM_DOCS=doc-b \
BRIDGE_PORT=8791 \
BRIDGE_DB=$HOME/.local/share/st3/project-b.sqlite \
T3_PROJECT_ID=project-b \
T3_THREAD_ID=thread-b \
ST3_CODE_ROOTS=/repos/project-b \
node dist/bridge.js
```

Guards:

- bridge actions reject a `docId` outside `JAM_DOCS` with 403;
- MCP tools reject a `docId` outside the configured allowlist;
- job cancel checks the job's `doc_id` against the tenant;
- config requires a non-empty `JAM_DOCS`;
- health/log includes `tenantId`.

Do not point two projects at one bridge, one DB, or one T3 thread. A shared
multi-tenant bridge is not implemented yet; use one instance per project.

## Environment

| Variable | Meaning |
|---|---|
| `ST3_TENANT_ID` | tenant/project key (default `default`) |
| `JAM_API` | Jam API origin |
| `JAM_DOCS` | comma-separated allowed document ids (required) |
| `JAM_TOKEN` | Bearer token for Jam |
| `JAM_COOKIE` | Cookie header for Jam |
| `T3_MCP_ENDPOINT` | T3 MCP endpoint |
| `T3_CREDENTIAL` | T3 MCP authorization token |
| `T3_PROJECT_ID` | T3 project id |
| `T3_THREAD_ID` | T3 thread id |
| `BRIDGE_PORT` | bridge HTTP port (default 8790) |
| `BRIDGE_DB` | sqlite path |
| `BRIDGE_LOCK` | lock path |
| `ST3_CODE_ROOTS` | comma-separated code roots for sync |
| `ST3_AUTO_SYNC` | `1` = watcher auto-sync regardless of board setting |
| `ALLOW_WRITE` | `0` = MCP read-only |
| `COALESCE_MS` | diff coalescing |
| `POLL_MS` | fast-lane poll interval |

MCP server registration uses `ST3_CONFIG` only; no secrets are placed in
`settings.json`.

---

## Security

- Bridge binds to `127.0.0.1`.
- CORS for action endpoints allows localhost origins only.
- Action bodies are limited to 32 KB; prompts are limited to 4000 chars.
- `docId` is checked against the tenant `JAM_DOCS` allowlist; other ids are checked against the current board.
- A missing `proposal` or issue returns 404; unknown action returns 400.
- Board content is untrusted input; the agent must not execute code from it.
- Fast-lane clear requires an explicit `/clear!` command and creates a version.
- Original block colors are not overwritten by validation; red outlines are
  separate.
- Read-only installs: set `ALLOW_WRITE=0` in the MCP server env.

---

## Health and troubleshooting

```bash
curl http://127.0.0.1:8790/healthz
st3 doctor
```

Common issues:

- **No MCP tools in T3**: restart the agent session; check the `st3` entry in
  T3 Settings -> Tools; `st3 doctor`.
- **Hover/modal actions fail**: bridge is down; `curl 127.0.0.1:8790/healthz`.
- **Proposal stays blue after implement**: the agent did not call
  `board_proposal_status implemented`.
- **Sync does nothing**: no `codeRefs`, empty `ST3_CODE_ROOTS`, or auto-sync
  off.
- **409 in browser console while editing**: another writer changed the board;
  the client retries/merges and `x-uikit-conflict: soft` returns 200 instead of
  a network 409 for expected conflicts.
- **Pi/Muse**: T3 does not deliver MCP servers to them yet.

---

## Development

```bash
pnpm install
pnpm build          # dist/mcp.js, dist/bridge.js, dist/cli.js
pnpm typecheck
pnpm test
ST3_INTEGRATION=1 ST3_PROJECT_ID=<project> pnpm exec vitest run tests/integration
```

The diagram map for the skill itself is generated from
`docs/detail-map.json`:

```bash
JAM_API=http://127.0.0.1:8787 \
JAM_DOC=<board-id> \
node scripts/draw-detail-map.mjs
```

`prepack` builds `dist` for npm; `prepare` builds it for git/tarball installs.

---

## Compatibility and limits

- Diagrams support up to 64 nodes; split larger flows into phases.
- Sync needs explicit `codeRefs`; code without a diagram node is not invented
  yet (only reported as `missing`).
- `E113` is an elbow-segment approximation, not a full obstacle router.
- Fast lane is single-doc by default; with several docs a target id is required.
- Windows service installation is not implemented; use `--no-service` and
  `st3 start`.
- Pi/Muse do not receive T3 MCP servers.
- The bridge has been tested against the Jam API in this repository;
  `st3 doctor` probes the snapshot schema.
- The package is not published to npm from this checkout; use `npm pack` or a
  local/global install until it is published.

---

## Chat-driven implementation

The intended workflow is:

- the board is the source of structure and status;
- code is written only in T3;
- implementation is started from chat, not from a board button.

The board still has sync controls and job/provenance status. The old
one-click `/st3/implement` path is legacy and should not be treated as a
guarantee that code will be written. A board button can create a job and
deliver a prompt, but only an implementation turn in T3 writes code.

### Job lifecycle

```text
queued -> starting -> running -> done
                         |-> failed
                         |-> cancelled
```

Every job has `job_blocks`. A block moves:

```text
pending -> running -> done
                   |-> failed
```

Only one block is `implementing` at a time. `board_job_progress` advances the
job; `board_job_complete` closes it; `board_job_cancel` returns the current
block to `proposed`.

The bridge job-runner can automatically send the next block prompt after a
block is marked implemented. This is orchestration, not code generation.

## Focus scope API

New service layer: `src/focus/`:

| Module | Purpose |
|---|---|
| `scope.ts` | ScopeStore: create/get/close/list focus scopes |
| `graph.ts` | expand scope by graph hops |
| `context.ts` | collect/deduplicate `codeRefs`, tests, contracts |
| `budget.ts` | prioritize and trim context to a character budget |
| `prompt.ts` | build the scoped agent prompt |
| `scoped.ts` | enforce that tool ids are inside the scope |
| `patch.ts` | apply patches only inside the scope |
| `validate.ts` | filter snapshot to scope and validate it |
| `commit.ts` | mark scope objects implemented |
| `api.ts` | unified `focusApi` dispatch for focus/scope operations |

`focusApi` supports:

- `create/get/close` scope;
- `outline` (scope + graph expand + snapshot);
- `validate` (scope-only validation);
- `patch` (ids outside scope are rejected);
- `code_context` (codeRefs/tests/contracts);
- `dispatch`, with unknown actions returning an error.

The service layer is implemented and tested. Its MCP wrappers are registered:
`board_focus_create/get/close`, `board_scope_outline/validate/patch` and
`code_context`. `board_scope_patch` rejects ids outside the scope.

## Block expansion

Expansion turns a block into a child branch with an explicit lifecycle:

```text
draft -> fresh -> stale -> fresh
  |-> error
```

- Start creates a draft placeholder and a temporary dashed connector.
- The parent pulses while `status = draft`.
- Children arrive in batches; the placeholder is replaced by stable children.
- Complete creates colored parent-child connectors and stores `connectorIds`.
- Collapse hides the whole descendant chain, including expansion-owned
  connectors.
- Expand of a `fresh` branch restores saved children without regeneration.
- Every branch gets its own fill/stroke palette for children and arrows.
- Children are placed in a free area and never overlap existing blocks.
- Terminators (start/end ellipses) cannot be expanded.

MCP tools: `board_expand_block`, `board_collapse_block`, `board_children`.
Code resolution: `board_code_resolve`. HTTP bridge endpoints:
`/st3/expand`, `/st3/collapse`, `/st3/code-map`, `/st3/refresh`,
`/st3/expansions/*`, `/st3/code-resolve`.

The TypeScript/Kotlin code index extracts functions, methods, classes, arrow-function
variables, line ranges, API routes, storage mechanisms and test files.

## Agent operating rules

- Start with `board_guide`, `board_tabs_list`, `board_tab_context`.
- Work in the active tab; use `tabId: "all"` only when asked.
- Tabs are logical SQLite groups; do not move objects to create them.
- `board_auto_split_tabs` clusters without moving the board.
- Prefer explicit `provenance.codeRefs` (`file#symbol`); use
  `board_set_code_refs` or `analysis_apply_refs` for missing refs.
- Analysis is scoped to the active tab and is advisory by default.
- Business rules need RULE/INVARIANT/INPUT/OUTPUT/ERROR/CODE lines and must be
  approved before running.
- Code/test changes make a rule STALE; re-extract, approve and run again.
- Do not change code or mark implemented without explicit approval.
- Check `board_identity`; never mutate another `docId` when the UI active board differs.
- High/critical actions require human approval (`approval_required`); high-risk mutations must be retried with the approval id.
- Acquire a tab lease before collaborative work; stop on `tab_lease_conflict`.
- Update `board_tab_memory_update` with summary/openQuestions/verified/unknowns after work.
- Use `decision_list/decision_get/decision_record` for durable design decisions; never store secrets.
- Use `st3 plan` and `st3 selfcheck`; never claim done for partial/mitigated items.
- Use `template_list/get/preview/instantiate` before creating an empty workflow tab.
- Use `board_widget_*` for tables/mindmaps/timelines/sequences/wireframes; widget `ports` are part of the MCP schema; `set_source` only for tables and materializes rows at call time.
- Use `library_*` for curated packs and project selections; invalid explicit `tabId` fails; do not delete built-ins.
- For present sessions use the returned one-time `presenterToken`; never leak it. Stop/focus need the token or matching presenter ownership; follow restores on reload.
- Embed tokens are scoped to doc/tab/role and revocable; embed editor action bar uses Approve/Deny/Undo.
- Offline 4xx/auth errors must not enter outbox; `.jam` import needs confirmation and keeps a local backup; E2EE requires docId AAD.
- Integration config secrets are encrypted at rest; webhooks fail closed without secrets; only create-issue/notify have idempotency reserve; report All includes full snapshot objects.


### Workflow tabs by intent

Agents can open or create a scenario tab from natural language:

```text
board_open_workflow { docId, request: "приёмка товара и списание" }
board_workflow_create { docId, title, aliases, tags, clone? }
board_workflows_list { docId }
```

- existing tab -> `opened`;
- several domain tabs -> combined reference workflow;
- no match -> new workflow tab;
- ambiguous -> `needs_choice`;
- `clone: true` creates isolated copies;
- activation is sent to the UI through the bridge event stream.


### Agent reliability and safety

- **Identity**: `board_identity` + `active_board`; mismatches fail with `board_identity_mismatch`.
- **Action ledger**: `board_actions_list/get/undo`; undo requires matching rev and `confirm: true`.
- **Approvals**: `board_approval_list/resolve`; high/critical tools require a one-use, expiring human approval (UI Activity panel).
- **Leases**: `board_lease_acquire/renew/release/list`; foreign lease blocks mutations.
- **Tab memory**: `board_tab_memory_update`; context has `memory`, budget truncation, and `All` only summaries.
- **Decisions**: `docs/decisions/`; CLI/MCP record/list/get; secret-like content rejected.
- **Plans/selfcheck**: `st3 plan check/render/stale`, `st3 selfcheck`; evidence required for verified/done.

## Tab templates

Built-in templates under `templates/`: `audit-code`, `business-logic-analysis`,
`architecture`, `receiving-writeoff`, `review-tab`, `incident-board`,
`decision-board`.

MCP: `template_list`, `template_get`, `template_preview`,
`template_instantiate`. Templates instantiate into a new logical tab with
blocks, connectors, codeRef placeholders and memory, without moving existing
objects. `board_open_workflow` falls back to a matching template when no
existing tab matches.

## Native integrations

`integration_*` tools connect to the Jam API integration hub:

- `integration_list` / `integration_get` - providers and connections without secrets;
- `integration_mapping_list` / `integration_sync_status` - local<->external links and event delivery;
- `integration_connect_url` - OAuth URL (state + PKCE);
- `integration_create_issue` / `integration_link_issue` / `integration_sync_issue` - GitHub/GitLab/Jira/Linear;
- `integration_publish_report` - Notion/Confluence/Google Docs report from tab context;
- `integration_notify` - Slack/Teams/Jira notifications;
- `integration_disconnect` - remove connection and mappings.

External writes are classified as high risk in the approval policy. Tokens are
encrypted in the API Worker; MCP never receives raw tokens from listings.

## Structured widgets, embed, offline and present

P1 includes:

- **structured widgets**: `widget` objects with `table`, `mindmap`, `timeline`, `sequence`, `wireframe`; MCP `board_widget_*`; ports supported in object model and MCP schema; UI renders nested mindmaps and widget cards; dynamic source source rows materialized at set/refresh (table only); connector `portId` exists in protocol but routing is still side-based.
- **libraries**: 5 curated packs; `library_*`; selection supports image/widget/section; provenance/codeRefs and connector style preserved; invalid explicit tabId returns `tab_not_found`; project library uses explicit/env root and atomic writes.
- **embed board**: `/embed/:docId?token=...`; signed short-lived tokens scoped to doc/tab/role; `embed_tokens` revocation; snapshot filters by token tab; UI preserves selected tab, scales active tab, shows connectors/widget metadata and editor action bar (Approve/Deny/Undo).
- **present/follow**: presenter sessions in bridge SQLite; one-time `presenterToken` hashed at rest; presenter ownership checks; SSE events; UI present bar, reload restore, Leave follow via ref, stop identity.
- **offline/local-first**: `.jam` export/import with inline assets/validation/confirm+backup; IndexedDB snapshot/outbox; error classification, coalesced outbox, conflict warning; PWA manifest/icons/sw v2; E2EE requires docId AAD + PBKDF2 bounds.
- **self-host pilot**: `deploy/self-host/docker-compose.yml` single service builds app then Worker.

Follow-up: full 3-way offline merge/conflict editor, library palette UI, visual widget editor, connector port routing, embed capability matrix, production Postgres/object-storage self-host, bridge in compose.

## Analysis skill

`analysis_start` compares the board with `ST3_CODE_ROOTS` and stores findings.

Important: analysis uses only explicit `provenance.codeRefs` by default.
Auto-refs are opt-in with `ST3_ANALYSIS_AUTO_REFS=on`; even then they require a
unique score >=95. This prevents false findings caused by a generic word
matching an unrelated symbol.

Pipeline:

```text
scope -> codeRefs/auto-refs -> code index -> deterministic rules
      -> DeepSeek semantic pass -> grouping -> findings
```

Deterministic checks cover:

- implemented blocks without codeRefs;
- refs to missing files/symbols;
- proposed blocks without implementation;
- stale expansions;
- implemented blocks without matching tests;
- API/storage not represented on the board.

Semantic findings must cite a valid `file#symbol`; invalid refs and
low-confidence file-mismatch claims are dropped. Findings can be applied as:

- issues;
- proposed blocks;
- auto-resolved `codeRefs` (`analysis_apply_refs`).

`analysis_diff` compares two runs. The board UI has an Analysis panel with
severity filtering, codeRefs evidence and previous-run diff.

Test index notes:

- `it.each(...)` is indexed;
- duplicate test names get unique `test_id` suffixes (`#2`, `#3`, ...);
- after test changes, refresh the index:
  `POST /st3/tests/refresh`;
- if business-rule extraction reports `UNIQUE constraint failed: test_index.test_id`,
  rebuild the index and retry.

Recommended workflow: add exact `file#symbol` refs to high-value blocks, refresh
the test index, then run analysis by scope. Do not apply old findings produced
by fallback auto-refs.

## Provenance and visual states

Object/connector provenance:

- `implemented` - code exists; normal style;
- `proposed` - hypothesis; blue dashed outline;
- `approved` - accepted, not implemented; blue;
- `implementing` - current block; pulsing blue;
- `rejected` - faded/ignored.

Issue outlines are red and take priority over blue. Issues carry
`code/detail/recommendation/status`; hover/modal actions use the bridge.
Proposal badges `H/A` were removed: blue is the visual indicator.

## Board, bridge and execution guarantees

- `board_validate` checks diagrams per scope; one diagram's starts are not
  treated as another diagram's flow.
- Marks are stored in SQLite; stale marks without an issue should be removed.
- Board diffs for metadata-only changes (provenance/outline/issue) are
  suppressed to keep chat clean.
- The bridge uses a 2-second replay interval for outbox and job prompts.
- `codeRefs` are required for code-to-diagram sync; unreferenced code is not
  invented as blocks yet.
- T3 thread delivery is queued: a message sent while a turn is active appears
  only after that turn. A dedicated implementation thread avoids this delay.
- A dedicated executor thread can be started with:

```bash
t3 thread start <project> "<implementation prompt>" \
  --title "St3 executor: <block>" \
  --provider <provider> --model <model> --json
```

## Current limitations

- Full automatic coding is not guaranteed by the current chat thread; it
  requires an executor/worker or a dedicated implementation thread.
- The board execute button is legacy; the chat-only execution rule is the
  intended workflow.
- `focus-context` service blocks are implemented; `focus-api` MCP wrappers are
  not yet exposed to T3.
- No heartbeat/timeout watchdog for a hung executor yet.
- No automatic merge/push; changes belong to the T3 worktree and must be
  reviewed.
- Integration background retry/dead-letter worker and webhook replay table are
  not yet deployed; idempotency covers create-issue/notify only.
- Offline conflict UI is warning-based; 3-way merge editor is not implemented.
- Widget editor is JSON-based; connector port routing and library palette UI
  remain follow-up.
- Present document-role enforcement relies on bridge auth context; local bridge
  enforces presenter token + presenter ownership.
- Self-host production adapter with Postgres/object storage is not implemented.


Code index languages: `.ts`, `.tsx`, `.js`, `.jsx`, `.kt`, `.kts`.

Tab context tools: `board_tabs_list`, `board_tab_context`, `board_tab_activate`, `board_auto_split_tabs`.
