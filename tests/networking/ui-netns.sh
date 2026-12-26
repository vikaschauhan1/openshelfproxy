#!/usr/bin/env bash
# Drives the real dashboard (headless Chrome) against a real agent in the two-network lab.
# Usage: bash tests/networking/ui-netns.sh   (screenshots go to $SHOT_DIR, default docs/images)
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [ -z "${SP_NETNS_INNER:-}" ]; then
  exec env SP_NETNS_INNER=1 unshare --map-root-user --net bash "$0" "$@"
fi
. "$ROOT/tests/networking/lib.sh"
export UI_URL="$(node "$CLI" open --print-url)" UI_PHONE_PID="$PHONE" SHOT_DIR="${SHOT_DIR:-$ROOT/docs/images}"
node "$ROOT/tests/ui/ui-check.mjs"
RC=$?
echo; echo "Agent log lines containing destinations or passwords: $(grep -c -E '203\.0\.113|password' "$WORK/agent.log")"
exit $RC
