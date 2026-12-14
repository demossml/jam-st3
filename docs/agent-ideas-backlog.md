# Agent behaviour ideas backlog

Status: scheduled follow-up plan: `docs/agent-followup-plan.md`
These are ideas from the agent behaviour review not included in the first
implementation plan (`docs/agent-reliability-plan.md`).

## 4. Active-tab / live UI contract

- versioned active-tab state;
- events `tab.activate`, `tabs.changed`, `doc.changed`;
- guaranteed delivery + fallback polling;
- e2e test: MCP activates tab -> UI switches and centers;
- stale JS detection: tell user to refresh;
- reject activation for another docId.

## 5. Per-tab memory / context manifest

- summary of the tab;
- open questions;
- accepted decisions;
- recent changes;
- linked tests/rules/analysis;
- what was checked and what was not;
- `All` merges summaries, not full raw objects.

## 6. Approval gates by risk

- read/context: no confirmation;
- create/update block: allowed;
- delete/clear/split/move: confirmation;
- share/auth/public access: confirmation;
- shell/test execution: separate confirmation + sandbox.

## 9. Multi-agent tab leases

- lease per tab/doc;
- prevent two agents editing the same tab simultaneously;
- conflict detection via rev/version;
- show current owner of the tab.

## 10. Auto-updated plans from repository state

- plan items linked to tests/commits/files;
- CI verifies `[x]` has evidence;
- generated "what remains" report;
- prevent stale checklists.

## 11. Decision memory per project

- decision;
- reason;
- alternatives;
- date/author;
- where applied.

Examples: "tabs are logical and do not move the board", "auto-refs are off by default",
"active tab is stored outside the snapshot".

## 12. Final self-check before agent answers

Formal checklist before final response:

- files changed;
- tests run;
- what was not verified;
- assumptions;
- remaining risks;
- never mark partial as fixed.
