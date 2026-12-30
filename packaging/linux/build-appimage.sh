#!/usr/bin/env bash
# Builds dist-appimage/SmartProxy-<version>-x86_64.AppImage. Needs appimagetool, which this repo never downloads (fetched by hand for the 0.2.0 verification run).
# Usage: APPIMAGETOOL=/path/to/appimagetool NODE_BIN=/path/to/node22 bash packaging/linux/build-appimage.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOL="${APPIMAGETOOL:-$(command -v appimagetool || true)}"
if [ -z "$TOOL" ] || [ ! -x "$TOOL" ]; then
  echo "appimagetool not found. Install it yourself from https://github.com/AppImage/appimagetool and set APPIMAGETOOL=/path/to/appimagetool (this script does not download it)." >&2
  exit 1
fi
NODE_BIN="${NODE_BIN:-$(command -v node)}"
NODE_VER="$("$NODE_BIN" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VER%%.*}"
if ! [ "$NODE_MAJOR" -ge 20 ] 2>/dev/null; then
  echo "Bundled Node must be >= 20 (got $NODE_VER). Set NODE_BIN." >&2
  exit 1
fi
VERSION="$("$NODE_BIN" -p "require('$ROOT/package.json').version")"

APPDIR="$ROOT/build/SmartProxy.AppDir"
OUT="$ROOT/dist-appimage"
rm -rf "$APPDIR" && mkdir -p "$APPDIR/opt/bin" "$APPDIR/opt/node/bin" "$APPDIR/opt/agent" "$APPDIR/opt/dashboard" "$OUT"

(cd "$ROOT" && npm run build)

install -m 0755 "$NODE_BIN" "$APPDIR/opt/node/bin/node"
cp -r "$ROOT/services/local-agent/dist" "$APPDIR/opt/agent/dist"
find "$APPDIR/opt/agent/dist" -name '*.map' -delete
"$NODE_BIN" -e "
const p=require('$ROOT/services/local-agent/package.json');
require('fs').writeFileSync('$APPDIR/opt/agent/package.json', JSON.stringify({name:p.name,version:p.version,type:'module',dependencies:p.dependencies},null,2));"
(cd "$APPDIR/opt/agent" && npm install --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
cp -r "$ROOT/apps/dashboard/dist/." "$APPDIR/opt/dashboard/"
install -m 0755 "$ROOT/packaging/linux/smartproxy-launcher.sh" "$APPDIR/opt/bin/smartproxy"
cp "$ROOT/packaging/linux/smart-proxy.svg" "$APPDIR/smart-proxy.svg"
sed 's|^Exec=.*|Exec=smartproxy|' "$ROOT/packaging/linux/smart-proxy.desktop" > "$APPDIR/smart-proxy.desktop"

# No systemd unit inside an AppImage: restore first, run the agent while the AppImage is open, open the dashboard.
cat > "$APPDIR/AppRun" <<'RUN'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
SP="$HERE/opt/bin/smartproxy"
if [ "$#" -gt 0 ]; then exec "$SP" "$@"; fi
"$SP" status >/dev/null 2>&1 || { "$SP" restore || true; "$SP" start & sleep 2; }
"$SP" open
wait
RUN
chmod 0755 "$APPDIR/AppRun"

chmod -R a+rX "$APPDIR"
ARCH=x86_64 "$TOOL" "$APPDIR" "$OUT/SmartProxy-$VERSION-x86_64.AppImage"
(cd "$OUT" && sha256sum "SmartProxy-$VERSION-x86_64.AppImage" > "SmartProxy-$VERSION-x86_64.AppImage.sha256")
echo "Built $OUT/SmartProxy-$VERSION-x86_64.AppImage"
