#!/bin/sh
# Relocatable launcher: finds the bundled Node.js next to itself.
DIR="$(dirname "$(dirname "$(readlink -f "$0")")")"
: "${SMARTPROXY_DASHBOARD_DIR:=$DIR/dashboard}"
export SMARTPROXY_DASHBOARD_DIR
exec "$DIR/node/bin/node" "$DIR/agent/dist/cli/main.js" "$@"
