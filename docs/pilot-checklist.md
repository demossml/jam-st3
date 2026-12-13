# St3 pilot checklist

This is the canonical checklist. Older plan files are design history; unchecked
items there may already be done.

## Done

- [x] Board read/draw/validate/issue/proposal MCP tools.
- [x] Bridge, health, startup recovery, outbox replay.
- [x] Focus scopes in SQLite, tenant-scoped.
- [x] Supervised pilot runtime: start/stop/status/logs, launchd, KeepAlive.
- [x] Backup/restore drill.
- [x] Expansion lifecycle: draft, children, complete, recursive collapse, colors, free-space.
- [x] Connector obstacle routing and label avoidance.
- [x] Analysis skill: deterministic rules, DeepSeek advisory, evidence validation, issues/proposals, cache/diff.
- [x] Auto-codeRefs by block text.
- [x] Business rules: extraction, approval, authoritative links, test runner, statuses, STALE.
- [x] Test proposals and apply-with-approval.
- [x] Rules UI: tabs, filter/sort, detail, coverage, A/B counts.
- [x] Coverage: suite, file, line, branch, history, CLI/HTML.
- [x] Auto test-index refresh for test/spec changes.
- [x] Live e2e: Focus restart, analysis fix/re-analysis, FAIL -> STALE -> PASS.
- [x] Baseline tag `st3-mvp-baseline`.
- [x] Test suite green: skill 216, board 196.

## Remaining for pilot approval

- [x] Rules detail modal.
- [x] Last run output in rule detail.
- [x] FAIL pulse on rule badge.
- [x] Badge click opens rule detail.
- [x] Launchd kickstart/restart test (cold reboot not performed in-session).
- [x] Real block `focus-context/rule-persist` approved + passing via focus-store tests.
- [~] Pilot approved except physical cold-reboot verification.

## Explicitly out of pilot scope

- Multi-tenant control plane.
- Autonomous code changes.
- Full branch/line coverage for every language.
- Semantic analysis as source of truth.
- Coverage graph with full time-series UI.
