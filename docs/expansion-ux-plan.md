# Expansion UX implementation plan

Status: in progress  
Contract source: user description, 2026-12-13  
Repo: `jam-st3`  
Primary UI: `packages/board/src/board/expand-ui.tsx`  
Primary backend: `tools/st3-skill/src/expand/*`, `tools/st3-skill/src/actions.ts`, `tools/st3-skill/src/mcp/tools.ts`

Legend:

- `[x]` done and verified
- `[~]` partially done, does not yet meet the contract
- `[ ]` not implemented
- `[!]` blocked or needs a decision

This file is the source of truth for the expansion work. Every implemented item must be marked here in the same commit.

## 0.1 Plan review: logical errors found and corrections

- [x] Review completed; corrections are incorporated below.
- [ ] implementation of corrections is still pending.
- [x] Second review pass: removed enum, latency, connectors, anchor revalidation, data/custom, transform, idempotency rules.

| Logical error in v1 | Why it matters | Correction in this plan |
|---|---|---|
| Required `mode/status/anchor/collapsed` fields break old snapshots | Existing expansion records lack them; Zod rejects old boards | Fields are optional on read and normalized by migration; required only for new expansions |
| Child status duplicated in `expansionChild` and parent `childIds` | Two sources of truth can disagree | `childIds` is the only list; child `parentId` is derived; `expansionChild` stores only status metadata |
| Both UI start and agent `board_expansion_start` | Agent could create a second expansion for the same parent | `start` is idempotent by `parentId`; agent reuses returned `expansionId` and never calls start again |
| Collapse uses generic `hidden` | Conflicts with manual hide; connectors stay visible | Use `expansion.collapsed` + explicit child/connector visibility; never overwrite manual `hidden` |
| Parent-child arrows are not specified | User cannot see the produced branch as a real relation | Draft branch is an overlay; completion creates stable parent-child connectors and stores `connectorIds` |
| Anchor stored once and never revalidated | Board moves/collisions make the branch overlap blocks | Recompute/validate anchor on expand and refresh; move only the draft area, never existing blocks |
| “Only changed” diff leaves removed children undefined | Removed code children may remain forever or be deleted silently | Add `removed` status; hide/mark, never delete without confirmation |
| `complete` ignores `changed` children | Refresh can finish while changed nodes still pulse | Complete requires no `draft/changed/error` children |
| Data/custom modes have no input contract | Menu items cannot produce deterministic results | Data mode requires a schema/example; custom mode requires a parameter prompt and stores it in `expansion` |
| “Normal color = true schema” conflates expansion state with provenance | A stable expansion can still contain proposed/issue blocks | Truth is explicit `status: fresh`; normal color is not proof of implementation |
| “Start returns in <200 ms” is unguaranteed | Writes/WS latency vary | Return after the draft parent write; define a budget, do not hard-promise 200 ms |
| SSE and board WebSocket both update children | Ordering/double-render races | Board WS is authoritative for objects; SSE carries only progress counters; UI keys by expansion id + seq |
| Hard-coded 8 s pulse | Pulse stops before real draft completion | Pulse is derived from `status === draft`; timeout only for stale jobs |
| Menu click can target a terminator | Agent gets an impossible task | Guard remains; UI disables modes for `ellipse` where kind is known |


---

## 0. Required UX contract

When the user right-clicks a block and chooses an expansion mode:

1. The chosen menu item is understandable in Russian and has a hover description.
2. The parent block immediately enters a visible pending state and pulses.
3. A temporary branch is drawn from the parent into free canvas space, in a distinct draft color.
4. Draft child blocks are rendered progressively in that free area.
5. New and changed children pulse; unchanged children remain normal.
6. Parent-child arrows are drawn explicitly, including for the draft branch.
7. When generation finishes, all stable children return to the normal color.
8. If the user collapses the parent, the whole child subtree and its expansion-owned connectors are hidden by expansion state, not deleted and not confused with manual `hidden`.
9. Expanding a fresh parent restores saved children immediately, without regenerating them.
10. If code or board content changed, re-expansion computes a diff and only added/changed nodes pulse.
11. Stale state is visible; manual edits are never silently overwritten.
12. Expansion is complete only when no draft/changed/error nodes pulse.
13. Errors leave the affected block red/issue and stop the draft state.
14. Code is written only in T3; the board only displays state and sends actions.

---

## 1. Data model and protocol

### 1.1 Expansion statuses

- [x] `parentId` is already optional on board objects.
- [x] `expansion` is already optional on board objects.
- [~] Status fields are minimal; need explicit draft/stale/error states.
- [x] Add child-level statuses: `draft`, `stable`, `changed`, `removed`, `error`.

Files:

- `packages/protocol/src/index.ts` (both local Jam repos)
- `packages/board/src/board/model.ts`
- `tools/st3-skill/src/protocol/types.ts`

Protocol shape to add:

```ts
export const zExpansionStatus = z.enum([
  "draft",
  "fresh",
  "stale",
  "error",
]);

export const zExpansionChildStatus = z.enum([
  "draft",
  "stable",
  "changed",
  "removed",
  "error",
]);

export const zExpansionRef = z.object({
  id: z.string().min(1),
  parentId: z.string().min(1),
  level: z.number().int().min(1).max(3),
  mode: z.enum(["logical", "code", "data", "custom"]).default("logical"),
  childIds: z.array(z.string()).default([]),
  connectorIds: z.array(z.string()).default([]),
  sectionId: z.string().optional(),
  anchor: z.object({ x: z.number(), y: z.number() }).optional(),
  codeHash: z.string().optional(),
  modeInput: z.unknown().optional(),
  generatorVersion: z.number().int().min(1).default(1),
  status: zExpansionStatus.default("fresh"),
  collapsed: z.boolean().default(false),
  generatedAt: z.number().default(0),
});
```

Object additions:

```ts
type BoardObject = {
  // existing fields...
  parentId?: string;
  expansion?: IExpansionRef;
  expansionChild?: {
    status: "draft" | "stable" | "changed" | "removed" | "error";
  };
};
```

Acceptance:

- old snapshots without these fields load unchanged;
- `board_outline` returns the fields;
- expansion fields survive save/load and merge.

### 1.2 Persistence layout

- [x] Expansion is stored on the parent object.
- [~] Child objects store `parentId` and `expansionId`.
- [ ] Store anchor and draft status so a reload restores the branch.
- [ ] Add an expansion event/version record.

Storage decision:

- expansion record: on the parent board object;
- child objects: same snapshot;
- code index cache: SQLite, not snapshot;
- events for live drafts: bridge memory + board writes; no separate event DB for v1.

Files:

- `tools/st3-skill/src/expand/model.ts`
- `tools/st3-skill/src/expand/apply.ts`
- `tools/st3-skill/src/board/snapshot.ts`

Acceptance:

- reload after start/finish/collapse restores the exact expansion state;
- a partial draft does not lose already-created children.

---

## 2. Backend expansion lifecycle

### 2.1 Start expansion

- [~] Current endpoint `/st3/expand` either queues an L1 task or builds L2 children.
- [x] Start returns `expansionId`, `anchor`, and draft metadata after the draft parent write.
- [~] Mode field exists; logical/code/data/custom are wired; generation for data/custom is agent-side.

New endpoint:

```text
POST /st3/expansions/start
body: { docId, parentId, mode, depth? }
returns: {
  expansionId,
  parentId,
  mode,
  anchor: { x, y },
  status: "draft"
}
```

Handler placement: `tools/st3-skill/src/actions.ts`.

Pseudo-code:

```ts
const startExpansion = async (
  deps: IActionDeps,
  docId: string,
  parentId: string,
  mode: ExpansionMode,
) => {
  const read = await deps.board.read(docId);
  const snapshot = read.snapshot ?? emptySnapshot();
  const parent = snapshot.doc.objects[parentId];
  if (parent?.expansion?.status === "draft") {
    return {
      expansionId: parent.expansion.id,
      parentId,
      mode: parent.expansion.mode,
      anchor: parent.expansion.anchor,
      status: "draft",
      reused: true,
    };
  }
  if (!parent) throw new ActionError(404, "block not found");
  if (parent.kind === "ellipse") {
    throw new ActionError(400, "терминатор нельзя раскладывать");
  }
  const anchor = findExpansionAnchor(snapshot, read.positions, parentId);
  const expansion = createDraftExpansion({
    parentId,
    mode,
    anchor,
    codeHash: "",
    generatorVersion: 1,
  });
  const result = await deps.board.write(docId, current =>
    attachDraftExpansion(current ?? snapshot, expansion),
  );
  if (deps.db) noteOwnWrite(deps.db, docId, result.rev);
  return { expansionId: expansion.id, parentId, mode, anchor, status: "draft" };
};
```

Start identity rules:

- identity is `parentId + mode`;
- same identity while `draft` or `fresh` returns the existing expansion;
- another mode while `draft` returns `409 expansion already in progress`;
- another mode while `fresh/stale` requires an explicit replace/version step, never silent duplication;
- child ids are namespaced by `expansionId`, so two modes cannot collide.

Acceptance:

- request returns after the parent draft write; no child generation in the request; measure latency, do not hard-code 200 ms;
- no child generation blocks the HTTP response;
- parent gets `status: draft`;
- anchor points to free space, not over another block.

### 2.2 Anchor and branch target

- [ ] Add `findExpansionAnchor(snapshot, positions, parentId)`.
- [ ] Prefer down-left, then down-right, then right.
- [ ] Keep a lane for the branch arrow.
- [ ] Avoid other objects using `snapshotBoxes` and `findFreeOrigin`.

File: `tools/st3-skill/src/expand/geometry.ts` (new) or `src/expand/apply.ts`.

Signature:

```ts
export const findExpansionAnchor = (
  snapshot: IBoardSnapshot,
  positions: Record<string, Point>,
  parentId: string,
): { x: number; y: number };
```

Rules:

- anchor is the top-left of the draft child area;
- minimum gap from parent: 100 px;
- branch line starts at parent bottom/left and ends at anchor edge;
- all geometry is computed server-side; UI must not invent coordinates.

Acceptance:

- no overlap with existing boxes;
- same parent returns the same anchor while expansion is fresh;
- anchor is persisted in `expansion.anchor`.

### 2.3 Draft children

- [x] `/st3/expansions/children` appends draft children.
- [x] Draft children carry `expansionChild.status`.
- [x] Parent gets `status: "draft"` at start.

Endpoint:

```text
POST /st3/expansions/:id/children
body: {
  children: Array<{
    id: string;
    text: string;
    kind?: "rect" | "sticky" | "diamond";
    status?: "draft" | "changed";
    codeRef?: string;
  }>
}
returns: { expansionId, added: string[], status }
```

Implementation:

```ts
const addExpansionChildren = async (deps, docId, expansionId, children) => {
  const read = await deps.board.read(docId);
  const parent = findExpansion(read.snapshot, expansionId);
  if (parent.expansion.status !== "draft") {
    throw new ActionError(409, "expansion is not in draft state");
  }
  const result = await deps.board.write(docId, current =>
    appendDraftChildren(current ?? emptySnapshot(), expansionId, children),
  );
  return { expansionId, added: children.map(child => child.id) };
};
```

Acceptance:

- children appear in the board snapshot one batch at a time;
- each child has `parentId`, `expansionId`, `status: draft`;
- repeated child ids are rejected or merged, not duplicated;
- board WebSocket pushes the new children to UI immediately.

### 2.4 Complete, fail, collapse

- [x] Basic collapse exists (`hidden` children).
- [~] Complete/fail state transitions are not explicit.
- [~] complete/fail endpoints exist; explicit collapse/expand fast restore remains.

Endpoints:

```text
POST /st3/expansions/:id/complete
POST /st3/expansions/:id/fail { error }
POST /st3/expansions/:id/collapse { collapsed: boolean }
POST /st3/expansions/:id/expand
```

Rules:

- `complete` only when no child is `draft`, `changed`, or `error`;
- `complete` changes all `draft`/`changed` children to `stable`;
- `fail` keeps the current children and marks parent `status: "error"`;
- `collapse` sets `expansion.collapsed = true` and hides expansion-owned objects/connectors by expansion state; it never mutates manual `hidden`;
- `expand` sets `expansion.collapsed = false` for saved children/connectors and returns immediately if `status` is `fresh`;
- if `status` is `stale`, return diff instead of silently regenerating.

Acceptance:

- collapse hides the whole subtree;
- expand fresh restores without code index or agent call;
- expand stale asks for refresh;
- failed expansion stays visible.

### 2.5 Finalize parent-child connectors

- [x] Complete creates stable parent-child connectors and stores `connectorIds`.
- [ ] Store their ids in `expansion.connectorIds`.
- [ ] Do not persist the temporary draft overlay as a normal connector.
- [x] Collapse hides expansion-owned connectors; expand restores them.
- [ ] On refresh, update connectors only for added/removed/changed children.

Implementation location: `tools/st3-skill/src/expand/apply.ts`.

Rules:

- connector id is deterministic: `hash(expansionId + parentId + childId)`;
- existing connector with the same id is updated, not duplicated;
- final connector color is normal, not draft violet;
- connector relation is parent -> child; additional child edges are explicit;
- if a child is marked `removed`, its connector is hidden, not deleted.

Acceptance:

- after complete the UI shows real arrows, not only the draft SVG;
- reload restores the same connectors;
- collapse hides connectors together with children;
- no duplicate connectors after repeated complete calls.

### 2.6 Anchor revalidation

- [ ] Recompute the anchor when opening a stale expansion.
- [ ] Verify the stored anchor is still free before fast restore.
- [ ] Never move existing user blocks to make the draft fit.
- [ ] If the stored anchor is occupied, allocate the next free area and mark the expansion `changed`.

Implementation:

```ts
const anchor = isAreaFree(snapshot, positions, storedAnchor, draftSize)
  ? storedAnchor
  : findExpansionAnchor(snapshot, positions, parentId);
```

Acceptance:

- stale expansion with moved blocks does not overlap;
- unchanged fresh expansion keeps its original anchor;
- anchor change is visible in the diff/status.

### 2.7 Data and custom modes

Data mode is not a generic “do something with data”. It requires an explicit contract.

- [ ] `data` mode requires `schema` or a concrete example payload.
- [ ] Children are derived from input fields, branches, transforms and outputs.
- [ ] If no schema/example is provided, return a 400 error and do not create a draft.
- [ ] Store the provided mode input in `expansion.modeInput` (optional, versioned).

Custom mode:

- [ ] menu opens a parameter prompt;
- [ ] the prompt is stored in `expansion.modeInput`;
- [ ] the agent receives the parameter verbatim;
- [ ] no arbitrary code from the prompt is executed by the board.

Acceptance:

- data/custom modes are deterministic enough to reproduce;
- no children are invented without input;
- the user can see which parameter produced the expansion.

---

## 3. Diff and stale

### 3.1 Change detection

- [~] `codeHash` is compared in code index, but no complete board/code diff.
- [ ] Compute added/removed/changed child ids and hashes.

Types:

```ts
type IExpansionDiff = {
  added: string[];
  removed: string[];
  changed: string[];
  unchanged: string[];
  missing: string[];
  codeChanged: boolean;
};
```

Sources:

- code hash from `src/expand/code-index.ts`;
- child text/kind/codeRef hash;
- board object ids and parent ids.

Endpoint:

```text
POST /st3/expansions/:id/diff
returns: IExpansionDiff
```

Acceptance:

- unchanged expansion -> all arrays empty;
- code change -> `codeChanged: true` and changed symbols listed;
- board manual edit to child -> `changed` contains that child;
- diff never writes the board by itself.

### 3.2 Refresh

- [~] UI Refresh does a full re-expand.
- [~] Refresh reports a diff; applying only changed/new children is still partial.

Rules:

- first call diff;
- UI asks confirmation;
- apply only after confirm;
- unchanged children preserve ids/positions;
- removed children are hidden or marked, not deleted without explicit confirmation;
- changed children get `status: "changed"` and pulse;
- new children get `status: "draft"`.

Acceptance:

- only changed/new blocks pulse;
- unchanged blocks keep the normal color;
- cancel leaves the board untouched.

---

## 4. Bridge and live progress

### 4.1 Immediate response

- [x] UI shows a pending message and parent pulse for 8 s.
- [~] This is a timeout, not real progress.
- [ ] Pending state must reflect backend `draft`, not a fixed 8 s timer.

Files:

- `packages/board/src/board/expand-ui.tsx`
- `packages/board/src/board/BoardApp.tsx`
- `packages/board/src/board/board.css`

Changes:

- remove the fixed `setTimeout` removal of `st3-expanding`;
- derive pulse from `parent.expansion.status === "draft"`;
- clear the pulse only when all children are stable/error;
- show a live status line:
  `Разворачиваю: N блоков, M изменено`.

### 4.2 Live event channel

- [x] Progress is visible through board WebSocket and expansion status polling; SSE is not implemented.
- [ ] UI must update without waiting for a full reload.

Preferred v1:

- Board WebSocket is the authority for objects and connectors. It updates the actual children.
- SSE is only a transient progress channel; it must never be the only source of child objects.
- Add a lightweight SSE endpoint for expansion-level status:
  `GET /st3/expansions/:id/events`.

Events:

```text
event: status
data: {"expansionId":"...","status":"draft","added":["a","b"]}

event: complete
data: {"expansionId":"...","status":"fresh"}

event: error
data: {"expansionId":"...","status":"error","message":"..."}
```

Fallback if SSE is not available:

- fallback: poll `GET /st3/expansions/:id` every 1 s only while `draft`.
- do not poll forever; stop on `fresh`, `error`, or close.

Acceptance:

- UI never waits silently;
- every batch appears within 1 s;
- closing the panel/leaving the board does not leave a timer.

---

## 5. UI: menu, draft branch, colors

### 5.1 Context menu modes

- [x] Right-click menu exists.
- [x] Russian labels and hover titles exist.
- [x] Terminator guard exists.
- [~] Only logical and code modes exist.
- [~] Data/custom menu and API validation exist; generation is agent-side.

File: `packages/board/src/board/expand-ui.tsx`.

Menu shape:

```tsx
<button title="Разложить на логические шаги через T3">
  Разложить на подблоки
</button>
<button title="Разложить по codeRefs и функциям кода">
  Разложить по коду
</button>
<button title="Разложить по входным/выходным данным">
  Разложить по данным
</button>
<button title="Разложить по параметру, который выбрал пользователь">
  Разложить по параметру…
</button>
```

Acceptance:

- item is disabled or shows an error for terminators;
- each item has a title explaining the result;
- click immediately starts the pending state.

### 5.2 Draft branch overlay

- [x] Draft placeholder + temporary dashed connector draw the branch.
- [~] Draft outline/CSS is violet; object fill still normal.
- [x] Placeholder branch is removed on complete.
- [ ] Add an arrowhead.

New component:

```tsx
type IDraftBranch = {
  parentId: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  color: string;
};

export function ExpansionDraftLayer({ branches }: { branches: IDraftBranch[] }) {
  // Render an SVG overlay inside BoardWorld.
  // Convert canvas coordinates with api.viewport / board transform.
}
```

CSS:

```css
.board-expansion-draft-path {
  stroke: #8b5cf6;
  stroke-width: 2;
  stroke-dasharray: 6 5;
  animation: st3-draft-dash 1s linear infinite;
}
.board-expansion-draft-head {
  fill: #8b5cf6;
}
@keyframes st3-draft-dash {
  to { stroke-dashoffset: -11; }
}
```

Acceptance:

- branch starts at parent edge and ends at the free anchor;
- branch does not cross blocks;
- branch is not persisted as a normal connector;
- branch disappears only after completion/error/cancel.

### 5.3 Draft child cards

- [x] Placeholder and draft children appear through board WS.
- [~] Outline/branch are violet; fill not yet distinct.
- [x] Draft/error children pulse via data-expansion-status; changed sync reports changed children; apply-only-changed remains partial.
- [ ] Parent keeps pulsing while any child is draft/changed.

Suggested colors:

- draft/new: violet `#8b5cf6`;
- changed: amber `#f59e0b`;
- stable: normal board color;
- error: red existing issue style.

Data attributes:

```tsx
data-expansion-status="draft" | "changed" | "stable" | "error"
```

CSS:

```css
.board-object[data-expansion-status="draft"],
.board-object[data-expansion-status="changed"] {
  outline: 2px dashed currentColor;
  animation: st3-expansion-pulse 1s ease-in-out infinite;
}
@keyframes st3-expansion-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: .45; }
}
```

Acceptance:

- every newly added child pulses on first appearance;
- stable children stop pulsing after completion;
- unchanged children never pulse during refresh;
- error child stays red and does not disappear.

### 5.3a Branch coordinate transform

- [ ] Render the draft branch inside the same transformed world as objects.
- [ ] Do not mix screen coordinates with canvas coordinates.
- [ ] If BoardApi lacks canvas -> screen conversion, add:

```ts
toScreen(point: Point): Point;
toCanvas(point: Point): Point;
```

- [ ] The draft layer receives canvas coordinates from the start response.
- [ ] On zoom/pan, the branch follows the board transform without re-fetching.

Acceptance:

- branch endpoints stay attached to the parent and anchor during pan/zoom;
- no branch drift after resize;
- branch is clipped to the canvas viewport correctly.

### 5.4 Collapse and instant restore

- [x] Collapse sets `hidden` on children.
- [~] Expand currently re-runs expansion instead of fast restore.
- [ ] Add fast restore path.

UI behavior:

- if `parent.expansion.status === "fresh"` and `collapsed`:
  call `/st3/expansions/:id/expand`;
- response should unhide saved children in one board write;
- no code index, no agent, no pulsing;
- if `stale`: show stale badge and Refresh action instead.

Acceptance:

- collapse/expand of unchanged expansion is instant;
- no duplicate children;
- no re-generation on every click.

---

## 6. Agent/MCP generation

### 6.1 MCP tools

Existing:

- `board_expand_block`
- `board_collapse_block`
- `board_children`

To add:

```text
board_expansion_start {docId, parentId, mode}
board_expansion_add_children {docId, expansionId, children}
board_expansion_complete {docId, expansionId}
board_expansion_fail {docId, expansionId, error}
board_expansion_collapse {docId, expansionId, collapsed}
board_expansion_expand {docId, expansionId}
board_expansion_diff {docId, expansionId}
```

Files:

- `tools/st3-skill/src/mcp/tools.ts`
- tool schemas and handler map
- `tests/mcp-tools.test.ts` expected tool list

Rules:

- all tools validate tenant `docId`;
- all tools reject terminator parents;
- `add_children` only while `draft`;
- `complete` only when no draft/error children;
- code never written by these tools.

### 6.2 L1 prompt

When mode is logical, bridge sends a T3 task:

```text
[St3 expansion]
docId: <doc>
parentId: <block>
expansionId: <id>
mode: logical
UI уже создал expansion. НЕ вызывай board_expansion_start; используй переданный expansionId. Затем добавляй детей пакетами через
board_expansion_add_children. После проверки вызови board_expansion_complete.
Не меняй код. Не трогай объекты вне parent scope.
```

Acceptance:

- agent calls start before adding;
- batches are visible in UI;
- failed agent leaves `status: error` and a visible message.

### 6.3 L2 code mode

- [x] TypeScript code index exists.
- [~] L2 requires `codeRefs`; no fallback.
- [ ] For each symbol, create draft child and code anchor.
- [ ] Transition to stable after code index validation.

Rules:

- no `codeRefs` -> `status: error` with message `нужны codeRefs`;
- no invented children;
- symbol ids stable across runs;
- code hash changes mark only changed symbols.

---

## 7. Validation

Add H codes in `tools/st3-skill/src/expand/validate.ts` and include in semantics:

- [ ] `H101` cycle parent/child;
- [ ] `H102` orphan child;
- [ ] `H103` duplicate expansion id;
- [ ] `H104` stale code hash;
- [ ] `H105` child outside parent scope;
- [ ] `H106` depth/child limit;
- [ ] `H107` draft child without expansion;
- [ ] `H108` parent status/child status mismatch;
- [x] `H109` missing anchor for draft;
- [x] `H110` branch anchor overlaps a block.

Acceptance:

- validation does not treat hidden children as deleted;
- draft is allowed temporarily, but has a dedicated info/warning path;
- complete state has no H10x errors;
- `board_validate` returns codes and object ids.

---

## 8. Tests

### 8.1 Unit

- [x] expansion model: idempotency, stale, cycles, limits.
- [x] apply/collapse basic tests.
- [x] code index basic tests.
- [ ] expansion diff tests.
- [ ] anchor/free-space tests.
- [ ] draft child batch tests.
- [ ] fast restore tests.
- [ ] H101-H110 tests.
- [ ] backward compatibility: old snapshot without mode/status/connectorIds parses.
- [ ] migration/normalization test for old expansion records.
- [ ] anchor revalidation test.
- [ ] connector finalization/idempotency test.
- [ ] data/custom mode input validation test.

### 8.2 API/bridge

- [ ] start returns immediately;
- [ ] children batches update the board;
- [ ] complete transitions all draft to stable;
- [ ] fail preserves children and exposes error;
- [ ] collapse/expand does not regenerate;
- [ ] tenant/terminator guards;
- [ ] no duplicate children after repeated clicks.

### 8.3 UI/e2e

- [ ] right-click parent -> Russian menu;
- [ ] click mode -> parent pulses immediately;
- [ ] draft branch appears in free space;
- [ ] children appear progressively with draft color;
- [ ] only new/changed children pulse;
- [ ] completion removes all pulsing;
- [ ] collapse hides subtree;
- [ ] expand fresh restores instantly;
- [ ] code change -> stale badge -> refresh -> only changed nodes pulse;
- [ ] error path visible;
- [ ] reload during draft restores state.

### 8.4 Full gate

- [ ] `pnpm --filter @uikit/board typecheck`
- [ ] `pnpm --filter @uikit/board test`
- [ ] skill `pnpm exec tsc --noEmit`
- [ ] skill `pnpm exec vitest run`
- [ ] skill `pnpm build`
- [ ] lint
- [ ] manual browser check on `http://localhost:5175/board/<doc>`

Only after all gates pass: report “можно проверять”.

---

## 9. Rollout order

1. Data model: draft/stable/changed/error and anchor.
2. Start endpoint + immediate response.
3. Draft children endpoint + board WebSocket updates.
4. UI pending branch + draft cards + pulse rules.
5. Complete/fail/collapse/expand fast path.
6. Diff + stale + refresh confirmation.
7. MCP tools + L1 prompt + L2 code mode.
8. H-validation.
9. Unit/API/UI e2e.
10. Manual browser acceptance.

---

## 10. Current implementation snapshot

- [x] Right-click context menu.
- [x] Russian menu labels.
- [x] Hover descriptions.
- [x] Terminator guard.
- [x] Basic parent pulse.
- [x] Basic collapse via `hidden`.
- [x] Basic code index.
- [x] Code map panel.
- [x] `/st3/expand`, `/st3/collapse`, `/st3/refresh`, `/st3/code-map`.
- [~] Parent pulse is fixed 8 s, not tied to real draft state.
- [~] No temporary branch/arrow.
- [~] No draft colors/progressive children.
- [~] Expand fresh does not instantly restore.
- [~] Refresh is a full re-expand, not a diff.
- [x] Data/custom modes exist in menu/API validation; generation remains agent-side.
- [~] H101-H110 include draft anchor/overlap checks; some hierarchy checks remain.
- [ ] No complete UI e2e.

---

## 11. Execution log

Append one line per completed work item, with commit/date:

```text
YYYY-MM-DD — item — commit
```

- 2026-12-13 — plan created — 9b917b4
- 2026-12-13 — logical review and corrections — 032f1ab
- 2026-12-13 — draft lifecycle, placeholder branch, connector finalization, UI status attrs — e49f489
- 2026-12-13 — free-space anchor, data/custom modes, collapse connectors, changed diff, H109/H110 — 121810c
- 2026-12-13 — expansion status polling and UI progress — 1bbb80e
- 2026-12-13 — L3 code map statements — pending commit

## Code map L3

- [x] TypeScript code index collects symbols and statements.
- [x] Code map API returns statement kind/text/line ranges.
- [x] UI Code map shows functions and collapsible statement lines.
- [ ] Full source viewer with per-line highlighting remains.
