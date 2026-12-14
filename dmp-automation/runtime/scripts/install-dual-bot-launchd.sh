#!/bin/zsh
set -euo pipefail

ROOT_DIR="/Users/liuyi/Documents/自动化圈包-DMP"
AGENT_DIR="$HOME/Library/LaunchAgents"
UID_VALUE="$(id -u)"

install_one() {
  local source_file="$1"
  local label="$2"
  local target_file="$AGENT_DIR/$(basename "$source_file")"

  mkdir -p "$AGENT_DIR"
  cp "$source_file" "$target_file"

  launchctl bootout "gui/$UID_VALUE/$label" >/dev/null 2>&1 || true
  launchctl bootstrap "gui/$UID_VALUE" "$target_file"
  launchctl enable "gui/$UID_VALUE/$label"
  launchctl kickstart -k "gui/$UID_VALUE/$label"

  echo "[installed] $label"
  echo "  plist: $target_file"
}

install_one "$ROOT_DIR/ops/launchd/com.liuyi.codex.dmp-crowd-bot.plist" "com.liuyi.codex.dmp-crowd-bot"
install_one "$ROOT_DIR/ops/launchd/com.liuyi.codex.product-power-bot.plist" "com.liuyi.codex.product-power-bot"

echo ""
echo "Logs:"
echo "  $ROOT_DIR/state/launchd-logs/dmp-crowd-bot.stdout.log"
echo "  $ROOT_DIR/state/launchd-logs/dmp-crowd-bot.stderr.log"
echo "  $ROOT_DIR/state/launchd-logs/product-power-bot.stdout.log"
echo "  $ROOT_DIR/state/launchd-logs/product-power-bot.stderr.log"
