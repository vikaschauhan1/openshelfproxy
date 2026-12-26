# Shared lab setup, sourced by e2e-netns.sh and ui-netns.sh (runs inside the "computer" namespace).
WORK="$(mktemp -d)"
PASS=0; FAIL=0; SKIP=0
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; sleep 0.3; rm -rf "$WORK"; }
trap cleanup EXIT
ok()   { PASS=$((PASS+1)); echo "  PASS  $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL  $1 ${2:+($2)}"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }
section() { echo; echo "== $1"; }

unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY no_proxy NO_PROXY ALL_PROXY all_proxy DBUS_SESSION_BUS_ADDRESS
export PATH="$HOME/.local/node/bin:$PATH"
export GSETTINGS_BACKEND=keyfile XDG_CONFIG_HOME="$WORK/config" XDG_STATE_HOME="$WORK/state" XDG_RUNTIME_DIR="$WORK/run" \
  SMARTPROXY_DASHBOARD_PORT=18768 SMARTPROXY_DASHBOARD_DIR="$ROOT/apps/dashboard/dist" XDG_CURRENT_DESKTOP=ubuntu:GNOME
mkdir -p "$XDG_RUNTIME_DIR" && chmod 700 "$XDG_RUNTIME_DIR"
CLI="$ROOT/services/local-agent/dist/cli/main.js"
B=http://127.0.0.1:18768
PP="${PP_DIR:-/tmp/pp}"

# ---------- network ----------
ip link set lo up
ip addr add 203.0.113.10/32 dev lo
ip addr add 1.1.1.1/32 dev lo
unshare --net sleep 3600 & PHONE=$!; PIDS+=("$PHONE"); sleep 0.5
ip link add enp7s0 type veth peer name phone0
ip link set phone0 netns "$PHONE"
ip addr add 192.168.77.1/24 dev enp7s0; ip link set enp7s0 up
pn() { nsenter -t "$PHONE" -n "$@"; }
pn ip link set lo up
pn ip addr add 192.168.77.2/24 dev phone0; pn ip link set phone0 up
pn ip route add 203.0.113.10/32 via 192.168.77.1
pn ip route add 1.1.1.1/32 via 192.168.77.1

mkdir -p "$WORK/cert"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$WORK/cert/key.pem" -out "$WORK/cert/cert.pem" -days 1 -subj "/CN=203.0.113.10" -addext "subjectAltName=IP:203.0.113.10" >/dev/null 2>&1
TARGET_CERT_DIR="$WORK/cert" node "$ROOT/tests/networking/target.mjs" > "$WORK/target.log" 2>&1 & PIDS+=($!)
node "$CLI" start > "$WORK/agent.log" 2>&1 & AGENT=$!; PIDS+=("$AGENT")
for i in $(seq 1 40); do curl -s -m 1 $B/api/v1/health >/dev/null && break; sleep 0.25; done
URL=$(node "$CLI" open --print-url); CODE=${URL##*code=}
curl -s -c "$WORK/jar" -H "Origin: $B" -H 'content-type: application/json' -d "{\"code\":\"$CODE\"}" $B/api/v1/auth/exchange >/dev/null
api() { curl -s -m 25 -b "$WORK/jar" -H "Origin: $B" -H 'content-type: application/json' -X "$1" ${3:+-d "$3"} "$B/api/v1$2"; }
j() { python3 -c 'import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1]))' "$1" 2>/dev/null; }
code() { curl -s -m 8 -o "$WORK/body" -w '%{http_code}' "$@"; }
wait_for() { # description, command that prints value, expected, timeout seconds
  local i; for i in $(seq 1 $(( $4 * 4 ))); do [ "$(eval "$2")" = "$3" ] && return 0; sleep 0.25; done; return 1; }
hits() { curl -s -m 3 http://203.0.113.10/__stats | j 'd["count"]'; }

