#!/usr/bin/env bash
# Builds dist-deb/smart-proxy_<version>_amd64.deb with a bundled Node.js runtime.
# Usage: NODE_DIR=/path/to/node-v22-linux-x64 bash packaging/linux/build-deb.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
NODE_BIN="${NODE_BIN:-$(command -v node)}"
NODE_VER="$("$NODE_BIN" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VER%%.*}"
if ! [ "$NODE_MAJOR" -ge 20 ] 2>/dev/null; then
  echo "Bundled Node must be >= 20 (got $NODE_VER). Set NODE_BIN." >&2
  exit 1
fi
ARCH="$(dpkg --print-architecture)"
case "$ARCH" in amd64) ;; *) echo "Only amd64 is built and tested in version 1 (got $ARCH)." >&2; exit 1 ;; esac
VERSION="$(node -p "require('$ROOT/package.json').version")"

STAGE="$ROOT/build/deb-stage"
OUT="$ROOT/dist-deb"
rm -rf "$STAGE" && mkdir -p "$STAGE" "$OUT"

(cd "$ROOT" && npm run build)

install -d "$STAGE/DEBIAN" "$STAGE/opt/smart-proxy/"{bin,node/bin,agent,dashboard,docs} \
  "$STAGE/usr/bin" "$STAGE/usr/lib/systemd/user" "$STAGE/usr/share/applications" \
  "$STAGE/usr/share/icons/hicolor/scalable/apps" "$STAGE/usr/share/doc/smart-proxy"

install -m 0755 "$NODE_BIN" "$STAGE/opt/smart-proxy/node/bin/node"
cp -r "$ROOT/services/local-agent/dist" "$STAGE/opt/smart-proxy/agent/dist"
find "$STAGE/opt/smart-proxy/agent/dist" -name '*.map' -delete
node -e "
const p=require('$ROOT/services/local-agent/package.json');
require('fs').writeFileSync('$STAGE/opt/smart-proxy/agent/package.json', JSON.stringify({name:p.name,version:p.version,type:'module',dependencies:p.dependencies},null,2));"
(cd "$STAGE/opt/smart-proxy/agent" && npm install --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
cp -r "$ROOT/apps/dashboard/dist/." "$STAGE/opt/smart-proxy/dashboard/"
for f in user-guide installation-guide troubleshooting security; do
  cp "$ROOT/docs/$f.md" "$STAGE/opt/smart-proxy/docs/"
  cp "$ROOT/docs/$f.md" "$STAGE/usr/share/doc/smart-proxy/"
done

if [ -d "$ROOT/docs/images" ]; then
  cp -r "$ROOT/docs/images" "$STAGE/opt/smart-proxy/docs/images"
  cp -r "$ROOT/docs/images" "$STAGE/usr/share/doc/smart-proxy/images"
fi
install -m 0755 "$ROOT/packaging/linux/smartproxy-launcher.sh" "$STAGE/opt/smart-proxy/bin/smartproxy"
ln -s /opt/smart-proxy/bin/smartproxy "$STAGE/usr/bin/smartproxy"
install -m 0644 "$ROOT/packaging/linux/smartproxy.service" "$STAGE/usr/lib/systemd/user/smartproxy.service"
install -m 0644 "$ROOT/packaging/linux/smart-proxy.desktop" "$STAGE/usr/share/applications/smart-proxy.desktop"
install -m 0644 "$ROOT/packaging/linux/smart-proxy.svg" "$STAGE/usr/share/icons/hicolor/scalable/apps/smart-proxy.svg"
install -m 0755 "$ROOT/packaging/linux/postinst" "$STAGE/DEBIAN/postinst"
install -m 0755 "$ROOT/packaging/linux/prerm" "$STAGE/DEBIAN/prerm"
cp "$ROOT/LICENSE" "$STAGE/usr/share/doc/smart-proxy/copyright"

SIZE_KB="$(du -sk "$STAGE" | cut -f1)"
cat > "$STAGE/DEBIAN/control" <<EOF
Package: smart-proxy
Version: $VERSION
Section: net
Priority: optional
Architecture: $ARCH
Depends: libglib2.0-bin, dconf-gsettings-backend, systemd, xdg-utils
Recommends: libsecret-tools, gnome-shell
Installed-Size: $SIZE_KB
Maintainer: Smart Proxy <smart-proxy@localhost>
Description: One-click local proxy for the GNOME desktop
 Runs a loopback-only HTTP/HTTPS proxy with DNS over HTTPS, optional upstream
 HTTP or SOCKS5 proxy, and safely backs up, applies and restores the GNOME
 system proxy settings. Never decrypts HTTPS or installs certificates.
EOF

find "$STAGE" -type d -exec chmod 0755 {} +
find "$STAGE" -type f ! -perm -u+x -exec chmod 0644 {} +
dpkg-deb --root-owner-group --build "$STAGE" "$OUT/smart-proxy_${VERSION}_${ARCH}.deb"
(cd "$OUT" && sha256sum "smart-proxy_${VERSION}_${ARCH}.deb" > "smart-proxy_${VERSION}_${ARCH}.deb.sha256")
echo "Built $OUT/smart-proxy_${VERSION}_${ARCH}.deb"
