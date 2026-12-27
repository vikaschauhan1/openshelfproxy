# Release process

## Versioning

[Semantic Versioning](https://semver.org/). One version for the whole repository: `node scripts/release/bump-version.mjs X.Y.Z` sets it in the root, `services/*` and `apps/*` `package.json` files and refreshes `package-lock.json`. Then:

1. Move the "Unreleased" entries in `CHANGELOG.md` under `## X.Y.Z` and fill in the release-notes template.
2. `npm run typecheck && npm test && npm run build`.
3. Commit, tag `vX.Y.Z`, push the tag. `.github/workflows/release.yml` builds `.deb` (Ubuntu), `.exe` (Windows), `.dmg` (macOS arm64 and x64), writes `SHA256SUMS` and creates a **draft** GitHub release containing only artifacts from jobs that passed. Check that every expected platform is attached before publishing.

The workflows themselves have not been executed yet (NOT RUN).

## Signing prerequisites

No secrets live in the repository. Configure them as GitHub Actions secrets; builds without them succeed but are unsigned.

| Platform | Secrets / env | Notes |
|---|---|---|
| Windows | `WINDOWS_CERT_PFX_BASE64`, `WINDOWS_CERT_PASSWORD` | Code-signing certificate; `signtool.exe` signs the installer. Unsigned installers trigger SmartScreen. |
| macOS | `MACOS_CERT_P12_BASE64`, `MACOS_CERT_PASSWORD`, `MACOS_SIGN_IDENTITY` | "Developer ID Application" certificate. Node is signed with the hardened runtime and JIT entitlements (`packaging/macos/entitlements.plist`). |
| macOS notarization | `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD` | App-specific password; `notarytool` then `stapler`. |
| Linux | none yet | `.deb` and `.rpm` are not GPG-signed; verify with `SHA256SUMS`. |

All signing and notarization steps: NOT RUN.

## Upgrade and rollback (Ubuntu `.deb`) — NOT RUN

**Upgrade:** `sudo apt install ./smart-proxy_<new>_amd64.deb`. This upgrades in place. The old package's `prerm` stops the agent (which restores any proxy settings Smart Proxy had applied), and the new package starts at next login or with `systemctl --user start smartproxy`. Settings in `~/.config/smart-proxy` are preserved because packages never write there.

**Rollback:** `sudo apt install --allow-downgrades ./smart-proxy_<previous>_amd64.deb` using the previous `.deb`. Settings are preserved. If a proxy setting is left behind, run `smartproxy restore` (add `--force` only if you are sure).

Neither procedure has been run on a real machine. Before a release, test both on a clean VM: install N-1, connect, upgrade to N, confirm settings and restore, then roll back to N-1.

Windows: run the newer installer over the old one (it stops the agent and restores first); roll back by uninstalling and running the older installer. macOS: replace the app and open it once. Both NOT RUN.

## Package lifecycle test (needs root)

`bash tests/packaging/deb-lifecycle.sh OLD.deb NEW.deb` installs the old package, upgrades, rolls back, and uninstalls while connected, checking after each step that the service is active, your files in `~/.config/smart-proxy` are kept, and your proxy settings are exactly as before. It is NOT RUN as part of CI (CI has no GNOME session).

## Real Windows and macOS testing on GitHub (no machines needed)

`.github/workflows/platform-smoke.yml` runs on every push and can be started by hand (Actions tab, "Platform smoke (real OS)", Run workflow). On disposable Windows and macOS runners it:

1. runs the real agent from source and checks the OS's own proxy settings with native tools (`reg.exe`, `networksetup`): connect, real HTTP and HTTPS traffic, refusal of local and private addresses, exact restore after disconnect, restore after a hard kill, stale-session recovery at startup, and the watchdog;
2. builds the Windows installer, installs it silently, runs the same smoke test against the installed copy, then uninstalls and checks cleanup (`tests/platform/windows-installer-smoke.ps1`);
3. builds the unsigned `.dmg` on Apple Silicon and Intel, mounts it, runs the smoke test against the installed app, checks the LaunchAgents and KeepAlive, then runs the uninstall script (`tests/platform/macos-dmg-smoke.sh`).

You can run the same scripts on your own Windows or Mac VM: `node tests/platform/smoke.mjs` (after `npm run build`). They change the machine's proxy settings and restore them, so use a disposable machine. A green run proves the product works on those systems for the runner image tested. It does not cover signing, SmartScreen or Gatekeeper behaviour, or other OS versions.
