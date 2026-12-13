# St3 pilot runbook

Pilot scope: one project, one board, one bridge, one T3 thread, one code root.

---

## 1. Files and state

```text
~/.config/st3/pilot.env              pilot config/env
~/.local/state/st3/logs              service logs
~/.local/state/st3/pids              pid files
<pilot>/pilot.sqlite                 bridge DB, jobs, analysis, Focus
packages/api/.wrangler               local D1/DO/R2 state
backups/                             backup root
```

Never print token/cookie values.

---

## 2. Configure

```bash
cp scripts/pilot/env.example ~/.config/st3/pilot.env
chmod 600 ~/.config/st3/pilot.env
$EDITOR ~/.config/st3/pilot.env
```

Required:

```text
JAM_DOCS
T3_MCP_ENDPOINT
T3_CREDENTIAL
T3_PROJECT_ID
T3_THREAD_ID
BRIDGE_DB
ST3_CODE_ROOTS
```

Pilot analysis default:

```text
ST3_ANALYSIS_LLM=off
```

Use `advisory` only for manual semantic analysis.

---

## 3. Start / stop / status

```bash
set -a; source ~/.config/st3/pilot.env; set +a
scripts/pilot/start.sh
scripts/pilot/status.sh
scripts/pilot/logs.sh 200
scripts/pilot/stop.sh
```

Board URL is printed by `start.sh`:

```text
http://localhost:5175/board/<doc-id>
```

API: `http://127.0.0.1:8787`
bridge: `http://127.0.0.1:8790/healthz`

### Supervisor

```bash
scripts/pilot/install-launchd.sh
```

This installs `app.st3.pilot` with `KeepAlive`. `supervise.sh` restarts
missing API/UI/bridge every 5 seconds.

Uninstall:

```bash
launchctl unload ~/Library/LaunchAgents/app.st3.pilot.plist
rm ~/Library/LaunchAgents/app.st3.pilot.plist
```

---

## 4. Install / update MCP

```bash
cd tools/st3-skill
pnpm install
pnpm build
node dist/cli.js install \
  --jam http://127.0.0.1:8787 \
  --doc "$JAM_DOCS" \
  --project "$T3_PROJECT_ID" \
  --thread "$T3_THREAD_ID"
```

Restart the T3 agent session after install/update so MCP tools reload.

`st3 doctor` checks Node, Jam, snapshot schema, MCP, T3 settings and bridge.

CI analysis:

```bash
st3 analysis --doc "$JAM_DOCS" --json --fail-on high
```

---

## 5. Daily checks

```bash
scripts/pilot/status.sh
curl -s http://127.0.0.1:8790/healthz
```

Expected:

```json
{
  "ok": true,
  "checks": { "bridge": true, "thread": true },
  "details": {
    "tenantId": "...",
    "docs": ["..."],
    "pendingOutbox": 0,
    "runningJobs": 0
  }
}
```

---

## 6. Stale job / outbox recovery

On bridge start:

- `starting/running` jobs become `failed` with `error = bridge restart`;
- running `job_blocks` become `failed`;
- pending outbox is replayed exactly once.

Inspect:

```bash
sqlite3 "$BRIDGE_DB" \
  "select id,status,current_block_id,error from jobs order by created_at desc limit 10;"
sqlite3 "$BRIDGE_DB" \
  "select status,count(*) from outbox group by status;"
```

If a job is failed, create a new job from the board; do not manually set
`running`.

---

## 7. Backup

Preferred: stop API first.

```bash
set -a; source ~/.config/st3/pilot.env; set +a
scripts/pilot/stop.sh
scripts/pilot/backup.sh
scripts/pilot/start.sh
```

Backup contains:

- Wrangler state;
- bridge SQLite;
- config (0600);
- manifest with commit and board id.

---

## 8. Restore

```bash
scripts/pilot/stop.sh
scripts/pilot/restore.sh backups/YYYY-MM-DD-HHMM
scripts/pilot/start.sh
```

Then:

1. open board;
2. verify object count/rev;
3. verify analysis runs;
4. verify a Focus scope if one existed.

---

## 9. Tests

```bash
cd tools/st3-skill
pnpm exec vitest run
pnpm exec tsc --noEmit
pnpm exec oxlint src bin
pnpm build

cd ../..
pnpm --filter @uikit/board test
pnpm --filter @uikit/board typecheck

bash -n scripts/pilot/*.sh
```

Live e2e:

```bash
JAM_API=http://127.0.0.1:8787 \
JAM_DOCS="$JAM_DOCS" \
BRIDGE_DB="$BRIDGE_DB" \
ST3_CODE_ROOTS="$ST3_CODE_ROOTS" \
ST3_ANALYSIS_LLM=off \
node scripts/pilot/e2e.mjs
```

---

## 10. Rollback

```bash
git switch st3-focus-integration
git fetch origin
git reset --hard origin/st3-focus-integration
```

Board rollback: restore backup, then reload the browser.

MCP rollback: rerun `st3 install` from the chosen commit and restart T3.

---

## 11. Stop conditions

Stop the pilot and report if:

- board rev is not monotonic;
- a job stays `running` after restart;
- Focus disappears after MCP restart;
- expansion duplicates children;
- services cannot restart;
- secrets appear in logs/settings;
- a foreign doc is accepted.

---

## 12. Go/no-go

Use `docs/implementation-plan.md` and `docs/mvp-plan.md` checklists. The pilot is
approved only when every item is green.
