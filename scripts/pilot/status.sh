#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
printf 'api:    '; curl -fsS -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$API_PORT/api/docs" || echo down
printf 'ui:     '; curl -fsS -o /dev/null -w '%{http_code}\n' "http://localhost:$UI_PORT/" || echo down
printf 'bridge: '; curl -fsS "http://127.0.0.1:$BRIDGE_PORT/healthz" || echo down
printf '\nboard: %s\n' "$board_url"
for pair in "api:$API_PORT" "ui:$UI_PORT" "bridge:$BRIDGE_PORT"; do
  name="${pair%%:*}"; port="${pair##*:}"; pid="$(port_pid "$port")"
  if [ -n "$pid" ]; then echo "$name pid=$pid"; else echo "$name pid=down"; fi
done
