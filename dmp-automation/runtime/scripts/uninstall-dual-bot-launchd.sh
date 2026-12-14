#!/bin/zsh
set -euo pipefail

AGENT_DIR="$HOME/Library/LaunchAgents"
UID_VALUE="$(id -u)"

remove_one() {
  local file_name="$1"
  local label="$2"

  launchctl bootout "gui/$UID_VALUE/$label" >/dev/null 2>&1 || true
  rm -f "$AGENT_DIR/$file_name"
  echo "[removed] $label"
}

remove_one "com.liuyi.codex.dmp-crowd-bot.plist" "com.liuyi.codex.dmp-crowd-bot"
remove_one "com.liuyi.codex.product-power-bot.plist" "com.liuyi.codex.product-power-bot"
