#!/bin/sh
# Stops Smart Proxy, restores the proxy settings it changed, and removes its LaunchAgents. Does not need sudo.
set -u
APP="${1:-/Applications/Smart Proxy.app}"
UID_NUM="$(id -u)"
for label in watchdog agent; do
  launchctl bootout "gui/$UID_NUM/com.smartproxy.$label" >/dev/null 2>&1 || true
  launchctl bootout "user/$UID_NUM/com.smartproxy.$label" >/dev/null 2>&1 || true
  rm -f "$HOME/Library/LaunchAgents/com.smartproxy.$label.plist"
done
[ -x "$APP/Contents/Resources/bin/smartproxy" ] && "$APP/Contents/Resources/bin/smartproxy" restore
echo "LaunchAgents removed. Drag Smart Proxy to the Trash to finish. Settings remain in ~/Library/Application Support/SmartProxy."
