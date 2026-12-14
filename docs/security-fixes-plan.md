# Security fixes plan — audit AUD-001..AUD-008

Status: in progress

Goal: close confirmed and high-risk findings from the jam-st3 security audit
without losing existing boards, versions, bridge SQLite data or changing the
other projects.

## Findings

### AUD-001 — default share role = editor
Status: todo
- Change new documents to `share_role = private` by default.
- Keep existing documents intact; add explicit migration/repair path and tests.
- Verify every API/WS/asset/preview access path uses role checks.
- Add owner/viewer/private access tests.

### AUD-002 — stored XSS through remote snapshot HTML
Status: todo
- Add a strict safe-HTML validator at protocol/API/DocDO boundary.
- Sanitize HTML on every client ingress: initial cloud load, WebSocket remote
  snapshot, version restore.
- Never trust `object.html` for `dangerouslySetInnerHTML` without client
  sanitization.
- Add payload tests: script, event handlers, javascript:, svg/iframe/object.

### AUD-003 — preview proxy token origin escape
Status: todo
- Reject authority-relative (`//`, `///`), backslash, absolute and
  percent-encoded origin changes before building target URL.
- Enforce target.origin === sprite.origin after URL construction.
- Never forward Authorization to another origin.
- Add URL corpus tests without real SPRITE_TOKEN.

### AUD-004 — Hono advisory
Status: todo
- Update Hono to patched version (>=4.13.27), refresh lockfile.
- Run API tests/typecheck/build.
- Document advisory applicability if runtime PoC is unavailable.

### AUD-005 — non-atomic WebAuthn challenge consume
Status: todo
- Consume challenge atomically with DELETE RETURNING / transaction.
- Add concurrent replay test for challenge store.
- Verify login/register failure paths do not create sessions.

### AUD-006 — unbounded comments + O(n²)
Status: todo
- Bound comment feed with limit/pagination.
- Replace rows.find per thread with Map lookup.
- Add query/benchmark test for many threads/messages.

### AUD-007 — test runner not sandboxed
Status: todo
- Never use shell:true for repository commands.
- Parse legacy command safely and reject shell metacharacters.
- Strip secret-like environment variables; pass only allowlisted env.
- Document OS/network sandbox as required outer boundary.
- Add command/env tests.

### AUD-008 — remote fetch has no timeout
Status: todo
- Add AbortController timeout per hop and total deadline.
- Abort response body on redirect/error.
- Add hanging-fetch and redirect timeout tests.

## Verification
- Targeted tests for each finding.
- `pnpm typecheck`, `pnpm test`, `pnpm build`.
- API/UI smoke for auth/share, snapshot restore, proxy path rejection.
- No changes to sixth-cup / evotor-app.
- Preserve existing local boards and bridge data.


## Execution status

- [x] AUD-001: new docs are ``private`` via insert + migration trigger.
- [x] AUD-002: remote snapshots sanitized client-side; unsafe HTML rejected by protocol Zod.
- [x] AUD-003: preview path validation and same-origin enforcement before sprite fetch.
- [x] AUD-004: Hono updated from 4.13.23 to 4.13.27; lockfile updated.
- [x] AUD-005: WebAuthn challenge consume uses one DELETE ... RETURNING.
- [x] AUD-006: comments LIMIT (default 200, max 500) and O(n) readAt map.
- [x] AUD-007: test runner uses argv without shell, rejects shell metacharacters, filters env.
- [x] AUD-008: remote image fetch has abort/timeout with per-hop/overall deadline.
- Verification: `pnpm typecheck` (7/7), `pnpm test` (API 71, protocol 22, board 196), `pnpm build` (10/10), skill 241 passed / 9 skipped.
- Added regression tests: private default SQLite trigger, safe rich HTML, preview origin/path validation, WebAuthn DELETE RETURNING, remote fetch timeout, safe test command parsing.

Residual note: AUD-007 still does not provide an OS-level sandbox; worktree isolation and argv/env hardening reduce command-injection and secret exposure but are not a container boundary.
