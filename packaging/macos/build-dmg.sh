#!/usr/bin/env bash
# Builds dist-mac/SmartProxy-<version>-<arch>.dmg. NOT RUN: written on Linux, never executed on macOS.
# Usage (on macOS, Node 22 for the same arch on PATH or NODE_BIN):  bash packaging/macos/build-dmg.sh
# Signing  (optional): SIGN_IDENTITY="Developer ID Application: Name (TEAMID)"
# Notarize (optional, needs signing): APPLE_ID, APPLE_TEAM_ID, APPLE_APP_PASSWORD (app-specific password)
# Missing credentials never fail the build; the steps are skipped with a message and the dmg is UNSIGNED.
set -euo pipefail

[ "$(uname -s)" = "Darwin" ] || { echo "This script must run on macOS (hdiutil, codesign)." >&2; exit 1; }
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$ROOT/packaging/macos"
NODE_BIN="${NODE_BIN:-$(command -v node)}"
NODE_VER="$("$NODE_BIN" -p 'process.versions.node')"
NODE_MAJOR="${NODE_VER%%.*}"
if ! [ "$NODE_MAJOR" -ge 20 ] 2>/dev/null; then
  echo "Bundled Node must be >= 20 (got $NODE_VER). Set NODE_BIN." >&2
  exit 1
fi
ARCH="$("$NODE_BIN" -p 'process.arch')"
VERSION="$("$NODE_BIN" -p "require('$ROOT/package.json').version")"

STAGE="$ROOT/build/mac-stage"
APP="$STAGE/Smart Proxy.app"
RES="$APP/Contents/Resources"
OUT="$ROOT/dist-mac"
DMG="$OUT/SmartProxy-$VERSION-$ARCH.dmg"
rm -rf "$STAGE" && mkdir -p "$APP/Contents/MacOS" "$RES"/{bin,node/bin,agent,dashboard,docs,launchd} "$OUT"

(cd "$ROOT" && npm run build)

install -m 0755 "$NODE_BIN" "$RES/node/bin/node"
cp -R "$ROOT/services/local-agent/dist" "$RES/agent/dist"
find "$RES/agent/dist" -name '*.map' -delete
"$NODE_BIN" -e "
const p=require('$ROOT/services/local-agent/package.json');
require('fs').writeFileSync('$RES/agent/package.json', JSON.stringify({name:p.name,version:p.version,type:'module',dependencies:p.dependencies},null,2));"
(cd "$RES/agent" && npm install --omit=dev --no-audit --no-fund --ignore-scripts >/dev/null)
cp -R "$ROOT/apps/dashboard/dist/." "$RES/dashboard/"
for f in user-guide installation-guide troubleshooting security; do cp "$ROOT/docs/$f.md" "$RES/docs/"; done

install -m 0755 "$HERE/smartproxy-launcher.sh" "$RES/bin/smartproxy"
install -m 0755 "$HERE/smartproxy-agent-run.sh" "$RES/bin/smartproxy-agent-run"
install -m 0644 "$HERE/com.smartproxy.agent.plist" "$HERE/com.smartproxy.watchdog.plist" "$RES/launchd/"
install -m 0755 "$HERE/app-main.sh" "$APP/Contents/MacOS/SmartProxy"
install -m 0755 "$HERE/uninstall.sh" "$STAGE/Uninstall Smart Proxy.sh"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Smart Proxy</string>
  <key>CFBundleDisplayName</key><string>Smart Proxy</string>
  <key>CFBundleIdentifier</key><string>com.smartproxy.app</string>
  <key>CFBundleExecutable</key><string>SmartProxy</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSUIElement</key><true/>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
</dict></plist>
PLIST
ln -s /Applications "$STAGE/Applications"

if [ -n "${SIGN_IDENTITY:-}" ]; then
  echo "Signing with: $SIGN_IDENTITY"
  codesign --force --options runtime --timestamp --entitlements "$HERE/entitlements.plist" --sign "$SIGN_IDENTITY" "$RES/node/bin/node"
  codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$RES/bin/smartproxy" "$RES/bin/smartproxy-agent-run"
  codesign --force --options runtime --timestamp --entitlements "$HERE/entitlements.plist" --sign "$SIGN_IDENTITY" "$APP"
  codesign --verify --strict --verbose=2 "$APP"
else
  echo "Signing skipped: SIGN_IDENTITY is not set. The app and dmg will be UNSIGNED and Gatekeeper will block them by default."
fi

rm -f "$DMG"
hdiutil create -volname "Smart Proxy" -srcfolder "$STAGE" -ov -format UDZO "$DMG"

if [ -n "${SIGN_IDENTITY:-}" ]; then codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG"; fi

if [ -n "${SIGN_IDENTITY:-}" ] && [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ] && [ -n "${APPLE_APP_PASSWORD:-}" ]; then
  xcrun notarytool submit "$DMG" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD" --wait
  xcrun stapler staple "$DMG"
else
  echo "Notarization skipped: needs SIGN_IDENTITY, APPLE_ID, APPLE_TEAM_ID and APPLE_APP_PASSWORD."
fi

(cd "$OUT" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256")
echo "Built $DMG"
