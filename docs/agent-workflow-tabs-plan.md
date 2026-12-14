# Agent workflow tabs: open/create by natural language

Status: implemented (P1-P7)
Goal: the user tells the agent:

> Открой блок-схему приёмки товара и взаимодействия со списанием.

The agent either opens an existing tab/workflow or creates a new one, activates
it in the UI, and works only in that context.

This is not full-board search. It is an intent-to-tab contract.

---

## 1. Terms

- **Domain tab** - a tab created by `board_auto_split_tabs`, usually one code
  area (`doc-types`, `focus-ui`, ...).
- **Workflow tab** - an ad-hoc working tab for a business scenario. It may
  reference blocks from several domain tabs, or contain its own new diagram.
- **Scenario context** - objects, connectors, codeRefs, rules, analysis and
  plans visible inside one workflow tab.
- **Reference tab** - workflow tab whose objectIds point to existing blocks.
- **Isolated tab** - workflow tab with cloned/new blocks; edits do not affect
  domain tabs.

Current tabs live in `doc.tabs`:

```json
{"id":"tab-1","title":"doc-types-1","objectIds":["doc-types/s"]}
```

---

## 2. Required tab metadata

Extend each tab (backward-compatible optional fields):

```ts
type TabKind = "domain" | "workflow" | "diagram";

type BoardTabV2 = {
  id: string;
  title: string;
  objectIds: string[];
  kind?: TabKind;
  aliases?: string[];       // "приёмка", "поступление", "receiving"
  description?: string;     // business summary for intent matching
  tags?: string[];          // domain tags: stock, writeoff, loyalty
  createdBy?: "user" | "agent" | "auto-split";
  parentTabIds?: string[];  // source domain tabs
  cloneOf?: string[];       // original objectIds for isolated tabs
  createdAt?: number;
  updatedAt?: number;
};
```

Rules:

- max 24 tabs;
- ids stable and unique;
- objectIds may overlap between workflow tabs only in reference mode;
- isolated tabs have unique cloned object ids;
- `tabs_list` reconciles missing objectIds and reports diagnostics.

---

## 3. New MCP contract

### 3.1 Open or create by intent

```text
board_open_workflow {
  docId,
  request: "приёмка товара и взаимодействие со списанием",
  mode?: "auto" | "open" | "create",   // default auto
  createKind?: "workflow" | "diagram", // default workflow
  clone?: boolean,                     // default false = reference
  force?: boolean                      // create even if a weak match exists
}
```

Result:

```json
{
  "action": "opened" | "created" | "needs_choice",
  "tabId": "tab-workflow-receiving-writeoff",
  "title": "Приёмка → Списание",
  "objectIds": ["..."],
  "context": { "objects": 18, "connectors": 22, "codeRefs": 9 },
  "rev": 1042,
  "diagnostics": { "score": 0.91, "matchedBy": ["title", "object-text"] }
}
```

`needs_choice` returns 2-5 candidates with scores and titles. The agent must ask
the user, never choose silently.

### 3.2 Create empty workflow tab

```text
board_workflow_create {
  docId,
  title,
  aliases?,
  description?,
  tags?,
  cloneFromTabIds?,
  clone?: boolean
}
```

### 3.3 List workflows

```text
board_workflows_list { docId }
```

Returns workflow tabs with aliases, tags, object counts, last analysis, rule
counts.

---

## 4. Intent resolver

Pure deterministic function first; LLM only ranks ambiguous candidates.

### 4.1 Normalization

- lowercase;
- Russian/English synonyms:
  - приёмка/приемка/поступление/receiving;
  - списание/writeoff/write-off;
  - возврат/return;
  - остаток/stock/balance;
  - лояльность/loyalty.
- strip filler words ("блок-схема", "открой", "пожалуйста");
- extract domain terms and action verbs.

### 4.2 Candidate score

For each tab:

```text
title exact/alias        1.00
title contains terms     0.85
description terms        0.80
object text terms        0.70
codeRefs path terms      0.60
tags overlap             0.55
connector graph overlap  0.40
```

Multi-intent request ("приёмка" + "списание") requires both term groups to be
represented:

- one tab covering both -> open it;
- two domain tabs, no workflow -> create workflow referencing both;
- weak/partial match < 0.72 -> `needs_choice`, not silent creation.

### 4.3 LLM ranking

Only if deterministic scores are within 0.08 of each other:

- send tab titles, aliases, descriptions, top 20 object texts, codeRefs;
- ask for ranking and evidence;
- validate every candidate id exists;
- never create a tab from LLM output alone.

---

## 5. Create semantics

### Reference workflow (default)

- create `doc.tabs` entry with `kind:"workflow"`;
- objectIds = union of matched domain objects, deduplicated;
- no object moves, no position changes;
- active tab set;
- context = tabContext;
- editing a referenced block changes it globally (document this).

### Isolated workflow

Only when `clone:true` or user says "отдельно/копия":

- clone selected objects and internal connectors with new ids;
- write clones beside the source group without overlapping;
- preserve text, color, sizes, provenance/codeRefs;
- expand child blocks recursively;
- cross-tab connectors become internal only when both ends cloned;
- new tab gets `kind:"workflow"`, `cloneOf`.

### Blank diagram

For `createKind:"diagram"`:

- create an empty workflow tab;
- add title/start/end scaffold only after user confirmation or explicit agent
  plan;
- T3 draws the scenario with `board_diagram`;
- no existing domain objects are moved.

---

## 6. UI activation

Current UI loads active tab on mount, but an agent-created tab must open live.

Add bridge event channel:

```text
GET /st3/events?docId=...
event: tab.activate
data: {"tabId":"...","rev":1042}
```

Flow:

1. `board_open_workflow` writes tabs/active tab.
2. Bridge emits `tab.activate`.
3. UI EventSource receives event.
4. `activeSection = tabId`; filter objectIds; `viewport.fit` to tab bounds.
5. Tab bar scrolls selected tab into view.
6. If tab is missing or objectIds empty -> reload tabs and show error.

Fallback: 2s polling of `GET /st3/active-tab` with revision, if EventSource is
unavailable.

---

## 7. Context rules

- Agent receives `tabContext` immediately after open.
- Context includes:
  - objects;
  - connectors;
  - codeRefs;
  - rules;
  - last analysis summary;
  - plan steps belonging to tab.
- Do not load All context.
- `All` only on explicit request.
- Analysis/rules default to active workflow tab.
- Full board remains unchanged and accessible through All.

---

## 8. Plans per workflow

Current [T3] plan is global. Add optional `tabId` to plan steps:

```text
[T3:tab-workflow-receiving-writeoff]
```

Plan tools accept `tabId` and read only matching steps. Existing plans remain
valid without tabId.

---

## 9. API/backend changes

Files:

- `packages/protocol/src/index.ts` - zBoardTabV2 fields;
- `packages/board/src/board/model.ts` - BoardTab fields;
- `tools/st3-skill/src/protocol/types.ts`;
- `tools/st3-skill/src/board/tabs.ts` - resolver + create/open;
- `tools/st3-skill/src/mcp/tools.ts` - new tools;
- `tools/st3-skill/src/actions.ts` - HTTP endpoints/events;
- `packages/board/src/board/BoardApp.tsx` - EventSource activation;
- `packages/board/src/board/section-tabs.tsx` - scroll selected tab into view.

Endpoints:

```text
POST /st3/workflows/open
POST /st3/workflows/create
GET  /st3/workflows
GET  /st3/events
```

---

## 10. Error contract

- `requested_tab_not_found`
- `workflow_ambiguous` (candidates)
- `tab_limit_reached` (24)
- `empty_workflow` (no matched objects and createKind workflow)
- `clone_conflict` (object ids already used in isolated tab)
- `invalid_intent` (no domain terms)

Never fall back silently to All.

---

## 11. Implementation phases

### P1 - tab metadata and catalog

- add optional fields;
- migration on read;
- list workflows;
- tests for old tabs.

### P2 - deterministic resolver

- normalize/synonyms/scores;
- multi-intent groups;
- ambiguity handling;
- tests: exact, alias, partial, two domains, no match.

### P3 - create/open tools

- reference workflow;
- blank diagram;
- active tab + rev;
- context return;
- tests for no movement/no duplicate ids.

### P4 - isolated clone

- recursive object/connector clone;
- layout beside source;
- tests.

### P5 - live UI activation

- bridge event stream;
- UI EventSource;
- fit and tab scroll;
- fallback polling;
- browser smoke.

### P6 - per-workflow plan/context

- plan tabId;
- analysis/rules scoping;
- context tests.

### P7 - e2e

- "приёмка + списание" existing tab -> opened;
- missing -> created and active;
- two domain tabs -> combined workflow;
- ambiguous -> needs_choice;
- isolated clone does not mutate source;
- restore/duplicate preserves workflow tabs;
- 500-object board under 1s deterministic resolve.

---

## 12. Acceptance

- User phrase opens or creates one workflow tab.
- Existing domain layout never changes for reference workflows.
- Active tab opens live and is centered.
- Context contains only that workflow.
- Ambiguous requests never pick silently.
- No duplicate object ids in reference tabs; clones isolated.
- Tabs survive clear/restore/duplicate according to snapshot.
- Max 24 tabs enforced; stable titles/aliases.

## 13. Out of scope

- automatic code implementation;
- automatic merge of isolated tabs;
- cross-document workflows;
- free-form LLM-created tabs without evidence.

- 2026-12-14 - implemented metadata, resolver, create/open/clone, SSE UI activation, per-workflow plan marker.
