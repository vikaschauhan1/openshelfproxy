#!/usr/bin/env bash
# Builds dist-rpm/smart-proxy-<version>-1.x86_64.rpm with a bundled Node.js runtime. Needs rpmbuild (on Ubuntu: apt install rpm).
# Usage: NODE_BIN=/path/to/node22 bash packaging/linux/build-rpm.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
command -v rpmbuild >/dev/null || { echo "rpmbuild not found. Install it (Fedora/RHEL: dnf install rpm-build; Debian/Ubuntu: apt install rpm)." >&2; exit 1; }
NODE_BIN="${NODE_BIN:-$(command -v node)}"
NODE_VER="$("$NODE_BIN" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VER%%.*}"
if ! [ "$NODE_MAJOR" -ge 20 ] 2>/dev/null; then
  echo "Bundled Node must be >= 20 (got $NODE_VER). Set NODE_BIN." >&2
  exit 1
fi
[ "$(uname -m)" = "x86_64" ] || { echo "Only x86_64 is supported (got $(uname -m))." >&2; exit 1; }
VERSION="$("$NODE_BIN" -p "require('$ROOT/package.json').version")"

STAGE="$ROOT/build/rpm-stage"
TOP="$ROOT/build/rpmbuild"
OUT="$ROOT/dist-rpm"
rm -rf "$STAGE" "$TOP" && mkdir -p "$STAGE" "$TOP" "$OUT"

(cd "$ROOT" && npm run build)

install -d "$STAGE/opt/smart-proxy/"{bin,node/bin,agent,dashboard,docs} \
  "$STAGE/usr/bin" "$STAGE/usr/lib/systemd/user" "$STAGE/usr/share/applications" \
  "$STAGE/usr/share/icons/hicolor/scalable/apps" "$STAGE/usr/share/doc/smart-proxy"

install -m 0755 "$NODE_BIN" "$STAGE/opt/smart-proxy/node/bin/node"
cp -r "$ROOT/services/local-agent/dist" "$STAGE/opt/smart-proxy/agent/dist"
find "$STAGE/opt/smart-proxy/agent/dist" -name '*.map' -delete
"$NODE_BIN" -e "
const p=require('$ROOT/services/local-agent/package.json');
require('fs').writeFileSync('$STAGE/opt/smart-proxy/agent/package.json', JSON.stringify({name:p.name,version:p.version,type:'module',dependencies:p.dependencies},null,2));"
(cd "$STAGE/opt/smart-proxy/agent" && npm install --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
cp -r "$ROOT/apps/dashboard/dist/." "$STAGE/opt/smart-proxy/dashboard/"
for f in user-guide installation-guide troubleshooting security; do
  cp "$ROOT/docs/$f.md" "$STAGE/opt/smart-proxy/docs/"
  cp "$ROOT/docs/$f.md" "$STAGE/usr/share/doc/smart-proxy/"
done

install -m 0755 "$ROOT/packaging/linux/smartproxy-launcher.sh" "$STAGE/opt/smart-proxy/bin/smartproxy"
ln -s /opt/smart-proxy/bin/smartproxy "$STAGE/usr/bin/smartproxy"
install -m 0644 "$ROOT/packaging/linux/smartproxy.service" "$STAGE/usr/lib/systemd/user/smartproxy.service"
install -m 0644 "$ROOT/packaging/linux/smart-proxy.desktop" "$STAGE/usr/share/applications/smart-proxy.desktop"
install -m 0644 "$ROOT/packaging/linux/smart-proxy.svg" "$STAGE/usr/share/icons/hicolor/scalable/apps/smart-proxy.svg"
cp "$ROOT/LICENSE" "$STAGE/usr/share/doc/smart-proxy/copyright"
if [ -d "$ROOT/docs/images" ]; then
  cp -r "$ROOT/docs/images" "$STAGE/opt/smart-proxy/docs/images"
  cp -r "$ROOT/docs/images" "$STAGE/usr/share/doc/smart-proxy/images"
fi

find "$STAGE" -type d -exec chmod 0755 {} +
find "$STAGE" -type f ! -perm -u+x -exec chmod 0644 {} +
rpmbuild -bb "$ROOT/packaging/linux/smart-proxy.spec" \
  --define "_topdir $TOP" --define "sp_version $VERSION" --define "sp_stage $STAGE"
cp "$TOP"/RPMS/x86_64/smart-proxy-"$VERSION"-1.x86_64.rpm "$OUT/"
(cd "$OUT" && sha256sum "smart-proxy-$VERSION-1.x86_64.rpm" > "smart-proxy-$VERSION-1.x86_64.rpm.sha256")
echo "Built $OUT/smart-proxy-$VERSION-1.x86_64.rpm"
