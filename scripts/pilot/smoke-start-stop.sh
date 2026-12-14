#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
source "$DIR/common.sh"
for cycle in 1 2 3 4 5; do
  "$DIR/stop.sh" >/dev/null || true
  "$DIR/start.sh"
  wait_http "http://127.0.0.1:$API_PORT/api/docs" 15
  wait_http "http://localhost:$UI_PORT/" 15
  wait_http "http://127.0.0.1:$BRIDGE_PORT/healthz" 15
  echo "cycle $cycle ok"
done
