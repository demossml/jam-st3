# P1 implementation plan: agent-native board experience

Status: implemented core (widgets, libraries, embed, present/follow, offline foundations)
Residual: full offline sync/conflict UI, embed edit/action bar, library palette UI, production self-host adapter.
Scope: P1 items 6-10 from `docs/competitor-analysis.md`:
1. Inline board in chat/agent UI
2. Offline / local-first / self-host
3. Structured widgets (table, mind map, timeline, sequence, wireframe)
4. Reusable libraries and domain palettes
5. Present / follow mode

Base architecture: React/ui-sdk board, Vite app, Cloudflare Worker API, D1,
Durable Objects, bridge/MCP skill, logical tabs and `doc.tabs`.

## Goals

- Make the board usable without leaving the agent/chat workflow.
- Keep boards usable offline and for sensitive self-hosted audits.
- Move beyond sticky notes to structured, data-linked widgets.
- Make domain knowledge reusable through curated libraries.
- Give teams a presenter/follow mode for reviews and AI-assisted sessions.

Non-goals for P1:
- video calls/WebRTC;
- full Miro-style plugin marketplace;
- multi-tenant enterprise SSO/SCIM (P2);
- replacing the agent-native semantic graph with freeform drawing only.

---

# 1. Inline board in chat/agent UI

## Problem
St3 already controls the board through 90 MCP tools, but the board lives in a
separate browser page. Chat users cannot see what the agent is doing without
switching context.

## Product result
An embeddable board surface that can live in T3 chat, a web page, or an iframe:

- compact read/edit canvas;
- active tab + viewport;
- live agent changes;
- Approve / Undo / Open tab actions;
- optional read-only embed.

## Architecture

### Embed route
Add app route:

```text
/embed/:docId?tab=<tabId>&mode=view|edit&token=<short-lived-token>
```

- renders the same board primitive in compact chrome mode;
- supports `view` and `edit`;
- hides share/comments/history chrome unless requested;
- reports viewport/selection/tab changes through bridge events.

### Signed embed token
New Worker endpoint:

```text
POST /api/docs/:id/embed-token
body: { tabId?, role: "viewer"|"editor", ttlSec?: number }
```

- signed HMAC/JWT-like token with `docId`, `tabId`, `role`, `exp`;
- short TTL (default 15 min, max 8 h);
- no broad account cookie required inside iframe;
- revocable by `docId`/`embedId`.

### Bridge ↔ chat protocol
Extend bridge events:

```json
{
  "type": "board.viewport",
  "docId": "...",
  "tabId": "...",
  "viewport": { "x": 0, "y": 0, "zoom": 1 },
  "selection": ["obj-1"]
}
```

Agent commands via MCP:

```text
board_ui_open { docId, tabId? }
board_ui_focus { docId, objectIds, tabId? }
board_ui_select { docId, objectIds }
board_ui_action { docId, action: "approve"|"undo", targetId? }
```

Commands are recorded in the action ledger; approvals remain human-only.

### Mini action bar
Inside embed mode:

- active tab title + count;
- `Approve` for pending high-risk approvals;
- `Undo` for undoable agent action;
- `Open full board`;
- live indicator when agent is writing.

## Phases
1. `/embed` read-only route + token endpoint.
2. viewport/tab/selection events from board to bridge.
3. mini action bar and approval/undo integration.
4. `board_ui_*` MCP commands.
5. T3/chat host integration examples.

## Acceptance
- embed opens a specific tab and centers it;
- read-only embed cannot mutate board;
- agent changes appear live;
- approval action works from embed, undo works after confirmation;
- expired/revoked token returns 401/403;
- no secrets or cookies leak into iframe logs.

---

# 2. Offline / local-first / self-host

## Problem
Cloud Worker/D1/R2 is not suitable for disconnected work and some audits need
local-only or on-prem operation.

## Product result
- PWA/offline board works without network;
- local `.jam` files open/save;
- edits queue locally and sync when online;
- optional E2EE for sensitive boards;
- documented self-host profile.

## Local storage
Use IndexedDB (not only localStorage):

```text
boards/{docId}         snapshot + rev + updatedAt
outbox/{docId}         pending mutations
assets/{docId}/{id}    images/files
settings               theme, recent docs
```

Cache:
- app shell via service worker;
- last N opened boards;
- thumbnails.

## `.jam` file format
Archive (zip) or JSON envelope:

```json
{
  "format": "jam-board",
  "version": 1,
  "exportedAt": 0,
  "docId": "...",
  "snapshot": { "doc": {}, "positions": {} },
  "assets": [{ "id": "...", "mime": "...", "path": "assets/..." }],
  "tabs": [],
  "decisions": [],
  "manifest": {}
}
```

Operations:
- `File -> Open .jam`;
- `File -> Save .jam`;
- drag-and-drop;
- optional password encryption.

## Sync protocol
Each local mutation stores:

```text
baseRev, localSeq, op, timestamp, clientId
```

When online:
1. flush outbox in order;
2. `GET snapshot` to compare rev;
3. if equal: apply with `if-match`;
4. if changed: three-way merge using base snapshot;
5. conflicts -> conflict UI: keep local / keep remote / merge per object.

Board-level merge rules:
- tabs and object order are sets with deterministic ordering;
- text/geometry conflicts are surfaced, not silently overwritten;
- deletions use tombstones while offline.

## E2EE option
Board-level encryption envelope:

```text
{ ciphertext, iv, salt, kdf: "PBKDF2-SHA256", iterations }
```

- encryption/decryption happens in browser/desktop client;
- server stores opaque snapshot and metadata needed for routing;
- search, server-side analysis and AI features are explicitly disabled on
  encrypted boards unless user provides a decrypting client bridge.

## Self-host profile
Two levels:
1. **Local/team self-host v1**: Docker Compose with app + API in local
   workerd/Miniflare-compatible profile, persistent SQLite/R2-compatible store,
   no Cloudflare account needed.
2. **Production self-host v2**: a Node/Postgres deployment adapter for API
   storage, or documented Cloudflare-compatible runtime.

Self-host checklist:
- persistent volumes for DB, objects, bridge SQLite;
- env template;
- backup/restore CLI;
- health endpoints;
- reverse proxy/TLS;
- migration command;
- update/rollback notes.

## Phases
1. IndexedDB + service worker + offline read/write.
2. local autosave/queue + reconnect sync.
3. `.jam` import/export.
4. conflict resolver UI.
5. encrypted envelope.
6. self-host compose profile + docs.

## Acceptance
- turn network off, reload board, edit, reconnect -> changes sync;
- two offline clients editing different objects merge cleanly;
- conflicting text edits show conflict UI, no silent loss;
- `.jam` export/import preserves tabs, positions, sizes, connectors, assets;
- encrypted board server cannot read content;
- self-host stack starts, healthchecks pass, backup/restore roundtrip works.

---

# 3. Structured widgets

## Problem
The board currently has sticky/rect/ellipse/diamond/text/image/section.
Complex product/engineering work needs tables, mind maps, timelines, sequence
diagrams and wireframes.

## Data model
Add a single object kind to avoid enum explosion:

```ts
type WidgetKind = "table" | "mindmap" | "timeline" | "sequence" | "wireframe";

type BoardWidget = {
  kind: "widget";
  widget: {
    type: WidgetKind;
    version: 1;
    title?: string;
    data: TableData | MindmapData | TimelineData | SequenceData | WireframeData;
  };
};
```

Keep semantic anchors/ports:

```ts
ports?: { id: string; x: number; y: number; label?: string }[];
```

Connectors can attach to widget ports. `provenance.codeRefs` remains on the
widget object.

## Widget types

### Table / dynamic table
```json
{
  "columns": [{"key":"id","label":"ID"},{"key":"title","label":"Title"}],
  "rows": [{"id":"...","cells":{"id":"AUD-001","title":"..."}}],
  "source": "manual" | { "type": "findings"|"rules"|"decisions"|"tab", "docId": "..." }
}
```
Dynamic table reads from the active context at render/sync time, read-only
unless materialized.

### Mind map
```json
{
  "root": {"id":"r","text":"Project","children":[{"id":"c1","text":"Domain"}]}
}
```
Rendered via layout engine; connectors auto-generated.

### Timeline / roadmap
```json
{
  "start": "2026-12-01",
  "end": "2027-03-31",
  "items": [{"id":"m1","title":"Pilot","start":"2026-12-15","end":"2027-01-15"}]
}
```

### Sequence diagram
```json
{
  "participants": [{"id":"u","label":"User"},{"id":"api","label":"API"}],
  "messages": [{"from":"u","to":"api","label":"POST /orders"}]
}
```

### Wireframe
```json
{
  "screen": "mobile",
  "elements": [{"type":"header","text":"Title"},{"type":"button","text":"Save"}]
}
```

## MCP/API tools
- `board_widget_create`
- `board_widget_update`
- `board_widget_get`
- `board_widget_insert_rows`
- `board_widget_set_source`
- `board_widget_export` (markdown/csv/mermaid)

## Rendering
- React board object renderer dispatches by `widget.type`;
- geometry sizes update from content or explicit resize;
- double-click opens widget editor;
- agent operates semantically through MCP, not raw coordinates.

## Phases
1. protocol/model/schema + table widget.
2. mind map + timeline.
3. sequence + wireframe.
4. dynamic tables from findings/rules/decisions.
5. templates and report export integration.

## Acceptance
- all widget types survive save/load/version restore;
- MCP create/update round trips with stable IDs;
- dynamic table updates when source findings/rules change;
- report export includes tables/timelines/mind maps in readable text/markdown;
- no regression in existing object rendering/connectors.

---

# 4. Reusable libraries and domain palettes

## Problem
Teams repeatedly reconstruct domain blocks, codeRef templates and audit patterns.
Excalidraw/Miro libraries show the value of reusable shape packs.

## Data model
Library manifest:

```json
{
  "id": "kotlin-android",
  "version": 1,
  "title": "Kotlin / Android",
  "category": "code",
  "items": [
    {
      "id": "apk-flow",
      "title": "APK flow",
      "tags": ["kotlin", "android"],
      "objects": [],
      "connectors": [],
      "placeholders": []
    }
  ]
}
```

Library items preserve:
- `provenance.codeRefs`;
- object kinds/styles;
- relative geometry;
- semantic tags;
- optional template variables.

## Built-in packs (curated)
- Kotlin/Android;
- TypeScript/backend;
- API/DB/queue;
- Security/audit;
- Business logic/RULE-INVARIANT;
- Incident/postmortem;
- Receiving -> write-off.

## Storage
- `libraries/builtin/*.json` in package;
- project `.st3/libraries/*.json`;
- user library in bridge/local storage or API.

## MCP/API
- `library_list`
- `library_get`
- `library_insert` (into active tab/canvas)
- `library_create_from_selection` (save selected objects as an item)
- `library_delete` (user/project library only)

UI:
- palette panel on left/right;
- search by title/tag/domain;
- drag/drop or click to insert;
- recent/pinned packs;
- save selection to library.

## Rules
- no executable code inside library items;
- max object/connector limits;
- IDs regenerated on insert;
- image/assets referenced via safe asset IDs;
- preserve codeRefs and provenance;
- library item versioning and dedupe.

## Phases
1. schema + built-in library pack loader.
2. insert engine with ID remap/geometry offsets.
3. palette UI + search.
4. create-from-selection + project libraries.
5. 5 domain packs and tests.

## Acceptance
- inserting a library item never mutates source items;
- all IDs unique and connectors remapped;
- codeRefs preserved;
- project libraries persist and reload;
- search finds items by tag/title/codeRef;
- invalid/oversized library rejected with diagnostics.

---

# 5. Present / follow mode

## Problem
During reviews and workshops users need to focus everyone on one tab,
viewport, selection or block, like Miro/Mural presentation tools and tldraw
user following.

## Product result
- presenter mode per tab;
- follow user/agent;
- spotlight block;
- hide chrome;
- viewport sync;
- optional laser pointer.

## State model
Per-client presence already exists. Add presenter session:

```ts
type PresentSession = {
  id: string;
  docId: string;
  tabId: string;
  presenterId: string;
  presenterName: string;
  mode: "presenter" | "follow-agent";
  spotlightObjectIds: string[];
  viewport?: { x: number; y: number; zoom: number };
  startedAt: number;
  expiresAt: number;
};
```

Persist active presenter in bridge SQLite or Durable Object presence metadata
(short-lived, not in board snapshot).

## Events/API
Bridge/WS events:
- `present.start`
- `present.stop`
- `present.viewport`
- `present.spotlight`
- `present.follow`

HTTP:
- `POST /st3/present/start`
- `POST /st3/present/stop`
- `POST /st3/present/viewport`
- `POST /st3/present/spotlight`

MCP:
- `board_present_start { docId, tabId? }`
- `board_present_stop { docId }`
- `board_present_focus { docId, objectIds }`
- `board_follow { target: "agent"|"user", userId? }`

## UI
- Present button in top bar;
- presenter bar: next/prev tab, spotlight, stop;
- followers see "Following <name>" banner and can leave follow;
- hide chrome mode with Esc to exit;
- spotlight dims non-selected objects;
- agent actions can auto-start follow if presenter mode active.

## Permissions
- viewer can follow/present? Presenter should require editor/owner or
  explicit allow-viewer-present setting; default owner/editor.
- follow is client preference, not board mutation;
- spotlight/viewport events do not change snapshot/rev.

## Phases
1. viewport presence events + follow current user.
2. presenter session + hide chrome.
3. spotlight + presenter bar.
4. MCP present/follow commands.
5. tests/evals and UX polish.

## Acceptance
- presenter viewport syncs within <200 ms local;
- follower can disconnect follow without affecting presenter;
- spotlight restores exactly previous state on stop;
- present session expires on disconnect/timeout;
- no board rev changes from present actions.

---

# Cross-cutting architecture

## Protocol/model changes
- new object kind `widget` + widget schemas;
- library manifests;
- `.jam` envelope format;
- present event types;
- embed token claims.

## Security
- embed tokens short-lived and scoped;
- E2EE optional, clear warnings about disabled server features;
- library/widget data validated and size-limited;
- no arbitrary JS in widgets/libraries;
- self-host secrets in env, never repo;
- presenter commands require role checks.

## Action ledger
- `board_widget_*`, `library_insert`, `board_ui_open/focus` recorded;
- present actions are ephemeral and excluded from undo unless they mutate doc.

## Context
- widgets included in tab context with semantic summaries;
- tables can expose rows as structured context;
- libraries include codeRefs/tags for semantic matching.

## Tests/evals
- protocol round-trip tests for widget/model/file format;
- MCP tests for widget/library/present tools;
- UI component tests and browser smoke for embed/present;
- offline sync tests with simulated network loss;
- security tests for embed tokens, E2EE envelope and widget validation.

---

# Implementation order

1. Protocol foundations: widgets + library format + `.jam` envelope.
2. Widget renderer/editor: table, mind map, timeline, sequence, wireframe.
3. Library loader + built-in packs + insert engine.
4. Embed route + signed token + live bridge events + mini action bar.
5. Present/follow events + UI + MCP commands.
6. Offline IndexedDB/outbox/sync.
7. `.jam` import/export + conflict UI.
8. E2EE envelope.
9. Self-host compose profile and docs.
10. Evals, browser smoke, performance/security review.

## Milestones

### M1 — Structured board (2-3 weeks)
Widgets + libraries + built-in packs + tests.

### M2 — Live agent surface (1-2 weeks)
Embed board + signed tokens + live viewport/focus + approval/undo bar + present/follow.

### M3 — Local-first (2-4 weeks)
IndexedDB offline + sync/outbox + `.jam` files + conflicts.

### M4 — Sensitive/self-host (2-4 weeks)
E2EE envelope + self-host profile + backup/restore + docs.

## Definition of done for P1
- all 5 P1 features implemented end-to-end;
- existing boards and versions preserved;
- typecheck/test/build pass;
- browser smoke: embed, present/follow, widgets, library insert;
- offline smoke: edit offline -> reconnect -> no data loss;
- security review of embed tokens, E2EE and self-host config;
- docs/README/agent instructions/plan manifests updated.
