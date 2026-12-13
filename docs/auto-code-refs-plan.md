# Auto codeRefs resolution plan

Status: proposed  
Repo: `jam-st3`  
Problem: “Разложить по коду” requires explicit `provenance.codeRefs`. Most blocks do not have them, so the bridge returns:

```json
400 {"error":"codeRefs missing"}
```

Goal: resolve a block to code symbols by its text, with review for ambiguity, cache the result, and make repeated “Разложить по коду” fast.

Legend: `[x]` done, `[~]` partial, `[ ]` pending.

---

## 0. Current state

- [x] Code index exists: `tools/st3-skill/src/expand/code-index.ts`.
- [x] Code index extracts classes/functions/methods, start/end lines and statements.
- [x] `/st3/expand` level 2 uses explicit `codeRefs`.
- [x] L1 logical expansion creates a draft placeholder and branch.
- [x] Code map panel displays files/symbols/statements.
- [ ] No block on the current board has `codeRefs` (verified: 0).
- [ ] No symbol search by block text.
- [ ] No auto-resolution cache.
- [ ] No candidate chooser for ambiguous names.

Current failure example:

```text
block: BoardConflictError
codeRefs: null
POST /st3/expand { level: 2 }
-> 400 codeRefs missing
```

Expected after this plan:

```text
block: BoardConflictError
-> resolve to tools/st3-skill/src/board/errors.ts#BoardConflictError
-> expand code L2
```

---

## 1. Target behavior

1. User right-clicks a block and chooses “Разложить по коду”.
2. If the block has explicit `codeRefs`, use them (current behavior).
3. If not, the bridge searches code symbols by block text.
4. Exactly one high-confidence match -> start expansion immediately.
5. Several plausible matches -> return candidates; UI asks the user to choose.
6. No match -> visible error with a short explanation, no invented children.
7. A confirmed resolution is cached and reused.
8. Repeated expansion is near-instant.
9. Auto-resolution never crosses tenant/codeRoots boundaries.
10. Auto-resolution never writes code; it only maps a block to code symbols.

---

## 2. Symbol index

### 2.1 Build a searchable index

- [x] Add `searchSymbols` to `src/expand/code-index.ts`.
- [x] Scan files under `ST3_CODE_ROOTS`.
- [ ] Only `.ts`, `.tsx`, `.js`, `.jsx` for v1.
- [ ] Exclude `node_modules`, `dist`, `.git`, `.wrangler`.

Types:

```ts
type ICodeCandidate = {
  codeRef: string;      // "src/board/errors.ts#BoardConflictError"
  file: string;         // absolute or root-relative file
  symbol: string;       // "BoardConflictError"
  kind: "class" | "function" | "method";
  startLine: number;
  endLine: number;
  score: number;
  reason: "exact" | "normalized" | "substring" | "token";
};
```

File:

```ts
// src/expand/code-index.ts
export const searchSymbols = (
  roots: string[],
  query: string,
  limit = 5,
): ICodeCandidate[]
```

Implementation strategy:

- Walk roots with `fs.readdirSync(..., { withFileTypes: true })`;
- skip excluded directories;
- read each file, call `indexTypeScript`;
- collect symbols;
- score against normalized block text;
- return top `limit`.

### 2.2 Normalization

- [x] Normalize block text: trim, lowercase for comparison, remove punctuation.
- [ ] Remove prefixes like `retry:` / `readSnapshot:` when matching.
- [x] Split camelCase and snake_case.
- [ ] Ignore generic words: `get`, `set`, `read`, `write`, `api`, `board`, `block`, `error`, `snapshot` only when they are the whole query; do not ignore if they are the only token.

Example:

```ts
normalize("readSnapshot: GET /snapshot") -> "readsnapshot get snapshot"
symbolTokens("readSnapshot") -> ["read", "snapshot"]
```

### 2.3 Scoring

- exact symbol name: 100
- case-insensitive exact: 90
- normalized equality: 80
- symbol contains query: 60
- query contains symbol: 50
- token overlap: 30 + 5 per shared token
- method of matching class: +5
- test files: -10 unless query contains `test`

Acceptance:

- `BoardConflictError` resolves to `errors.ts#BoardConflictError`;
- `readSnapshot` resolves to the method, not the whole file;
- ambiguous names return multiple candidates, not the first silently.

### 2.4 Performance

- [ ] Cache file indexes by path + mtime/hash in SQLite (not implemented; scan on demand).
- [ ] Limit scan to roots and extensions.
- [ ] Abort/limit at e.g. 5,000 files.
- [ ] Search should be incremental; do not reparse unchanged files.

SQLite table:

```sql
CREATE TABLE IF NOT EXISTS code_files (
  path TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
```

Acceptance:

- first scan of this repo completes in a reasonable time;
- second scan uses cache;
- search does not block the HTTP response for more than the configured budget.

---

## 3. Resolution API

### 3.1 Resolve endpoint

```text
POST /st3/code-resolve
body: { docId, parentId, query? }
returns: {
  candidates: ICodeCandidate[],
  query: string,
  cached: boolean
}
```

Rules:

- `query` defaults to block.text;
- tenant `docId` must be in `allowedDocs`;
- no candidates -> 200 with `candidates: []` and a clear UI message;
- more than one high-confidence candidate -> return all, do not pick silently.

File: `tools/st3-skill/src/actions.ts`.

### 3.2 Expand-by-code integration

Change `/st3/expand` level 2:

```ts
const refs = parent.provenance?.codeRefs ?? [];
const resolved = refs.length > 0
  ? refs
  : await resolveCodeRefs(deps, parentId, parent.text);
if (resolved.candidates.length === 0) {
  throw new ActionError(400, "код для этого блока не найден");
}
if (resolved.candidates.length > 1) {
  return json(response, 409, {
    error: "ambiguous_code_refs",
    candidates: resolved.candidates,
  });
}
```

- [x] If exactly one candidate -> use its `codeRef`.
- [x] Multiple -> 409 with candidates; UI asks which one to use (prompt chooser).
- [ ] If body has `codeRef` explicit -> use it without search.
- [ ] Confirmed `codeRef` is not persisted to provenance yet.

Important: do not write `codeRefs` silently on a weak match.

### 3.3 Cache resolution

- [x] In-memory cache keyed by codeRoots + query (5 min); persistent SQLite cache remains.
- [ ] Store chosen `codeRef` and score.
- [ ] Invalidate when block text changes or code file hash changes.
- [x] Cache lookup happens before filesystem scan.

SQLite:

```sql
CREATE TABLE IF NOT EXISTS code_resolutions (
  doc_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  text_hash TEXT NOT NULL,
  code_ref TEXT NOT NULL,
  score INTEGER NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (doc_id, parent_id, text_hash)
);
```

Acceptance:

- second click on the same block is fast;
- editing block text invalidates cache;
- changing the matched file hash invalidates or warns stale.

---

## 4. UI behavior

### 4.1 Menu

- [x] “Разложить по коду” item exists.
- [ ] On no `codeRefs`, show state `Ищу код…` immediately.
- [ ] Parent block pulses while resolving.
- [ ] One candidate -> proceed to draft expansion.
- [ ] Multiple candidates -> show chooser.
- [ ] None -> show `Код для блока не найден` with `codeRefs` hint.

### 4.2 Candidate chooser

Component in `packages/board/src/board/expand-ui.tsx`:

```tsx
type ICodeChoice = {
  codeRef: string;
  symbol: string;
  kind: string;
  startLine: number;
  endLine: number;
  score: number;
};

export function CodeRefChooser({
  candidates,
  onPick,
  onClose,
}: {
  candidates: ICodeChoice[];
  onPick: (candidate: ICodeChoice) => void;
  onClose: () => void;
}) {
  // modal list: symbol, kind, file:lines, score
}
```

Flow:

1. click “Разложить по коду”;
2. `POST /st3/code-resolve`;
3. if one -> continue;
4. if several -> chooser;
5. choose -> call `/st3/expand` with `codeRef`;
6. after confirmed expansion, optionally persist `provenance.codeRefs`.

Acceptance:

- user can see which symbol will be expanded before children are created;
- ambiguous names never auto-pick the first;
- chooser has Russian labels and a close action.

### 4.3 Code map link

- [ ] In chooser, add “Открыть карту кода” to inspect the file before choosing.
- [ ] After choice, show `codeRef` in the expansion status.

---

## 5. MCP/agent tools

Add:

```text
board_code_resolve {docId, parentId, query?}
```

Behavior:

- returns candidates without writing;
- agent may ask the user which candidate to use;
- agent must not guess when ambiguous.

- [x] `board_code_resolve` schema/handler added.
- [x] `board_code_resolve` handler added.
- [x] Added to tool list tests.

Agent prompt:

```text
[St3 code resolve]
Block: <text>
If exactly one candidate, expand it.
If several, ask the user to choose; do not guess.
If none, report that codeRefs are missing.
```

---

## 6. Tenant/security

- [ ] Resolve only inside `ST3_CODE_ROOTS` for this tenant.
- [ ] Reject paths outside roots.
- [ ] Reject symlink escapes.
- [ ] Do not read secrets/env files into candidates.
- [ ] Do not send full source in the candidate list; only symbol metadata.
- [ ] `docId` must be in `allowedDocs`.

Acceptance:

- another project's files cannot be resolved;
- absolute path outside roots returns 403;
- no source code is leaked in error messages.

---

## 7. Tests

### Unit

- [ ] normalize `readSnapshot: GET /snapshot` correctly;
- [ ] exact class match;
- [ ] method match;
- [ ] token match;
- [ ] ambiguous results >1;
- [ ] no result;
- [ ] score ordering.

### API

- [x] `/st3/code-resolve` returns candidates;
- [~] `/st3/expand` level2 auto-resolves unique candidates; ambiguous returns 409.
- [ ] ambiguous returns 409 with candidates;
- [ ] none returns 400;
- [ ] explicit `codeRef` overrides search;
- [ ] tenant guard.

### UI

- [ ] “Разложить по коду” shows resolving state;
- [ ] single candidate expands;
- [ ] chooser appears for multiple;
- [ ] no-match error is visible;
- [ ] second click is fast/cached.

### Full gate

- [ ] `pnpm --filter @uikit/board typecheck`
- [ ] `pnpm --filter @uikit/board test`
- [ ] skill typecheck
- [ ] skill vitest
- [ ] skill build
- [ ] lint
- [ ] browser check on a real block.

---

## 8. Rollout order

1. Symbol search + normalization + scoring.
2. `/st3/code-resolve`.
3. `/st3/expand` auto-resolution for unique candidate.
4. UI resolving state + no-match error.
5. Candidate chooser.
6. Cache table + invalidation.
7. MCP `board_code_resolve`.
8. Tests and live verification.

---

## 9. Acceptance criteria

- `BoardConflictError` resolves without manual `codeRefs`.
- `readSnapshot` resolves to the method, not a random file.
- Ambiguous query shows candidates and never auto-picks.
- No-match is clear and creates no children.
- A confirmed resolution is reused and fast.
- Explicit `codeRefs` always win.
- Tenant boundaries hold.
- No code is written by the resolver.

---

## 10. Risks

- Common names (`read`, `write`, `get`) produce false positives -> require review for low confidence.
- Large repos make first scan slow -> cache and limits.
- Symbol index can be stale -> invalidate by file hash.
- Auto-writing `codeRefs` can be wrong -> only persist after confirmation.
- Tests may be indexed as production symbols -> lower test-file score.
- Multiple monorepo packages can define the same symbol -> candidates must include file context.

---

## 11. Execution log

- 2026-12-13 — symbol search, code-resolve endpoint, expand integration, MCP tool, tests — pending commit
- 2026-12-13 — arrow functions in index, in-memory resolve cache, UI candidate prompt — pending commit
