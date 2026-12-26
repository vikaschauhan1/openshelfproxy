#!/bin/sh
# launchd entry point: restore first (undoes anything a crash or reboot left behind), then run the agent.
DIR="$(cd "$(dirname "$0")" && pwd)"
"$DIR/smartproxy" restore || true
exec "$DIR/smartproxy" start
