#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$HOME/.config/st3/pilot.env" ]; then set -a; source "$HOME/.config/st3/pilot.env"; set +a; fi
trap 'bash "$DIR/stop.sh" 2>/dev/null || true; exit 0' INT TERM
while true; do
  bash "$DIR/start.sh" >>"${ST3_PILOT_STATE:-$HOME/.local/state/st3}/logs/supervisor.log" 2>&1 || true
  sleep 5
done
