# Tabs: auto-split and per-tab context plan

Status: implemented logical tabs (no board movement)
Goal: a large board becomes a set of logical tab contexts. T3 works inside one
tab by default, sees only that tab's context, and `All` merges tab summaries.

## 1. Current state

- Tabs are `section` objects; `board_split_sections` moves explicit groups into
  non-overlapping grid cells.
- The split command requires the caller to invent groups.
- MCP tools mostly operate on the whole board or an explicit focus scope.
- `All` is a UI view, not a merged context object.
- There is no active-tab contract between the UI and MCP tools.

Problems:

- auto grouping is absent;
- split can separate objects that belong together;
- T3 context grows with the whole board;
- plans/analysis/rules are not tab-scoped;
- there is no merged All context.

## 2. Product model

- **Tab** = a `section` with optional metadata:
  `tab: { id, title, order, color, contextVersion }`.
- **Tab context** = objects, connectors, codeRefs, tests, rules, plans, findings
  and summaries belonging to that tab.
- **Active tab** = explicit id from the UI or an explicit MCP argument.
- **All** = merged tab summaries plus cross-tab edges, not raw full detail.
- No MCP tool silently assumes the whole board when a tab is active.

## 3. Data model

Extend `section` optionally:

```ts
type IBoardTab = {
  id: string;              // same as section object id
  title: string;
  order: number;
  color?: string;
  contextVersion: number;
  source: "manual" | "auto";
  createdAt: number;
};
```

Add to board snapshot doc:

```ts
tabs?: IBoardTab[];
```

Backward compatible: sections without tabs metadata are discovered as tabs by
kind/text. A tab id is always a section object id.

Add per-tab context cache table:

```sql
CREATE TABLE tab_context (
  doc_id TEXT NOT NULL,
  tab_id TEXT NOT NULL,
  board_rev INTEGER NOT NULL,
  summary_json TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, tab_id)
);
```

## 4. Auto-split algorithm

New command: `board_auto_split_tabs`.

Inputs:

```json
{
  "docId": "...",
  "mode": "clusters | domains | codeRefs | hybrid",
  "maxObjectsPerTab": 40,
  "columns": 2,
  "gap": 120,
  "replaceExisting": true
}
```

Pipeline:

1. Collect non-section objects and edges.
2. Build weighted graph:
   - connector edge = 1.0;
   - shared codeRef file = 0.7;
   - shared domain prefix = 0.5;
   - same kind/section = 0.2.
3. Connected components are seeds.
4. If a component > `maxObjectsPerTab`, split by label propagation /
   balanced community detection.
5. Merge tiny components (<3 objects) into the nearest cluster by edge weight.
6. Name each cluster:
   - dominant id prefix;
   - dominant codeRef directory;
   - dominant text tokens;
   - fallback `Part N`.
7. Layout clusters with `splitSections` (non-overlapping cells).
8. Write tabs metadata and section titles.
9. Preserve cross-tab edges; mark them for All overview.
10. Return tab ids, moved ids, cross-tab edges and confidence.

Manual groups always win over auto groups.

## 5. Active tab contract

UI:

- tab click writes active tab to bridge:
  `POST /st3/active-tab {docId, tabId|null}`;
- `All` sends `tabId: null`;
- active tab is per client/session, not global board state.

MCP:

- `board_tabs_list`;
- `board_tab_activate {tabId}`;
- `board_tab_context {tabId?, detail?}`;
- every scoped tool accepts `tabId` and defaults to the active tab;
- explicit `tabId: null` means All.

Bridge stores active tab in memory keyed by tenant + doc + T3 thread.

## 6. Per-tab context

`board_tab_context` returns:

```json
{
  "tabId": "tab-contracts",
  "title": "Contracts",
  "objects": [...],
  "connectors": [...],
  "codeRefs": [...],
  "tests": [...],
  "rules": [...],
  "plans": [...],
  "findings": [...],
  "stats": {"objects": 14, "connectors": 12, "codeRefs": 3},
  "crossTabEdges": [...],
  "summary": "Contracts: board types, validation, transport"
}
```

Detail levels:

- `summary`: names + counts + codeRefs; default;
- `normal`: object text + edges;
- `full`: provenance/issues/expansion.

Token budget is enforced per tab, not per board.

## 7. All context

`board_tab_context {tabId:null}` returns:

- tab summaries;
- cross-tab edges;
- global findings/rules;
- full object detail only on explicit request.

Never concatenate full tab contexts for All by default.

## 8. Plans, analysis, rules

- Plans: `[T3]` plan steps get `tabId`; plan tools default to active tab.
- Analysis: `analysis_start` defaults to active tab object ids; `analysis_diff`
  compares per tab; All analysis uses tab summaries + cross edges.
- Rules: `business_rule_list/extract/run` filter by tab blockIds by default;
  All through explicit `tabId:null`.
- Expansion: children inherit tab id; expansion cannot cross tabs silently.

## 9. UI

- top-bar tabs remain in `.board-title-pill`;
- active tab selected;
- per-tab badge with counts;
- `All` shows global overview and cross-tab edges;
- tab overview panel: objects, codeRefs, tests, rules, findings;
- tab context indicator in Analysis panel and chat;
- no full-board loading when a tab is active.

## 10. Files

- `packages/protocol/src/index.ts` - tab metadata;
- `packages/board/src/board/section-tabs.tsx` - active tab, counts;
- `packages/board/src/board/BoardApp.tsx` - active tab wiring;
- `tools/st3-skill/src/board/sections.ts` - auto cluster + split;
- `tools/st3-skill/src/board/tabs.ts` (new) - tab discovery/context;
- `tools/st3-skill/src/mcp/tools.ts` - tab tools and defaults;
- `tools/st3-skill/src/actions.ts` - active tab/context endpoints;
- `tools/st3-skill/src/analysis/run.ts` - active tab scope;
- `tools/st3-skill/src/db.ts` - tab_context table;
- tests: auto-split, context budget, tab scoping, All merge.

## 11. Phases

1. P1 tab metadata + backward-compatible discovery.
2. P2 auto-split clustering + tests.
3. P3 tab context builder + cache.
4. P4 active tab bridge/MCP contract.
5. P5 UI active tab + per-tab counts.
6. P6 scope plans/analysis/rules by tab.
7. P7 All merged summary.
8. P8 e2e: large board, active tab, no full context, All merge.

## 12. Acceptance

- auto-split creates 2-8 logical tabs with no overlap;
- no object is silently moved into the wrong tab without a confidence/override;
- MCP context for a tab is bounded and excludes other tabs;
- All returns merged summaries and cross-tab edges;
- tab-specific analysis/rules/plans do not read other tabs;
- existing boards without tab metadata still work.

- 2026-12-14 - section tabs, active-tab DB/HTTP/MCP, auto clustering, tab scoping for analysis/rules.
- 2026-12-14 - auto-split live: 14 tabs with non-overlapping sections.

- 2026-12-14 - tabs moved to logical SQLite groups; All preserves original layout; active tab fits viewport.
