#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
printf 'api:    '; curl -fsS -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$API_PORT/api/docs" || echo down
printf 'ui:     '; curl -fsS -o /dev/null -w '%{http_code}\n' "http://localhost:$UI_PORT/" || echo down
printf 'bridge: '; curl -fsS "http://127.0.0.1:$BRIDGE_PORT/healthz" || echo down
printf '\nboard: %s\n' "$board_url"
for name in api ui bridge; do
  if pid_alive "$PIDS/$name.pid"; then echo "$name pid=$(cat "$PIDS/$name.pid")"; else echo "$name pid=down"; fi
done
