# Audit remediation plan v2: P1 + integrations, target 10/10

Status: proposed
Scope: all findings 1-30 from the second audit of commit `ca0352e`
(P1 implementation + fixes + native integrations).

Goal: close every high/medium defect, add regression tests for every fixed
behavior, prove offline/embed/present/integration flows end-to-end, and make
security/authorization fail closed.

## Definition of 10/10

A finding is closed only when all are true:

- code fixed in the owning layer (API / board / app / skill);
- regression test reproduces the original bug and passes after fix;
- no unrelated test regressions;
- migration/rollback considered for DB/state changes;
- docs and agent instructions updated;
- remediation registry entry is `verified` only with test/command evidence;
- a final re-audit cannot reproduce the finding.

No item may be marked `fixed` while it is `partial`, has no test, or relies on
client-supplied authorization data.

---

# Workstream A: Present / follow security and UX

## A1. Presenter control token + authorization (audit #1, #2)

### Problem
- Present UI Stop sends only `{docId}`; server requires matching `presenterId`
  and returns 403 for agent sessions. UI clears state before request succeeds.
- `presenterId` is client-supplied and spoofable; no document role check.

### Design
- Add to `present_sessions`:
  - `presenter_id` (persisted separately from session JSON);
  - `presenter_token_hash TEXT NOT NULL`;
  - `revoked_at INTEGER`;
  - `presenter_role TEXT NOT NULL` (`owner|editor`).
- `POST /st3/present/start`:
  - requires a caller with document role owner/editor;
  - generates random 32-byte `presenterToken` (base64url), stores only hash;
  - returns token once to starter; events/UI/GET never include it;
  - validates `tabId` exists in board snapshot or current active tab.
- `POST /st3/present/viewport`, `/spotlight`, `/follow`:
  - require `presenterToken` in `X-St3-Presenter-Token` or body;
  - verify hash + not revoked + not expired;
  - reject invalid/foreign token with 403.
- `POST /st3/present/stop`:
  - allowed by valid presenter token OR authenticated doc owner/editor;
  - UI sends its stored presenter token when it started the session;
  - for agent-owned sessions UI shows "Stop (owner/editor)" and calls the
    owner/editor path through bridge auth.
- `present.ts` functions accept presenterToken; never serialize it in SSE or
  public session JSON.
- MCP:
  - `board_present_start` returns token in tool result only for the caller;
  - `board_present_stop/focus` accept token via tool context or explicit arg;
  - `board_present_focus` validates objectIds exist and belong to active tab.
- UI:
  - `setPresentSession(null)` only after successful stop;
  - on 403 keep bar, show error;
  - present bar shows "Stop failed: presenter token required" when applicable.

### Tests
- UI/API: agent-started session can be stopped by owner/editor; UI Stop works
  after fix; stale/foreign token rejected; tabId invalid rejected.
- Present focus rejects foreign/nonexistent objectIds.
- Event payload never contains token; token is not persisted plaintext.
- E2E: start via API -> SSE arrives -> viewport/spotlight apply -> stop by UI.

## A2. Present follow/reconnect polish (audit #2, #25)

- `present.follow` carries explicit target; UI only follows matching target.
- Reconnect: GET `/st3/present` on mount restores session; poll fallback if SSE
  disconnected.
- `board_present_start` stores presenterToken in UI only when UI starts session.
- Clear stale sessions on doc deletion / expired TTL (scheduled cleanup).

## A3. Present consistency tests
- Multiple presenter conflict: second presenter cannot hijack without owner
  stop; session expiry; reload during active session; drawer show/hide.

---

# Workstream B: Native integrations security and reliability

## B1. Config secret encryption (audit #6)

### Problem
`config_json` stores webhook URLs/secrets/access tokens plaintext.

### Design
- Split connection storage:
  - `config_json` = public, non-secret config (repo/project/site/channel name);
  - `encrypted_config` = AES-GCM encrypted JSON for secret-like keys
    (`webhookUrl`, `webhookSecret`, `signingSecret`, `token`, `accessToken`,
    `privateKey`, `clientSecret`);
- migration `0019_integration_config_secrets.sql`:
  - add `encrypted_config TEXT NOT NULL DEFAULT ''`;
  - existing connections: encrypt secret keys with
    `INTEGRATION_ENCRYPTION_KEY`, remove them from `config_json`;
- API public projection never returns decrypted config, only `configuredSecrets`
  booleans and masked preview;
- adapter receives merged decrypted config server-side only;
- logs/events mask `webhookUrl` and all secret fields;
- rotation runbook for `INTEGRATION_ENCRYPTION_KEY`.

### Tests
- connect webhook/token stores no secret in `config_json`;
- DB inspection test proves secrets absent plaintext;
- public connection response masks secret names and webhook path;
- migration test on legacy row encrypts + removes plaintext.

## B2. Webhook authentication fail-closed (audit #3)

- Notion: verify `X-Notion-Signature` HMAC-SHA256 over raw body with
  `verificationToken`/`signingSecret`; missing secret => `false` (401).
- Teams: require configured `webhookSecret` or `securityToken`; missing => false.
- Jira/Confluence/GitHub/GitLab/Linear/Slack: keep signature checks, add tests
  for missing secret, wrong signature, replay timestamp.
- Webhook route:
  - max body 1 MB;
  - require JSON content type where applicable;
  - reject malformed JSON with 400;
  - replay protection table `integration_webhook_deliveries` keyed by
    provider + deliveryId + signature timestamp; 5 min window;
  - no stack traces in response.

### Tests
- forged Notion/Teams request gets 401 and no mapping change;
- valid signature accepted; replay rejected; oversized body 413;
- webhook route requires no auth session but fails closed without secret.

## B3. Integration event delivery lifecycle + retry worker (audit #4)

### Problem
Events stay `pending` forever; retry only toggles status.

### Design
- `integration_events` fields:
  - `status`: `pending|processing|done|failed|dead`;
  - `locked_at`, `locked_by`, `attempts`, `next_attempt_at`, `last_error`,
    `delivered_at`;
- `deliverIntegrationEvent(env, eventId)`:
  - claim with atomic UPDATE `pending -> processing`;
  - perform provider action (issue create/update, notify, publish page);
  - success -> `done` + external id/url stored in payload result;
  - retryable failure -> `pending` with exponential backoff;
  - permanent failure or attempts>=5 -> `failed/dead`.
- Add Worker `scheduled` handler (`packages/api/src/index.ts` export
  `scheduled`) processing due events in batches.
- Routes:
  - create-issue/notify/publish enqueue event first, then `deliver` inline or
    return `202 accepted` with eventId; duplicate requests use idempotency;
  - `/events/:id/retry` resets `dead/failed -> pending` and calls deliver;
  - `/events` supports status filters and pagination.
- Tests:
  - mock adapter success -> done; transient -> retry with backoff; permanent ->
    dead; retry actually calls adapter; no duplicate after done.
  - worker batch processes due events and leaves future ones.

## B4. Idempotency before external side effects (audit #5)

- Add `integration_idempotency` table:
  `(owner_id, connection_id, operation, key)` unique, request_hash, status,
  response_json, event_id, created_at, expires_at.
- `create-issue`, `notify`, `publish-report`, `sync-issue`:
  1. begin transaction/insert idempotency row `processing`;
  2. reject mismatched request hash with 409;
  3. enqueue + deliver;
  4. store response and mark `done`;
  5. duplicate key returns stored response with `replayed: true`.
- TTL cleanup for idempotency rows (7 days).
- Tests: concurrent same key creates one external issue; different payload with
  same key returns 409; retry after timeout returns same result; all providers
  covered by adapter mock.

## B5. Integration report All objects + CLI token (audit #9, #22)

- `buildTabReport`:
  - for `tabId === null` use full snapshot order/objects/connectors (not
    `tabContext` All scoped objects);
  - include tab summaries + cross-tab edges + object list;
  - add test comparing report All object count to snapshot.
- CLI:
  - split `--jam-token` (API auth) from `--provider-token` (connection token);
  - document flags in `st3 integrations --help`;
  - fail if only provider token provided for Jam auth;
  - test both flags and env fallback.

## B6. Integration mapping uniqueness/races + body limits
- unique index on
  `(owner_id, connection_id, local_type, local_id, external_id)`.
- `saveMapping` does upsert; concurrent test / SQLite unique conflict.
- webhook route body limit (see B2).
- connection status check before adapter calls (disabled/error -> 409).
- `publicConnection` hides all secret config fields.

## B7. Provider adapter contract tests
- Table-driven tests for all 9 providers:
  - create issue/page/notify request URL, method, headers, body, secret masking;
  - webhook verify/parse for missing/wrong/valid signature;
  - update/sync behavior;
  - error mapping (401/429/5xx).
- Add mock HTTP server or injected `fetch` per adapter.

---

# Workstream C: Offline / local-first / self-host

## C1. Error classification in offline wrapper (audit #7)

### Problem
`board-cloud.save` catches all errors and queues offline.

### Design
Create `OfflineError` / `PermanentSyncError`:
- offline queue only for:
  - `navigator.onLine === false`;
  - network TypeError / fetch rejection;
  - 5xx / 429 with Retry-After / timeout.
- never queue:
  - 400/401/403/404/409/413/422;
  - auth/session errors;
  - validation errors.
- On permanent error:
  - return/reject with error to UI;
  - show visible banner;
  - do not enqueue outbox;
  - keep current local state but mark `unsynced` only on user action.
- Save returns `{rev, queued}` or in current IBoardCloud contract:
  - add optional `saveResult`/error event; UI status shows `offline queued` vs
    `save failed`.
- Unit tests: each status class; network vs 409; outbox not written for 4xx.

## C2. Outbox chain + conflict resolution (audit #8)

### Design
- Store outbox entries as `{docId, baseRev, snapshot, localSeq, createdAt}`;
- On flush:
  - coalesce all pending snapshots for a doc to the latest snapshot and base
    rev;
  - attempt save with latest server rev;
  - on 409:
    - fetch server snapshot;
    - run three-way merge using last common base snapshot (store
      `baseSnapshot` per outbox chain);
    - if conflict remains, create `offline_conflicts` record and surface
      conflict UI;
    - never silently overwrite.
- Conflict UI:
  - banner: "Offline changes conflict with server";
  - options: Keep local / Keep server / Download both / Retry;
  - show conflicting object IDs/titles;
  - after resolution, clear outbox and save merged snapshot.
- Offline store:
  - `baseSnapshot` saved at first offline mutation;
  - `listOfflineOutbox` ordered;
  - `clearOutboxForDoc` transactional;
  - handle `tx.onabort`, `tx.onerror`, `versionchange`, quota errors.
- Tests:
  - 3 offline mutations -> one coalesced save, outbox empty;
  - 409 triggers merge/conflict UI state, not infinite cache return;
  - local-only change merges with remote unrelated change;
  - same-object conflicting change preserved in conflict UI.

## C3. `.jam` import/export safety (audit #18, #19)

- Export:
  - embed inline data-url assets as now;
  - include `baseRev`, `schemaVersion`, `docId`, `title`, `exportedAt`, checksum;
  - optional zip container for non-data external assets.
- Import:
  - validate positions for every order id, sizes, connectors, tabs;
  - default action: create a new board/document (preserve current board);
  - replace-current only with explicit destructive confirm and auto-version
    backup;
  - if `docId` differs, prompt/route to new doc;
  - show warnings for unsupported external assets.
- UI:
  - Import -> "New board" default; "Replace current" secondary confirm;
  - Export includes checksum; status toast.
- Tests:
  - import doesn't overwrite current snapshot;
  - malformed missing position/connector rejected;
  - replace path creates backup version.

## C4. Offline UI + PWA completeness (audit #20, #29)

- PWA manifest:
  - `name`, `short_name`, `start_url: /board`, `display: standalone`,
    `theme_color`, `background_color`;
  - icons 192/512 PNG + maskable; favicon fallback.
- Service worker:
  - versioned cache per build;
  - cache app shell + offline fallback;
  - skip `/api` except explicitly cached embed; no stale auth;
  - update notification + skipWaiting flow.
- Offline banner:
  - `navigator.onLine` + cloud state: "Offline — changes queued locally";
  - conflict banner state;
  - retry button.
- Tests:
  - offline snapshot load/save using fake IndexedDB;
  - SW install/activate/fetch tests (unit with mocked caches);
  - manifest validation (icons dimensions).
- E2E (Playwright):
  - load board online -> go offline -> edit -> reload -> edit persists from
    IndexedDB -> reconnect -> flush -> server matches;
  - 409 conflict shows conflict UI and does not lose local edit.

## C5. Self-host production/pilot profile (audit #21)

- Compose:
  - `st3` service builds app + API; not mount host `node_modules`:
    use named volumes or ignore `node_modules` with docker build stage;
  - build stage installs dependencies in image; runtime only dist assets;
  - `.dev.vars`/secrets via env;
  - volume for D1/R2 + bridge SQLite;
  - include optional `bridge` service (node dist/bridge) with config mount,
    or explicitly document bridge as external service required for MCP/SSE;
  - healthchecks + `depends_on` (api after app build; bridge after API);
  - `docker compose config`/smoke script in CI.
- Docs:
  - distinguish `pilot (local/team)` vs `production` (managed D1/R2/DO);
  - list required secrets: `SESSION_SECRET`, `INTEGRATION_ENCRYPTION_KEY`,
    provider client IDs/secrets, bridge T3 credentials;
  - backup/restore commands.

---

# Workstream D: Embed

## D1. Embed page tab state + scale (audit #10, #25)

- Preserve user-selected tab on refresh/polling:
  - `activeTab` initialized once from token/query;
  - subsequent load only updates data, not activeTab unless active tab no longer
    exists.
- Scale computed from active tab bounds only; update on resize.
- Token tab-scoped: snapshot only contains that tab, tabs UI only selected tab
  (or All if token not tab-scoped).
- Embed route verifies `body.docId === route docId`.

## D2. Embed action bar (audit #19)

- Add compact action bar to `/embed/:docId`:
  - Approve/Deny pending approvals for doc (if embed token role editor or
    owner);
  - Undo last agent action (if allowed);
  - Open tab in full board.
- Embed token needs permissions:
  - `capabilities: ["view", "approve", "undo"]` stored in token/DB;
  - bootstrap endpoint checks capabilities; approval/undo calls use
    embed token, not bridge global endpoints.
- Token revoke UI + expiry ms consistency (audit #24).
- Tests:
  - embed viewer token cannot approve/undo;
  - editor token can approve/undo; action updates board/UI;
  - tab selection persists across polling.

---

# Workstream E: Widgets and libraries

## E1. Widget ports in MCP contract + connector support (audit #11, #16)

- Add `ports` to `board_widget_create`/`board_widget_update` inputSchema with
  item schema `{id,x,y,label?}` normalized 0..1 or pixel with documented unit.
- Extend connector endpoints:
  - `from: { objectId, side, portId? }`
  - `to: { objectId, side, portId? }`
  - protocol model/board-wire/board.ts routing uses port coordinates if set;
  - UI port dots become connectable anchors;
  - tests: create widget with ports, connect port -> port, render/route.
- Migrate existing snapshots lacking ports unchanged.

## E2. Widget editor (audit #17)

- Replace `window.prompt` with modal/side-panel:
  - table: editable columns/rows grid;
  - mindmap: tree editor with add/remove child;
  - timeline: item date/title editor;
  - sequence: participants/messages;
  - wireframe: element list.
- Validate on save against protocol widget schema; cancel preserves original.
- Undo/redo participation via action ledger; tests for each widget type,
  invalid data rejection, undo.

## E3. Dynamic source correctness (audit #15, #27, #28)

- `setWidgetSource`:
  - only `table` allowed; reject others with `widget_source_requires_table`;
  - `decisions` root from explicit context/project root, not `process.cwd`;
  - findings/rules query requires docId and latest run; if no db/docId
    return explicit error, not empty rows;
  - store source metadata + lastSyncRev;
- Add `board_widget_refresh_source` or automatic refresh hook:
  - on analysis/rules update events, mark dependent widgets stale;
  - on read/render when stale, refresh rows from current db/snapshot;
  - `integration_publish_report` refreshes tables before rendering.
- Tests: source refresh after new finding/rule; non-table rejection; decisions
  path explicit; stale invalidation.

## E4. Library selection completeness + contract (audit #12, #13, #14, #26)

- Library object schema support:
  - include `image`, `widget`, `section` or return explicit `unsupportedKinds`
    warning + skip list; never silently omit;
  - preserve all object fields (`html`, `issue`, `locked`, `hidden`, `outline`,
    `align`, `fontSize`, `parentId`, `expansion`, `widget`).
- Library insert:
  - invalid explicit `tabId` returns `tab_not_found`;
  - if no tabId, document whether object goes to All only;
- Project library:
  - explicit root from config/MCP context/env `ST3_PROJECT_DIR` (not cwd);
  - file lock + optimistic version/ETag for project.json;
  - atomic write retained; delete returns `not_found` vs `builtin_protected`.
- Tests: mixed selection image/widget/section; invalid tab; concurrent save
  loses no item; built-in delete reason; connector metadata roundtrip.

## E5. Integration publish report All (also B5)

- covered in B5.

---

# Workstream F: Security hardening + E2EE

## F1. E2EE API contract (audit #30)

- Make `docId` required in `encryptBoardSnapshot`/`decryptBoardSnapshot`
  (compile-time and runtime), or add explicit `unbound` mode with warning.
- Add tests: missing docId type error/runtime error; wrong docId fails;
  tampered envelope fails; PBKDF2 bounds; salt/iv validation.
- Wire E2EE to UI/self-host only after explicit passphrase flow:
  - encrypt before upload, decrypt after fetch, passphrase never sent to server;
  - local-only mode can skip server upload.

## F2. Present/embed/integration authorization review

- Add shared `assertDocRole(env, userId, docId, allowed)` used by:
  - present start/stop owner/editor;
  - embed token capabilities;
  - integration connection ownership/doc access.
- Add role tests for viewer/editor/owner/sharer.
- Ensure all public routes fail closed without secrets (Notion/Teams,
  integration webhook, embed token without SESSION_SECRET).

## F3. Input limits and DoS

- webhook body 1 MB + JSON depth/length limits;
- widget data size/depth limits (Zod max arrays/strings);
- embed snapshot max objects/bytes;
- integration mapping/event pagination limits;
- library pack size/item/object/connector limits;
- request timeouts and abort cleanup for provider fetch.

---

# Execution order (must follow)

## Phase 0: Security blockers (must be first)
1. B2 webhooks fail-closed.
2. A1 presenter token + role authorization + UI Stop fix.
3. B1 config secret encryption migration.
4. F2 shared doc role assertions.
5. C1 offline error classification.
6. F3 input limits.

Exit: no high security findings; tests for forged webhooks/foreign presenter/
401/403 offline/big body pass.

## Phase 1: Data integrity
1. B3 event lifecycle + retry worker + scheduled handler.
2. B4 idempotency table before external calls.
3. C2 outbox coalescing/conflict resolution.
4. B6 mapping uniqueness.
5. E4 library invalid tab + selection completeness + project lock.
6. C3 `.jam` import safety.
7. B5 report All + CLI tokens.
8. E3 source correctness.

Exit: no silent data loss/duplicate external issues; conflict tests pass.

## Phase 2: UX + contracts
1. D1 embed active tab/scale/token consistency.
2. D2 embed action bar + embed capabilities/revoke.
3. E1 widget ports in MCP + connector ports.
4. E2 widget editor.
5. C4 PWA manifest/icons/offline UI/SW tests.
6. A2 present reconnect/follow target.
7. B7 provider contract tests.

Exit: Playwright/UI e2e pass; MCP schemas match handlers; manifest installable.

## Phase 3: Separation/self-host + polish
1. C5 self-host build/compose/bridge/healthchecks.
2. Low items: token timestamp units, library delete reason, non-table source,
   embed scale active tab, IDB tx error handling.
3. Update README/skill README/agent instructions/plans/decisions.
4. Run full re-audit.

---

# DB migrations checklist

- `0019_integration_config_secrets.sql`:
  - add `encrypted_config`;
  - migrate secret keys from `config_json`;
  - index on `integration_mappings` for idempotent mapping.
- `0020_integration_events_lifecycle.sql`:
  - add `locked_at`, `locked_by`, `delivered_at`;
  - status/attempt indexes.
- `0021_integration_idempotency.sql`:
  - idempotency table + unique index + expiry index.
- `0022_present_tokens.sql`:
  - add `presenter_id`, `presenter_token_hash`, `revoked_at`,
    `presenter_role` to `present_sessions`.
- `0023_embed_capabilities.sql`:
  - normalize embed token expiry to ms (or document seconds) + capabilities.
- Existing migrations must be idempotent; rollback scripts documented.

---

# Test matrix and acceptance

## Unit
- Present tokens/roles, webhook signatures incl missing secret, event state
  machine, idempotency race, offline error classification, outbox coalesce,
  conflict merge, embed tab persistence, widget ports/source/editor, library
  selection/lock, E2EE required docId, CLI token separation.

## Integration (mocked HTTP)
- All 9 provider adapters, OAuth exchange, webhook verify/parse, event
  delivery worker, idempotent duplicate requests, report content.

## E2E / UI
- Present start -> UI follows -> leave follow -> stop fails/succeeds with
  right token/role.
- Offline edit -> reload offline -> reconnect -> server updated.
- Offline conflict -> conflict UI -> resolve -> no lost changes.
- Embed token scoped tab -> tab selection persists -> approve/undo allowed only
  with capability; viewer blocked.
- Widget create with ports -> connect to port -> render/route/undo.
- Import .jam -> new board default; replace requires confirm + backup.

## Security
- Forged Notion/Teams/GitHub/Slack webhooks -> 401.
- Viewer cannot start/stop/present/focus/approve/undo.
- Secret config absent from D1 plaintext/logs.
- Token revocation/expiry; no token in SSE/GET/logs.
- Body/array/string limits enforced.

## Required commands
```bash
pnpm typecheck
pnpm test
pnpm build
cd tools/st3-skill && pnpm exec vitest run
pnpm --filter @uikit/board test
pnpm --filter @uikit/api test
node tools/st3-skill/dist/cli.js plan --check --json
node tools/st3-skill/dist/cli.js eval --cases evals/workflow-tabs.json
node tools/st3-skill/dist/cli.js eval --cases evals/templates.json
# plus new integration/present/offline e2e commands
```

---

# 10/10 acceptance checklist

- [ ] A1 present UI Stop works for agent and user sessions; presenter token
      cannot be spoofed; role checks enforced.
- [ ] A2 reconnect restores present session; follow target honored.
- [ ] B1 config secrets encrypted at rest; migration test passes.
- [ ] B2 all webhook providers fail closed; forged/replayed requests rejected.
- [ ] B3 events reach done/failed/dead; retry actually delivers; scheduled
      worker tested.
- [ ] B4 idempotency prevents duplicate external issues/notifications.
- [ ] B5 All report contains objects; CLI auth/provider tokens separated.
- [ ] B6 mapping uniqueness/races closed; body limits.
- [ ] B7 provider adapters have contract tests.
- [ ] C1 4xx/auth errors never enter offline outbox.
- [ ] C2 offline outbox coalesces; 409 conflict UI resolves without loss.
- [ ] C3 .jam import defaults to new board; malformed files rejected.
- [ ] C4 PWA manifest/icons/offline banner/SW tests pass.
- [ ] C5 self-host compose builds and starts with healthchecks; bridge profile
      documented/included.
- [ ] D1 embed tab selection persists; scale active tab; token doc check.
- [ ] D2 embed action bar capabilities/revoke implemented and tested.
- [ ] E1 widget ports in MCP schema + connector port routing.
- [ ] E2 visual widget editors for all 5 types, validation/undo.
- [ ] E3 dynamic source refresh + non-table rejection + explicit decisions root.
- [ ] E4 library invalid tab error, mixed selection handling, project lock,
      delete reasons.
- [ ] F1 E2EE docId required + tests + UI passphrase flow.
- [ ] F2 shared role checks for present/embed/integrations.
- [ ] F3 input/body/array limits and request timeouts.
- [ ] All tests/typecheck/build green; no high/medium audit finding open.
- [ ] Remediation registry entries updated with test evidence.
- [ ] Final re-audit scores 10/10.

---

# Rollout / rollback

1. Deploy code with feature flags:
   - `ST3_PRESENT_TOKEN_REQUIRED=1` default on;
   - `ST3_INTEGRATION_EVENTS_WORKER=1`;
   - `ST3_OFFLINE_CONFLICT_UI=1`;
   - `ST3_EMBED_ACTIONS=1`.
2. Apply D1 migrations in order; run backfill for encrypted config and presenter
   fields; verify counts.
3. Smoke: present, embed, offline, webhook forge, idempotent create, retry.
4. Rollback:
   - code rollback to previous release;
   - migrations are additive; do not drop columns in same release;
   - retain encrypted_config until next release after verification;
   - outbox/idempotency rows are append-only and safe.

# Success metrics

- 0 duplicate external issues from retries;
- 0 forged webhook accepted;
- 0 offline auth failures silently queued;
- 100% offline conflicts surfaced (no silent overwrite);
- present start/stop e2e success rate >= 99%;
- embed tab persistence across refresh 100%;
- all tests/checks green and final audit 10/10.
