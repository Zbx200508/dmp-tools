#!/bin/zsh
set -euo pipefail

UID_VALUE="$(id -u)"

show_one() {
  local label="$1"
  echo "=== $label ==="
  if launchctl print "gui/$UID_VALUE/$label" >/tmp/"$label".status 2>/dev/null; then
    rg "state =|pid =|last exit code =" /tmp/"$label".status || cat /tmp/"$label".status
  else
    echo "not loaded"
  fi
  rm -f /tmp/"$label".status
  echo ""
}

show_one "com.liuyi.codex.dmp-crowd-bot"
show_one "com.liuyi.codex.product-power-bot"
