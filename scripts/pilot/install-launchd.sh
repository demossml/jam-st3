#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
ENV_FILE="$HOME/.config/st3/pilot.env"
mkdir -p "$AGENTS" "$(dirname "$ENV_FILE")"
if [ ! -f "$ENV_FILE" ]; then
  cp "$ROOT/scripts/pilot/env.example" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "created $ENV_FILE; fill it, then rerun"
  exit 1
fi
PLIST="$AGENTS/app.st3.pilot.plist"
cat >"$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>app.st3.pilot</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string><string>-lc</string>
    <string>set -a; source "$ENV_FILE"; set +a; exec "$ROOT/scripts/pilot/supervise.sh"</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/.local/state/st3/logs/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$HOME/.local/state/st3/logs/launchd.err.log</string>
</dict></plist>
PLIST
mkdir -p "$HOME/.local/state/st3/logs"
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "installed $PLIST"
