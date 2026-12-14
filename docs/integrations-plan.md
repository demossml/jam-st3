# Implementation plan: native integrations hub

Status: implemented core (providers, API, MCP, UI, tests)
Residual: real OAuth round-trips, background retry worker, live provider smoke tests.
Priority: P0 item #2 from `docs/competitor-analysis.md`
Scope: GitHub/GitLab, Jira/Linear, Slack/Teams, Notion/Confluence,
Google Docs/Drive.

## Goal

Connect St3/Jam to the tools teams already use for code, issues, chat and
documents, so findings, business rules, tabs, approvals and reports move
without copy-paste.

Integrations must stay agent-native:

- MCP tools initiate/link/sync actions;
- external writes are auditable and idempotent;
- secrets never enter board snapshots, agent context, logs or decision memory;
- existing boards and bridge SQLite remain intact.

## Non-goals v1

- no attempt to replicate 160 integrations of Miro;
- no public integration marketplace;
- no arbitrary user-supplied webhook scripts;
- no full two-way sync of every field;
- no writing to external systems without explicit mapping/approval policy;
- no external OAuth credentials in repo.

## Provider priority

| Order | Provider | First value |
|---|---|---|
| 1 | GitHub / GitLab | findings -> issues, PR/commit links, issue status back |
| 2 | Jira / Linear | findings/rules -> tasks, status/backlink sync |
| 3 | Slack / Teams | approvals, findings, tab/report notifications |
| 4 | Notion / Confluence | publish tab summary/report as page |
| 5 | Google Docs / Drive | export report/docs and link back |

## Integration framework

### Connection model

Add D1 table `integration_connections`:

```sql
CREATE TABLE IF NOT EXISTS integration_connections (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  provider TEXT NOT NULL,          -- github | gitlab | jira | linear | slack | teams | notion | confluence | google
  external_workspace_id TEXT,
  external_workspace_name TEXT,
  status TEXT NOT NULL,            -- connected | error | disabled
  scopes TEXT NOT NULL,
  encrypted_token TEXT NOT NULL,
  encrypted_refresh_token TEXT,
  token_expires_at INTEGER,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(tenant_id, provider, external_workspace_id)
);
```

Token storage:

- OAuth access/refresh tokens encrypted at rest with
  `INTEGRATION_ENCRYPTION_KEY` (Cloudflare Worker secret) using AES-GCM;
- encryption key never stored in D1/R2/bridge;
- token values never returned via API/MCP; only `connected: true` + workspace.
- per-tenant isolation.

### OAuth/connect flow

```text
POST /api/integrations/:provider/start
  -> creates state + PKCE verifier (short TTL, signed cookie/DB)
  -> redirects to provider consent URL with minimal scopes

GET /api/integrations/:provider/callback
  -> verifies state, exchanges code in Worker
  -> encrypts tokens, stores connection
  -> redirects to board integrations panel
```

CSRF state/PKCE stored in D1 with 10 min TTL and one-time consumption.

Provider adapters expose:

```ts
type IntegrationAdapter = {
  provider: string;
  scopes: string[];
  exchangeCode(code: string, state: string): Promise<Tokens>;
  refresh(tokens: Tokens): Promise<Tokens>;
  getWorkspace(token: Tokens): Promise<{ id: string; name: string }>;
  createIssue?(...): Promise<ExternalIssue>;
  updateIssue?(...): Promise<void>;
  createPage?(...): Promise<ExternalPage>;
  notify?(...): Promise<void>;
  verifyWebhook?(request, rawBody): Promise<boolean>;
};
```

### Mapping model

`integration_mappings`:

```sql
CREATE TABLE IF NOT EXISTS integration_mappings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  tab_id TEXT,
  local_type TEXT NOT NULL,        -- finding | rule | report | tab | object
  local_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  external_type TEXT NOT NULL,     -- issue | page | message | pr | commit
  external_id TEXT NOT NULL,
  external_url TEXT,
  external_status TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(tenant_id, doc_id, local_type, local_id, provider, external_id)
);
```

Mappings are:

- included in finding/rule/report response where useful;
- used for idempotency: repeated `sync` does not create duplicate issues/pages;
- removed/disabled when connection is disconnected (history remains).

### Event/outbox model

`integration_events`:

```sql
CREATE TABLE IF NOT EXISTS integration_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  type TEXT NOT NULL,              -- finding.created | approval.requested | tab.published | rule.updated
  payload_json TEXT NOT NULL,
  idempotency_key TEXT,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | delivered | failed | dead
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
```

`integration_deliveries` can store per-connection delivery status if fan-out to
multiple connections is needed.

Delivery worker (Cloudflare Worker cron / queue / DO alarm):

- exponential backoff;
- provider rate-limit aware;
- max attempts then dead-letter;
- no event payload with secrets;
- redact tokens/headers in errors;
- idempotency key for create operations.

### Realtime bridge integration

Bridge subscribes/publishes integration events to the board UI via existing
events channel:

```text
integration.status
integration.mapping.created
integration.delivery.failed
```

UI shows connection/mapping/error badges.

## Provider details

### 1. GitHub / GitLab

Features:

- link repo connection to doc/tab;
- `finding -> issue`:
  - title/description include finding id, severity, evidence file:line,
    board/tab link, codeRefs;
  - labels: severity/category/status;
  - dedupe by mapping + idempotency key.
- `business_rule -> issue` (optional) and `test proposal -> PR comment` (v2).
- PR/commit link cards:
  - detect GitHub/GitLab URLs in blocks;
  - create object metadata/link card with PR title/status/checks;
  - do not auto-merge or post comments.
- inbound webhook:
  - issue closed/reopened -> local mapping status;
  - PR merged -> event in board;
  - signature verification (`X-Hub-Signature-256` / GitLab token);
  - replay/event-id dedupe.
- manual `integration_sync_issue`/`integration_link`.

Scopes v1: repo issues read/write, metadata read. No admin/org scopes.

### 2. Jira / Linear

Features:

- project/team mapping per board/tab;
- finding/rule -> Jira issue or Linear issue;
- external status back to local finding/rule metadata;
- backlink stored in mapping and rendered on finding card;
- field mapping config:
  - severity -> priority;
  - category -> labels;
  - evidence -> description (escaped markdown).
- inbound webhooks:
  - signature verification;
  - status transitions;
  - dedupe by event id.
- do not sync secrets or full board snapshot.

### 3. Slack / Teams

Features:

- incoming webhook/connection per tenant/board;
- events:
  - high/critical finding created;
  - `approval_required` with approvalId;
  - approval resolved;
  - tab/report published;
  - integration delivery dead-letter;
  - optional digest.
- Slack interactive approvals:
  - signed request verification;
  - Approve/Deny buttons callback to bridge/API;
  - approval resolution only by authorized user mapped to tenant/doc;
  - replay protection;
  - channel notifications never include secrets.
- message formatting:
  - board/tab title;
  - finding severity/links;
  - short summary;
  - link to board tab.

### 4. Notion / Confluence

Features:

- publish tab summary/report to Notion page/Confluence page;
- content:
  - tab title, summary/memory;
  - objects grouped by kind;
  - findings + severity + evidence;
  - business rules + statuses;
  - decisions linked;
  - cross-links to board/tab and external issues.
- page mapping stored in `integration_mappings` (`local_type: report`, `external_type: page`).
- re-publish updates existing page when mapping exists; otherwise creates new.
- inbound page URL preview as rich link/embed (later after embeds).
- no arbitrary Notion blocks import in v1; structured report only.

### 5. Google Docs / Drive

Features:

- export full report or current tab report to Google Doc/Drive;
- mapping `report -> doc`;
- update existing doc/export or create new;
- export findings/rules/decisions/tables as headings/list/table;
- share link copied to board/action result;
- optional Drive folder mapping.
- OAuth scopes minimal: `drive.file`, `documents`.

## API and MCP contract

### REST (Cloudflare Worker)

```text
GET  /api/integrations                    # connections list, no secrets
POST /api/integrations/:provider/start
GET  /api/integrations/:provider/callback
POST /api/integrations/:provider/disconnect
POST /api/integrations/:provider/test
GET  /api/integrations/mappings?docId=&provider=
POST /api/integrations/events/retry/:id
POST /api/integrations/github/webhook
POST /api/integrations/jira/webhook
POST /api/integrations/linear/webhook
POST /api/integrations/slack/events
POST /api/integrations/slack/interactions
POST /api/integrations/notion/webhook (optional)
```

All endpoints:

- verify auth/tenant;
- enforce allowed docs/tenant;
- rate-limit;
- do not leak token values;
- log audit event.

### MCP tools

Read-only:

```text
integration_list
integration_get
integration_mapping_list
integration_sync_status
```

Mutating (risk/approval policy):

```text
integration_connect_url { provider, docId?, redirect? }
integration_disconnect { provider, connectionId? }         # high -> approval
integration_link_issue {
  docId, provider, localType, localId, projectKey/repo, title?, description?
}                                                           # medium/high policy
integration_create_issue { ... }                            # high/approval
integration_sync_issue { mappingId }                        # low/medium
integration_publish_report {
  docId, tabId?, provider, pageId?, title?
}                                                           # high/approval
integration_notify {
  provider, docId, channel, message, eventType
}                                                           # low/medium
```

Rules:

- `integration_connect_url` returns URL; it never returns tokens.
- external create/publish/disconnect actions go through approval gates
  (`requireApprovals` for high) unless user explicitly configured low-risk
  policy for a provider.
- every create/update action is recorded in action ledger with mapping id.
- idempotency: `integration_create_issue` retried with same mapping/key
  returns existing mapping, not a second issue.
- `integration_sync_status` returns last delivery/error, not secrets.

### CLI

```bash
st3 integrations list
st3 integrations status
st3 integrations sync --doc ID --provider github
st3 integrations report --doc ID --tab TAB --provider notion --out file
```

## Data/event flows

### Finding -> GitHub issue

1. analysis creates finding `F-1`;
2. agent/user calls `integration_create_issue` (approval if policy);
3. adapter checks mapping/idempotency;
4. creates issue with evidence + board link;
5. saves mapping + delivery event;
6. inbound issue closed webhook updates mapping status and emits board event.

### Approval -> Slack

1. high-risk tool returns `approval_required` and stores approval;
2. event `approval.requested` delivered to configured Slack channel;
3. authorized human clicks Approve/Deny;
4. Slack interaction verifies signature and resolves approval;
5. agent retries with approval id;
6. audit log records all steps.

### Tab report -> Notion/Google Docs

1. `integration_publish_report` renders deterministic report JSON;
2. adapter creates/updates page/doc;
3. mapping saved; board shows link/status;
4. re-publish updates same external page.

## UI

Add Settings → Integrations panel:

- provider cards: GitHub, GitLab, Jira, Linear, Slack, Teams, Notion,
  Confluence, Google Docs/Drive;
- Connect/Disconnect/Test connection;
- workspace/project/channel mapping;
- connection status/error/last sync;
- mappings list per doc/tab;
- retry event button;
- pending approvals from Slack visible;
- no token display.

Add board-level badges:

- linked external issue/page on finding/report/tab;
- delivery failed warning;
- "publish report" action.

## Security and privacy

- OAuth state/PKCE, one-time callback state;
- token encryption at rest with Worker secret;
- minimal scopes; request only needed repository/project/channel/doc;
- signature verification on every inbound webhook;
- replay protection with event id/timestamp;
- SSRF protection: provider endpoints fixed allowlist, never user-supplied URL;
- webhook payload size limits;
- markdown/HTML sanitization before rendering issues/pages/messages;
- no board snapshot sent to external providers by default; only explicit
  report/issue fields;
- tenant/doc allowlist enforcement;
- audit ledger for all outbound calls;
- rate-limit/backoff;
- secrets redaction in logs/errors;
- disconnect revokes/forgets tokens and marks mappings inactive.

## Tests

### Unit

- token encryption/decryption roundtrip; never plaintext in DB;
- OAuth state/PKCE one-time/expiry;
- adapter payload rendering (issue/page/slack);
- idempotency: same mapping does not duplicate issue/page;
- webhook signature valid/invalid/replay;
- mapping CRUD and disconnect;
- event retry/backoff/dead-letter;
- secret redaction;
- approval gate integration.

### Integration (mock servers)

- mock GitHub/GitLab API create issue + webhook close;
- mock Jira/Linear create issue + status webhook;
- mock Slack webhook + interactive approval signed callback;
- mock Notion page create/update;
- mock Google Docs export;
- failure injection: rate limit 429, timeout, 500, invalid token refresh.

### E2E

- finding -> approval -> GitHub issue -> board link -> close webhook;
- report -> Notion page -> re-publish updates same page;
- approval -> Slack Approve -> tool retry -> action ledger;
- disconnect -> mappings inactive, no further deliveries.

### Evals

- golden agent scenarios:
  - "создай issues для confirmed findings в GitHub";
  - "отправь approval в Slack";
  - "опубликуй отчёт вкладки в Notion";
  - ambiguous mapping -> needs_choice;
  - missing connection -> connect URL, no external write.

## Implementation phases

### Phase 1 — framework
1. D1 migrations: connections, mappings, events, deliveries, oauth_states.
2. Token encryption service.
3. Adapter interface + registry.
4. Outbox/worker/retry + audit.
5. MCP `integration_list/get/mapping_list/sync_status`.
6. Tests/mock adapter.

### Phase 2 — GitHub/GitLab
1. OAuth connect/callback/disconnect.
2. issue create/update + mapping.
3. PR/commit link metadata.
4. inbound webhooks + signature + status sync.
5. evals and live sandbox tests.

### Phase 3 — Jira/Linear
1. OAuth/API token connect (Jira cloud OAuth, Linear OAuth).
2. project/team mapping.
3. issue create + status back.
4. webhooks.
5. tests.

### Phase 4 — Slack/Teams
1. incoming webhook/OAuth connect.
2. notification events.
3. interactive approval actions + signature verification.
4. digests/failure alerts.
5. tests.

### Phase 5 — Notion/Confluence
1. OAuth connect.
2. report renderer.
3. page create/update + mapping.
4. tests.

### Phase 6 — Google Docs/Drive
1. OAuth scopes drive.file/documents.
2. report -> Google Doc export/update.
3. link/mapping.
4. tests.

### Phase 7 — UI/CLI/docs
1. Settings Integrations page.
2. board badges/links/retry.
3. CLI commands.
4. README/SKILL.md/agent instructions.
5. decision record and plan manifest.

## Acceptance criteria

- User can connect GitHub/GitLab, Jira/Linear, Slack/Teams, Notion/Confluence,
  Google Docs/Drive via OAuth without exposing tokens.
- Confirmed finding can become external issue idempotently; mapping is visible
  and reopen/close webhook updates local status.
- Slack receives approval request and authorized human can approve/deny;
  agent cannot self-approve.
- Tab report can be published to Notion/Confluence/Google Docs and re-published
  to the same page/doc.
- Delivery failures are visible/retryable; no secrets in logs/UI/context.
- All external writes are audited and respect approval gates.
- Tests, typecheck, build, evals and mock integration tests pass.

## Success metrics

- time from finding to external issue < 30 sec;
- >=95% delivery success for retryable events;
- zero secret leaks in logs/tests;
- mapping dedupe rate 100%;
- number of linked findings/reports per week;
- approval response time via Slack/Teams.
