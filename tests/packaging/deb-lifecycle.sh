#!/usr/bin/env bash
# Install / upgrade / downgrade / uninstall check for the .deb on THIS machine. Needs sudo.
# It uses your real GNOME proxy settings, so it first records them and verifies they come back exactly.
#
# Usage: bash tests/packaging/deb-lifecycle.sh OLD.deb NEW.deb
#   e.g. bash tests/packaging/deb-lifecycle.sh dist-deb/smart-proxy_0.1.0_amd64.deb dist-deb/smart-proxy_0.2.0_amd64.deb
set -u
OLD="${1:?usage: $0 OLD.deb NEW.deb}"; NEW="${2:?usage: $0 OLD.deb NEW.deb}"
PASS=0; FAIL=0
ok(){ PASS=$((PASS+1)); echo "  PASS  $1"; }
bad(){ FAIL=$((FAIL+1)); echo "  FAIL  $1 ${2:+($2)}"; }
check(){ [ "$2" = "$3" ] && ok "$1" || bad "$1" "expected '$3', got '$2'"; }
ver(){ dpkg-deb -f "$1" Version; }
installed(){ dpkg-query -W -f='${Version}' smart-proxy 2>/dev/null; }
snap(){ gsettings list-recursively org.gnome.system.proxy; }
sudo -v || { echo "sudo needed"; exit 2; }

BEFORE="$(snap)"; echo "$BEFORE" > ~/proxy-before-lifecycle.txt
echo "Saved your current proxy settings to ~/proxy-before-lifecycle.txt"
smartproxy restore >/dev/null 2>&1 || true

echo; echo "== install $(ver "$OLD")"
sudo apt-get install -y --allow-downgrades "$OLD" >/dev/null 2>&1; check "installed old version" "$(installed)" "$(ver "$OLD")"
systemctl --user daemon-reload; systemctl --user start smartproxy; sleep 3
check "service active" "$(systemctl --user is-active smartproxy)" "active"
check "install did not change proxy settings" "$(snap | diff <(echo "$BEFORE") - >/dev/null && echo same)" "same"
mkdir -p ~/.config/smart-proxy; echo marker > ~/.config/smart-proxy/lifecycle-marker

echo; echo "== upgrade to $(ver "$NEW") while the agent is running"
sudo apt-get install -y "$NEW" >/dev/null 2>&1; check "upgraded" "$(installed)" "$(ver "$NEW")"
systemctl --user daemon-reload; systemctl --user restart smartproxy; sleep 3
check "service active after upgrade" "$(systemctl --user is-active smartproxy)" "active"
check "agent reports the new version" "$(curl -s http://127.0.0.1:8765/api/v1/health | python3 -c 'import sys,json; print(json.load(sys.stdin)["version"])')" "$(ver "$NEW")"
check "user files preserved" "$(cat ~/.config/smart-proxy/lifecycle-marker 2>/dev/null)" "marker"
check "settings unchanged" "$(snap | diff <(echo "$BEFORE") - >/dev/null && echo same)" "same"

echo; echo "== rollback to $(ver "$OLD")"
sudo apt-get install -y --allow-downgrades "$OLD" >/dev/null 2>&1; check "downgraded" "$(installed)" "$(ver "$OLD")"
systemctl --user daemon-reload; systemctl --user restart smartproxy; sleep 3
check "service active after rollback" "$(systemctl --user is-active smartproxy)" "active"
check "user files preserved" "$(cat ~/.config/smart-proxy/lifecycle-marker 2>/dev/null)" "marker"

echo; echo "== upgrade again, then uninstall while connected"
sudo apt-get install -y "$NEW" >/dev/null 2>&1; systemctl --user daemon-reload; systemctl --user restart smartproxy; sleep 3
echo "  Connect in the dashboard now (run: smartproxy open), click Connect and Allow, then press Enter."
read -r _
check "connected changed the settings" "$(gsettings get org.gnome.system.proxy mode)" "'manual'"
sudo apt-get remove -y smart-proxy >/dev/null 2>&1; sleep 2
check "removed" "$(installed)" ""
check "uninstall restored the exact previous settings" "$(snap | diff <(echo "$BEFORE") - >/dev/null && echo same)" "same"
check "your files were kept" "$(cat ~/.config/smart-proxy/lifecycle-marker 2>/dev/null)" "marker"
rm -f ~/.config/smart-proxy/lifecycle-marker

echo; echo "Reinstalling $(ver "$NEW") so the machine is left in a working state"
sudo apt-get install -y "$NEW" >/dev/null 2>&1; systemctl --user daemon-reload; systemctl --user restart smartproxy
echo; echo "RESULT: $PASS passed, $FAIL failed"; [ "$FAIL" -eq 0 ]
