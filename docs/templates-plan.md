# Implementation plan: tab templates and starter scenarios

Status: implemented core (see residual)
Priority: P0 item #1 from `docs/competitor-analysis.md`
Goal: one-step creation of useful logical tabs/scenarios from curated templates.

## Problem

Current workflow tabs can be created empty or combined from existing domain tabs,
but there is no curated starting point. Competitors (FigJam, Mural, Miro,
Whimsical) win on templates and ready-to-use scenarios. For St3, templates must
be agent-native: starter objects, codeRef placeholders, memory, plan steps,
rules/tests hooks and tab metadata, not just visual shapes.

## Non-goals (v1)

- no public template marketplace;
- no arbitrary executable scripts in templates;
- no remote template downloads;
- no external asset packs;
- no automatic code edits from a template;
- no cross-document template instantiation.

## User flows

1. User asks: "Создай вкладку аудита кода" or "Открой шаблон приёмки и списания".
2. Agent calls `template_list` / `board_open_workflow` / `template_instantiate`.
3. System shows a preview (title, category, objects, placeholders, required
   variables) and creates a logical tab with starter blocks and metadata.
4. UI switches to the new tab, fits viewport, shows template title.
5. Agent fills placeholders, attaches codeRefs, updates tab memory and starts
   analysis/rules.

## Template model

Template is a JSON document under `templates/` validated by Zod.

```ts
type TemplateVariable = {
  key: string;
  label: string;
  type: "text" | "codeRef" | "path" | "choice";
  required?: boolean;
  default?: string;
  choices?: string[];
  description?: string;
};

type TemplateObject = {
  key: string;                 // local template id
  kind: "sticky" | "rect" | "ellipse" | "diamond" | "text" | "section";
  text: string;                // supports {{variable}}
  color?: string;
  size?: { width: number; height: number };
  position: { x: number; y: number };
  provenance?: {
    state: "proposed" | "implemented";
    codeRefs?: string[];       // supports {{codeRef}}
    note?: string;
  };
  placeholders?: string[];     // e.g. ["{{codeRef}}"]
};

type TemplateConnector = {
  from: string;                // template object key
  to: string;
  label?: string;
  join?: "straight" | "curve" | "elbow";
  dash?: "solid" | "dashed";
};

type TemplateDefinition = {
  schema: 1;
  id: string;                  // e.g. "audit-code", "receiving-writeoff"
  version: number;
  title: string;
  description: string;
  category: "audit" | "business-logic" | "architecture" | "review" | "incident" | "workshop";
  aliases: string[];
  tags: string[];
  tabKind: "workflow" | "diagram";
  variables: TemplateVariable[];
  objects: TemplateObject[];
  connectors: TemplateConnector[];
  memory?: {
    summary?: string;
    openQuestions?: string[];
    verified?: string[];
    unknowns?: string[];
  };
  plan?: Array<{ title: string; status: "planned" }>; // optional starter plan
  limits?: { maxObjects?: number };
};
```

Rules:

- object keys are template-local; instantiation generates new document IDs;
- connectors refer to template keys, not raw document IDs;
- `{{var}}` interpolation is allowed only in `text`, `codeRefs`, `note`,
  `memory.summary`, `memory.openQuestions`;
- required variable missing -> `template_variable_missing` before any write;
- `codeRef` variable must match `path#symbol` or an explicit file path;
- template cannot provide arbitrary HTML; only safe plain text and allowed
  colors/kinds;
- templates never reference existing document object IDs in v1;
- object/connector count is capped (e.g. 200 objects, 300 connectors).

## Storage and catalog

```text
templates/
  index.json                  # ordered catalog metadata
  audit-code.json
  business-logic-analysis.json
  architecture.json
  receiving-writeoff.json
  review-tab.json
  incident-board.json
  decision-board.json
```

`index.json` contains id/title/description/category/tags/version/aliases for
fast listing. Full definitions are loaded only on preview/instantiate.

Optional future locations:
- `~/.config/st3/templates/` user templates;
- project `.st3/templates/` for repo-specific workflows.

Resolution order v1: project-local, user, built-in.

## Instantiation engine

Add `tools/st3-skill/src/templates/`:

- `schema.ts` — Zod schema and validation;
- `catalog.ts` — load built-in/user/project templates; list/get/search;
- `instantiate.ts` — pure function:
  `instantiateTemplate(snapshot, definition, variables, options) -> { snapshot, tab, warnings }`;
- `preview.ts` — template preview with resolved variable sample and object count;
- `ids.ts` — deterministic/unique ID generation (`tpl-<template>-<slug>-<n>`).

Algorithm:

1. Validate template definition and variables.
2. Compute template bounds and target origin (below/right of existing board or
   near current tab; do not move existing objects).
3. Create new objects with unique IDs, apply variable interpolation, copy
   sizes/positions/provenance and template memory.
4. Rewrite connector endpoints through key->id map; generate connector IDs.
5. Create a new logical tab (`kind: template.tabKind`, `createdBy: "agent"`,
   `aliases`, `description`, `tags`, `memory` with `sourceRev`).
6. Append objects to `doc.order`; append tab to `doc.tabs`; respect max 24 tabs.
7. Return snapshot + `template` metadata; write atomically with board.rev.
8. Record action ledger entry (`template_instantiate`).
9. Set active tab, emit `tab.activate` event, fit viewport.

Failure guarantees:
- any validation failure -> no board write;
- max tabs reached -> `tab_limit_reached`;
- duplicate/unknown keys -> template validation error;
- write conflict -> existing board conflict retry; no partial tab.

## API and MCP tools

### MCP

```text
template_list { category?, query?, tag? }
template_get { templateId }
template_preview { templateId, variables?, sample? }
template_instantiate {
  docId,
  templateId,
  variables?,
  tabTitle?,
  clone?,
  mode?: "new_tab" | "new_diagram"
}
```

Responses:

```json
{
  "templateId": "audit-code",
  "version": 1,
  "tabId": "tab-workflow-...",
  "title": "Аудит кода",
  "objectIds": ["..."],
  "connectorIds": ["..."],
  "warnings": [],
  "rev": 1234
}
```

`template_instantiate` requires `allowWrite`; high/critical? default low. If
template count/object count is large, event log records summary.

### HTTP

```text
GET  /st3/templates?query=&category=
GET  /st3/templates/:id
POST /st3/templates/preview
POST /st3/templates/instantiate
```

### Workflow integration

Extend `board_open_workflow`:

- request resolves existing workflow first;
- if no existing tab and a template matches intent/aliases -> instantiate
  template in a new tab instead of empty tab;
- response includes `templateId`, `templateVersion`;
- if ambiguous template match -> `needs_choice`.

Template matching uses existing intent resolver terms + template aliases/tags.

## Built-in templates (starter set)

1. **`audit-code` — Аудит кода**
   - sections: scope, evidence, findings, fixes, verification;
   - memory: openQuestions, verified, unknowns;
   - codeRef placeholders for entry files.

2. **`business-logic-analysis` — Бизнес-логика**
   - flow: domain -> rules -> edge cases -> tests -> evidence;
   - business-rule block placeholders: RULE/INVARIANT/INPUT/OUTPUT/ERROR/CODE;
   - linked test/rules memory fields.

3. **`architecture` — Архитектура**
   - clients, API, services, storage, queues, external integrations;
   - connector layout and validation-friendly structure.

4. **`receiving-writeoff` — Приёмка и списание**
   - supply/receiving -> batch -> stock -> writeoff -> reconciliation;
   - explicit business-rule placeholders.

5. **`review-tab` — Review / ревью изменений**
   - changes, risks, decisions, tests, approve/reject;
   - starter plan steps.

6. **`incident-board` — Incident**
   - timeline, impact, root cause, containment, follow-up.

7. **`decision-board` — Решение**
   - problem, alternatives, decision, consequences, evidence.

Each template is plain JSON with tests ensuring instantiate -> validate -> tab
context works.

## UI

- Add **+ New tab** menu:
  - empty tab;
  - from template;
  - clone current tab.
- Template gallery modal:
  - category filter;
  - search;
  - title/description/object count;
  - required variables form;
  - preview diagram/text summary;
  - Create button.
- After create:
  - switch active tab;
  - fit viewport;
  - show template badge and version;
  - show unresolved placeholders count.
- Existing tab context panel shows template origin (`templateId`, version).
- i18n/Russian first, English fallback.

## Agent instructions

Add to README/SKILL.md:

- before creating a workflow from scratch, call `template_list` or
  `board_open_workflow` with template-aware request;
- use `template_instantiate` for a curated starter;
- never overwrite existing tab content; templates always create a new tab;
- fill required variables before writing;
- update `board_tab_memory_update` after template instantiation;
- keep template IDs/versions in tab description/memory for traceability.

## Security and limits

- no `eval`/scripts/templates from network;
- HTML in template is forbidden; text is sanitized/plain;
- max 200 objects / 300 connectors / 24 tabs;
- validate all object kinds/colors/sizes/positions;
- validate codeRef format and optional file existence only when supplied;
- no secrets in template variables/memory;
- template instantiation in action ledger; approval not required for small
  templates, high-size template may use `approval_required`;
- no mutation of existing objects, only append new objects/tab.

## Tests and evals

### Unit

- schema validation; invalid object/connector/variable rejected;
- interpolation of text/codeRef/memory;
- required variable missing -> no write;
- unique IDs with repeated instantiation;
- connector key rewrite;
- template bounds/positions do not overlap existing objects;
- tab limit 24 -> `tab_limit_reached`;
- template metadata/memory/aliases copied;
- no mutation of existing objects/tabs;
- `All` context remains summary-only after template instantiation.

### MCP/eval

- `template_list` returns curated catalog;
- `template_preview` shows required variables;
- `template_instantiate` creates tab + active + rev;
- `board_open_workflow` no match + matching template -> created template tab;
- ambiguous template -> `needs_choice`;
- cloned template/isolated tab source unchanged.

### UI smoke

- open gallery; filter category; select template;
- fill required variables; create;
- verify new tab, active state, viewport fit and object count.

## Implementation phases

### Phase 1 — schema + built-ins
1. Add Zod schema/catalog loader.
2. Add 7 built-in JSON templates + index.
3. Add validation tests and fixtures.

### Phase 2 — instantiation engine
1. Implement pure instantiate/preview functions.
2. Implement ID generation, connector rewrite, bounds placement.
3. Add unit tests for no mutation/limits/variables.

### Phase 3 — MCP/HTTP
1. Add `template_list/get/preview/instantiate`.
2. Add HTTP endpoints.
3. Integrate `board_open_workflow` template fallback.
4. Add tool list tests and eval cases.

### Phase 4 — UI
1. Add template gallery and New tab menu.
2. Add variable form and preview.
3. Add active-tab event/fit and template badge.
4. Add UI smoke test.

### Phase 5 — docs and agent rules
1. Update README/SKILL.md.
2. Add decisions record for template storage/format.
3. Update plan manifest and eval suite.

## Acceptance criteria

- User/agent can list templates and create a new logical tab from a template in
  one call/click.
- Instantiation is atomic, leaves existing tabs/objects unchanged, increments
  board rev, records action ledger and activates the tab.
- Placeholders/variables are validated; missing required variable causes no write.
- All 7 starter templates instantiate successfully and have tests.
- `board_open_workflow` can choose a template when no existing tab matches.
- UI shows gallery, preview, required variables and created tab.
- Existing boards/versions/tabs remain compatible; `All` stays summary-only.
- Tests, typecheck, build and eval suite pass.

## Success metrics

- time from "create a workflow" to usable tab < 10 seconds;
- template usage count and most used categories;
- percentage of templates with required variables completed;
- reduction in empty workflow tabs;
- no increase in tab limit/board size failures.


## Execution status

- [x] Schema/catalog and 7 built-in templates.
- [x] Instantiate engine with placeholders, variables, tab limit, connector rewrite, memory.
- [x] MCP tools `template_list/get/preview/instantiate` and HTTP endpoints.
- [x] `board_open_workflow` template fallback.
- [x] Basic UI template gallery, variables form and create tab.
- [x] Tests for catalog, instantiate, variables, limit, MCP action ledger.

Residual: UI gallery is basic (no drag preview/thumbnail rendering), no user/project template editor, and no UI smoke automation yet.
