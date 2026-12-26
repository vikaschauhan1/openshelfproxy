#!/usr/bin/env bash
# Real-network end-to-end test using unprivileged user+network namespaces (no root, no host network changes).
#
#   "computer" namespace  : runs the Smart Proxy agent; has a private LAN interface enp7s0 (192.168.77.1/24)
#                           and a stand-in internet (203.0.113.10 and 1.1.1.1 on its loopback)
#   "phone" namespace     : a different network stack with its own IP (192.168.77.2), joined by a veth pair
#
# Needs: unshare, nsenter, ip, curl, python3, node 22, a built agent and dashboard (npm run build).
# Settings are isolated (gsettings keyfile backend, temp XDG dirs). Usage: bash tests/networking/e2e-netns.sh
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [ -z "${SP_NETNS_INNER:-}" ]; then
  exec env SP_NETNS_INNER=1 unshare --map-root-user --net bash "$0" "$@"
fi

. "$ROOT/tests/networking/lib.sh"

# ---------- 1. sharing over a real second network ----------
section "Sharing (HTTP) to a device with a different IP"
check "dashboard is reachable from the computer" "$(curl -s -m 3 $B/api/v1/health | j 'd["ok"]')" "True"
IFS_JSON=$(api GET /network/interfaces)
check "enp7s0 is listed as a private ethernet interface" "$(echo "$IFS_JSON" | j '[i["type"] for i in d["interfaces"] if i["name"]=="enp7s0" and i["isPrivate"]][0]')" "ethernet"
check "enp7s0 is recommended" "$(echo "$IFS_JSON" | j 'd["recommended"]')" "enp7s0"
api POST /sharing/start '{"protocol":"http","interfaceName":"enp7s0"}' > "$WORK/s.json"
check "sharing is running" "$(j 'd["state"]' < "$WORK/s.json")" "RUNNING"
PORT=$(j 'd["endpoint"]["port"]' < "$WORK/s.json"); SETUP=$(j 'd["setupUrl"]' < "$WORK/s.json")
check "endpoint host is the LAN address" "$(j 'd["endpoint"]["host"]' < "$WORK/s.json")" "192.168.77.1"
CRED=$(api GET /sharing/credentials); U=$(echo "$CRED" | j 'd["username"]'); P=$(echo "$CRED" | j 'd["password"]')
PX="http://192.168.77.1:$PORT"
check "no credentials -> 407" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' -x $PX http://203.0.113.10/)" "407"
check "wrong password -> 407" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' -x $PX --proxy-user "$U:wrong" http://203.0.113.10/)" "407"
H0=$(hits)
check "correct credentials -> 200" "$(pn curl -s -m 8 -o "$WORK/body" -w '%{http_code}' -x $PX --proxy-user "$U:$P" http://203.0.113.10/hello)" "200"
check "request reached the target" "$(( $(hits) - H0 ))" "1"
check "a LAN device cannot reach private addresses through the computer" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' -x $PX --proxy-user "$U:$P" http://192.168.77.1:18768/)" "403"
check "...nor the cloud metadata address" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' -x $PX --proxy-user "$U:$P" http://169.254.169.254/)" "403"
check "CONNECT tunnel works with credentials" "$(pn bash -c "exec 3<>/dev/tcp/192.168.77.1/$PORT; printf 'CONNECT 203.0.113.10:80 HTTP/1.1\r\nHost: x\r\nProxy-Authorization: Basic $(printf '%s' "$U:$P" | base64)\r\n\r\nGET /__stats HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n' >&3; timeout 3 cat <&3" | grep -c -E '^HTTP/1.1 200 Connection Established|"count"')" "2"
check "client appears in the device list with its real IP" "$(api GET /devices | j '[c["address"] for c in d["devices"]]')" "['192.168.77.2']"
check "setup page is served to the phone and shows the phone's IP" "$(pn curl -s -m 5 "$SETUP" | grep -c '192.168.77.2')" "1"
check "setup page never contains the password" "$(pn curl -s -m 5 "$SETUP" | grep -c -F "$P")" "0"
check "QR code is returned" "$(api GET /sharing/qr | head -c 4)" "<svg"

section "Acceptance 7: dashboard is not reachable from another device"
check "dashboard port refused from the phone" "$(pn curl -s -m 3 -o /dev/null -w '%{http_code}' http://192.168.77.1:18768/api/v1/health)" "000"

section "Approved device (no password) and revoke"
api POST /sharing/approve '{"ip":"192.168.77.2"}' > /dev/null
wait_for "rebind" "api GET /sharing/status | j 'd[\"state\"]'" RUNNING 8 && ok "sharing re-established after approval" || bad "sharing re-established after approval"
PORT=$(api GET /sharing/status | j 'd["endpoint"]["port"]'); PX="http://192.168.77.1:$PORT"
check "approved device needs no password" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' -x $PX http://203.0.113.10/)" "200"
check "approved flag is shown" "$(api GET /devices | j 'd["devices"][0]["approved"]')" "True"
DEV=$(api GET /devices | j 'd["devices"][0]["id"]')
api POST "/devices/$DEV/revoke" '{}' > /dev/null
check "revoked device is dropped" "$(pn curl -s -m 4 -o /dev/null -w '%{http_code}' -x $PX http://203.0.113.10/)" "000"
api POST /sharing/stop '{}' > /dev/null
check "sharing stopped; port closed" "$(pn curl -s -m 3 -o /dev/null -w '%{http_code}' -x $PX http://203.0.113.10/)" "000"

section "SOCKS5 sharing"
api POST /sharing/start '{"protocol":"socks5","interfaceName":"enp7s0"}' > "$WORK/s.json"
SP=$(j 'd["endpoint"]["port"]' < "$WORK/s.json"); CRED=$(api GET /sharing/credentials); U=$(echo "$CRED" | j 'd["username"]'); P=$(echo "$CRED" | j 'd["password"]')
check "SOCKS5 with password works (hostname passed)" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' --socks5-hostname 192.168.77.1:$SP --proxy-user "$U:$P" http://203.0.113.10/)" "200"
check "SOCKS5 with wrong password fails" "$(pn curl -s -m 5 -o /dev/null -w '%{http_code}' --socks5-hostname 192.168.77.1:$SP --proxy-user "$U:nope" http://203.0.113.10/)" "000"
check "SOCKS5 without credentials fails" "$(pn curl -s -m 5 -o /dev/null -w '%{http_code}' --socks5-hostname 192.168.77.1:$SP http://203.0.113.10/)" "000"
check "SOCKS5 refuses private destinations" "$(pn curl -s -m 5 -o /dev/null -w '%{http_code}' --socks5-hostname 192.168.77.1:$SP --proxy-user "$U:$P" http://192.168.77.1:18768/)" "000"
api POST /sharing/stop '{}' > /dev/null

# ---------- 2. real network changes while sharing ----------
section "Network changes while sharing (real kernel events)"
api POST /sharing/start '{"protocol":"http","interfaceName":"enp7s0"}' > /dev/null
CRED=$(api GET /sharing/credentials); U=$(echo "$CRED" | j 'd["username"]'); P=$(echo "$CRED" | j 'd["password"]')
# Renumber like a DHCP lease change. (Deleting only the primary address would also drop secondaries, i.e. a real "network lost".)
ip addr flush dev enp7s0; ip addr add 192.168.77.5/24 dev enp7s0
wait_for "new address" "api GET /sharing/status | j 'd[\"endpoint\"][\"host\"]'" 192.168.77.5 12 && ok "sharing moved to the new address 192.168.77.5" || bad "sharing moved to the new address"
check "state is RUNNING after the move" "$(api GET /sharing/status | j 'd["state"]')" "RUNNING"
check "credentials unchanged" "$(api GET /sharing/credentials | j 'd["password"]')" "$P"
PORT=$(api GET /sharing/status | j 'd["endpoint"]["port"]')
check "phone works via the new address" "$(pn curl -s -m 8 -o /dev/null -w '%{http_code}' -x http://192.168.77.5:$PORT --proxy-user "$U:$P" http://203.0.113.10/)" "200"
ip link set enp7s0 down
wait_for "lost" "api GET /sharing/status | j 'd[\"error\"][\"code\"]'" NETWORK_LOST 12 && ok "NETWORK_LOST reported when the link goes down" || bad "NETWORK_LOST reported"
ip link set enp7s0 up
wait_for "resume" "api GET /sharing/status | j 'd[\"state\"]'" RUNNING 14 && ok "sharing resumed when the network returned" || bad "sharing resumed"
ip addr flush dev enp7s0; ip addr add 192.168.77.1/24 dev enp7s0
wait_for "back" "api GET /sharing/status | j 'd[\"endpoint\"][\"host\"]'" 192.168.77.1 12 && ok "sharing back on 192.168.77.1" || bad "sharing back on 192.168.77.1"
api POST /sharing/stop '{}' > /dev/null

# ---------- 3. local session, acceptance 7 for the proxy port, real upstreams ----------
section "Local proxy session"
BEFORE=$(gsettings list-recursively org.gnome.system.proxy)
CONN=$(api POST /sessions/connect '{"approve":true}')
check "connected" "$(echo "$CONN" | j 'd["state"]')" "CONNECTED"
LP=$(echo "$CONN" | j 'd["proxy"]["port"]')
check "system proxy set to manual" "$(gsettings get org.gnome.system.proxy mode)" "'manual'"
check "local proxy works" "$(code -x http://127.0.0.1:$LP http://203.0.113.10/direct)" "200"
DIRECT_PEER=$(j 'd["peer"]' < "$WORK/body")
check "Acceptance 7: local proxy port refused from another device" "$(pn curl -s -m 3 -o /dev/null -w '%{http_code}' -x http://192.168.77.1:$LP http://203.0.113.10/)" "000"
check "Acceptance 8: 127.0.0.1 refused" "$(code -x http://127.0.0.1:$LP http://127.0.0.1:18768/)" "403"
check "Acceptance 8: 192.168.0.1 refused" "$(code -x http://127.0.0.1:$LP http://192.168.0.1/)" "403"
check "Acceptance 8: 169.254.169.254 refused" "$(code -x http://127.0.0.1:$LP http://169.254.169.254/)" "403"
api POST /sessions/disconnect '{}' > /dev/null
check "disconnect restores the exact previous settings" "$(gsettings list-recursively org.gnome.system.proxy | diff <(echo "$BEFORE") - >/dev/null && echo same)" "same"

section "Real upstream proxies (pproxy in the phone namespace)"
if [ ! -d "$PP/pproxy" ]; then
  W=$(curl -s -m 20 https://pypi.org/pypi/pproxy/json | python3 -c 'import sys,json; d=json.load(sys.stdin); print([u["url"] for u in d["urls"] if u["filename"].endswith(".whl")][0])' 2>/dev/null)
  [ -n "$W" ] && mkdir -p "$PP" && curl -sL -m 60 -o "$WORK/pp.whl" "$W" && python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])" "$WORK/pp.whl" "$PP"
fi
if [ -d "$PP/pproxy" ]; then
  # Started with nsenter directly (not via a shell function) so $! is the real process and kill really stops it.
  PYTHONPATH="$PP" nsenter -t "$PHONE" -n python3 -W ignore -m pproxy -l "http://192.168.77.2:3128#up:pw" > "$WORK/pp-http.log" 2>&1 & HP=$!; PIDS+=("$HP")
  PYTHONPATH="$PP" nsenter -t "$PHONE" -n python3 -W ignore -m pproxy -l "socks5://192.168.77.2:1080#up:pw" > "$WORK/pp-socks.log" 2>&1 & SK=$!; PIDS+=("$SK")
  sleep 2
  check "diagnosis: wrong password is AUTH_FAILED" "$(api POST /upstream/test '{"type":"http","host":"192.168.77.2","port":3128,"username":"up","password":"bad"}' | j 'd["code"]')" "AUTH_FAILED"
  check "diagnosis: working HTTP upstream" "$(api POST /upstream/test '{"type":"http","host":"192.168.77.2","port":3128,"username":"up","password":"pw"}' | j 'd["code"]')" "OK"
  check "diagnosis: nothing listening is UNREACHABLE" "$(api POST /upstream/test '{"type":"http","host":"192.168.77.2","port":3999}' | j 'd["code"]')" "UNREACHABLE"
  for KIND in http socks5; do
    [ "$KIND" = http ] && UP=3128 || UP=1080
    api PUT /upstream "{\"type\":\"$KIND\",\"host\":\"192.168.77.2\",\"port\":$UP,\"username\":\"up\",\"password\":\"pw\"}" > /dev/null
    CONN=$(api POST /sessions/connect '{"approve":true,"upstreamPassword":"pw"}')
    check "[$KIND] connected through the upstream" "$(echo "$CONN" | j 'd["state"]')" "CONNECTED"
    LP=$(echo "$CONN" | j 'd["proxy"]["port"]')
    check "[$KIND] request succeeds" "$(code -x http://127.0.0.1:$LP http://203.0.113.10/viaup)" "200"
    PEER=$(j 'd["peer"]' < "$WORK/body")
    check "[$KIND] Acceptance 9: the target sees the upstream's IP (192.168.77.2), not ours" "$PEER" "192.168.77.2"
    [ "$PEER" != "$DIRECT_PEER" ] && ok "[$KIND] exit address differs from a direct connection ($DIRECT_PEER)" || bad "[$KIND] exit address differs from direct"
    # stop the upstream and make sure nothing goes out directly
    if [ "$KIND" = http ]; then kill "$HP"; else kill "$SK"; fi
    sleep 1
    H1=$(hits)
    R=$(code -x http://127.0.0.1:$LP http://203.0.113.10/after-kill)
    check "[$KIND] Acceptance 10: upstream down -> 502 error" "$R" "502"
    check "[$KIND] ...with a clear message, never a direct connection" "$(grep -c 'will not connect directly' "$WORK/body")" "1"
    check "[$KIND] ...and the target received nothing" "$(( $(hits) - H1 ))" "0"
    api POST /sessions/disconnect '{}' > /dev/null
  done
  check "settings restored after upstream tests" "$(gsettings list-recursively org.gnome.system.proxy | diff <(echo "$BEFORE") - >/dev/null && echo same)" "same"
else
  SKIP=$((SKIP+1)); echo "  SKIP  upstream tests (could not obtain pproxy; set PP_DIR to an unpacked pproxy wheel)"
fi

section "Logs contain no destinations or secrets"
check "no destination addresses in the agent log" "$(grep -c -E '203\.0\.113|after-kill|viaup' "$WORK/agent.log")" "0"
check "no passwords in the agent log" "$(grep -c -E "pw|$P" "$WORK/agent.log")" "0"

echo; echo "RESULT: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
