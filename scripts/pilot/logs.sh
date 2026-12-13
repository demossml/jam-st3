#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/common.sh"
tail -n "${1:-100}" "$LOGS/api.log" "$LOGS/ui.log" "$LOGS/bridge.log" 2>/dev/null || true
