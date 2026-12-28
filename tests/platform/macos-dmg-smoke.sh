#!/usr/bin/env bash
# Real macOS test of the dmg: mount it, copy the app, run the full smoke test against the INSTALLED copy, let the app set up
# its LaunchAgents, check them, run the uninstall script, check cleanup. Run on a disposable Mac (CI runner or VM).
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
FAIL=0
check() { if [ "$2" = "0" ]; then echo "  PASS  $1"; else echo "  FAIL  $1 ${3:-}"; FAIL=$((FAIL+1)); fi; }
DMG="$(ls "$ROOT"/dist-mac/SmartProxy-*.dmg 2>/dev/null | head -1)"
[ -n "$DMG" ] || { echo "No dmg in dist-mac. Run packaging/macos/build-dmg.sh first."; exit 2; }
MNT="$(mktemp -d)"; DEST="$HOME/Applications"; mkdir -p "$DEST"
UIDN="$(id -u)"

echo "== Mount and copy"
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MNT" >/dev/null; check "dmg mounts" $?
[ -d "$MNT/Smart Proxy.app" ]; check "contains Smart Proxy.app" $?
[ -f "$MNT/Uninstall Smart Proxy.sh" ]; check "contains the uninstall script" $?
rm -rf "$DEST/Smart Proxy.app"; cp -R "$MNT/Smart Proxy.app" "$DEST/"; check "app copied to ~/Applications" $?
cp "$MNT/Uninstall Smart Proxy.sh" "$DEST/uninstall.sh"
hdiutil detach "$MNT" >/dev/null 2>&1
APP="$DEST/Smart Proxy.app"; RES="$APP/Contents/Resources"
[ -x "$RES/node/bin/node" ]; check "bundled node present and executable" $?
"$RES/node/bin/node" -v | grep -q '^v22'; check "bundled node is v22 and runs on this Mac ($(uname -m))" $?
/usr/bin/plutil -lint "$APP/Contents/Info.plist" >/dev/null; check "Info.plist is valid" $?

echo "== Full connect / crash / restore test against the INSTALLED copy"
SMOKE_NODE="$RES/node/bin/node" SMOKE_CLI="$RES/agent/dist/cli/main.js" SMOKE_DASHBOARD_DIR="$RES/dashboard" node "$ROOT/tests/platform/smoke.mjs"
check "smoke test passes on the installed copy" $?

echo "== First run sets up LaunchAgents"
# 'open' at the end of the app script would try a browser; the sign-in link is printed instead.
BROWSER_STUB="$(mktemp -d)"; printf '#!/bin/sh\nexit 0\n' > "$BROWSER_STUB/open"; chmod +x "$BROWSER_STUB/open"
PATH="$BROWSER_STUB:$PATH" "$APP/Contents/MacOS/SmartProxy" >"$HOME/sp-firstrun.log" 2>&1 || true
[ -f "$HOME/Library/LaunchAgents/com.smartproxy.agent.plist" ] && [ -f "$HOME/Library/LaunchAgents/com.smartproxy.watchdog.plist" ]; check "both LaunchAgent plists were written" $?
/usr/bin/plutil -lint "$HOME/Library/LaunchAgents/com.smartproxy.agent.plist" >/dev/null; check "agent plist is valid and the template paths were filled in" $?
! grep -q '@APP_DIR@' "$HOME/Library/LaunchAgents/com.smartproxy.agent.plist"; check "no unreplaced @APP_DIR@ placeholder" $?
[ -f "$HOME/sp-firstrun.log" ] && sed "s/^/  firstrun| /" "$HOME/sp-firstrun.log" | tail -8
H=1; for i in $(seq 1 40); do curl -s -m 2 http://127.0.0.1:8765/api/v1/health | grep -q '"ok":true' && { H=0; break; }; sleep 0.5; done
check "launchd started the agent (health answers)" $H
DOM="gui/$UIDN"; launchctl print "$DOM" >/dev/null 2>&1 || DOM="user/$UIDN"
echo "  (launchd domain in use: $DOM)"
launchctl print "$DOM/com.smartproxy.agent" >/dev/null 2>&1; check "launchctl lists the agent" $?
launchctl print "$DOM/com.smartproxy.watchdog" >/dev/null 2>&1; check "launchctl lists the watchdog" $?
PID="$(launchctl print "$DOM/com.smartproxy.agent" 2>/dev/null | awk '/pid =/ {print $3; exit}')"
if [ -n "$PID" ]; then
  kill -9 "$PID"; sleep 6
  curl -s -m 2 http://127.0.0.1:8765/api/v1/health | grep -q '"ok":true'; check "launchd restarted the agent after SIGKILL (KeepAlive)" $?
fi

echo "== Uninstall"
sh "$DEST/uninstall.sh" "$APP"; check "uninstall script exits 0" $?
sleep 2
[ ! -f "$HOME/Library/LaunchAgents/com.smartproxy.agent.plist" ] && [ ! -f "$HOME/Library/LaunchAgents/com.smartproxy.watchdog.plist" ]; check "LaunchAgents removed" $?
! curl -s -m 2 http://127.0.0.1:8765/api/v1/health >/dev/null 2>&1; check "agent no longer running" $?

if [ "$FAIL" -gt 0 ]; then echo "MACOS DMG SMOKE: $FAIL check(s) FAILED"; exit 1; fi
echo "MACOS DMG SMOKE: all checks passed"
