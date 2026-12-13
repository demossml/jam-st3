#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
if [ -f "$HOME/.config/st3/pilot.env" ]; then set -a; source "$HOME/.config/st3/pilot.env"; set +a; fi
: "${JAM_DOCS:?JAM_DOCS required}"
: "${T3_MCP_ENDPOINT:?T3_MCP_ENDPOINT required}"
: "${T3_CREDENTIAL:?T3_CREDENTIAL required}"
: "${BRIDGE_DB:?BRIDGE_DB required}"
: "${ST3_CODE_ROOTS:?ST3_CODE_ROOTS required}"
if ! port_open "$API_PORT"; then
  (cd "$API_DIR" && nohup pnpm exec wrangler dev --ip 127.0.0.1 --local --enable-containers=false >>"$LOGS/api.log" 2>&1 & echo $! >"$PIDS/api.pid")
fi
if ! port_open "$UI_PORT"; then
  (cd "$UI_DIR" && pnpm --filter @uikit/app build >/dev/null && nohup pnpm --filter @uikit/app exec vite preview --host 127.0.0.1 --port "$UI_PORT" --strictPort >>"$LOGS/ui.log" 2>&1 & echo $! >"$PIDS/ui.pid")
fi
if ! port_open "$BRIDGE_PORT"; then
  (cd "$SKILL_DIR" && JAM_API="http://127.0.0.1:$API_PORT" \
    ST3_TENANT_ID="${ST3_TENANT_ID:-pilot-project}" \
    JAM_DOCS="$JAM_DOCS" T3_MCP_ENDPOINT="$T3_MCP_ENDPOINT" T3_CREDENTIAL="$T3_CREDENTIAL" \
    T3_PROJECT_ID="${T3_PROJECT_ID:-}" T3_THREAD_ID="${T3_THREAD_ID:-}" \
    BRIDGE_PORT="$BRIDGE_PORT" BRIDGE_DB="$BRIDGE_DB" BRIDGE_LOCK="${BRIDGE_LOCK:-$BRIDGE_DB.lock}" \
    ST3_CODE_ROOTS="$ST3_CODE_ROOTS" \
    nohup node dist/bridge.js >>"$LOGS/bridge.log" 2>&1 & echo $! >"$PIDS/bridge.pid")
fi
wait_http "http://127.0.0.1:$API_PORT/api/docs" 60
wait_http "http://localhost:$UI_PORT/" 60
wait_http "http://127.0.0.1:$BRIDGE_PORT/healthz" 60
port_pid "$API_PORT" >"$PIDS/api.pid" || true
port_pid "$UI_PORT" >"$PIDS/ui.pid" || true
port_pid "$BRIDGE_PORT" >"$PIDS/bridge.pid" || true
echo "pilot up: $board_url"
