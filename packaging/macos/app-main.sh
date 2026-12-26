#!/bin/sh
# App bundle executable: installs the per-user LaunchAgents on first run, then opens the dashboard.
RES="$(cd "$(dirname "$0")/../Resources" && pwd)"
AGENTS="$HOME/Library/LaunchAgents"
mkdir -p "$AGENTS" "$HOME/Library/Logs/SmartProxy"
UID_NUM="$(id -u)"
for label in agent watchdog; do
  plist="$AGENTS/com.smartproxy.$label.plist"
  sed -e "s|@APP_DIR@|$RES|g" -e "s|~/Library|$HOME/Library|g" "$RES/launchd/com.smartproxy.$label.plist" > "$plist.new"
  if ! cmp -s "$plist.new" "$plist" 2>/dev/null; then
    launchctl bootout "gui/$UID_NUM/com.smartproxy.$label" >/dev/null 2>&1 || true
    mv "$plist.new" "$plist"
    launchctl bootstrap "gui/$UID_NUM" "$plist" >/dev/null 2>&1 || true
  else
    rm -f "$plist.new"
    launchctl print "gui/$UID_NUM/com.smartproxy.$label" >/dev/null 2>&1 || launchctl bootstrap "gui/$UID_NUM" "$plist" >/dev/null 2>&1 || true
  fi
done
exec "$RES/bin/smartproxy" open
