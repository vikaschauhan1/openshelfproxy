# SMART PROXY
## Cross-Platform Master Architecture, Implementation Plan, and GitHub Copilot Agent Prompt

**Document purpose:** This is the single source of truth for planning, implementing, testing, packaging, documenting, and releasing Smart Proxy.

**Intended use:** Place this file in the root of the repository as `SMART_PROXY_MASTER_PLAN.md`, then give it to GitHub Copilot Chat in Agent Mode. Copilot must read this document before making changes.

**Product objective:** Build a secure, cross-platform proxy management application controlled through a browser dashboard, backed by a locally installed agent and a real proxy engine. It must support Ubuntu/Linux, Windows, and macOS, with phone connectivity on Android and supported iOS configurations.

---

# PART 0 — VERSION 1 (BUILD THIS FIRST)

Where this part differs from a later part, this part wins for version 1. Later parts are the roadmap.

**Platform:** Ubuntu with the GNOME desktop. Record the tested versions.
**Language:** Node.js LTS and TypeScript only. No Go engine in version 1.
**UI:** React dashboard at `http://127.0.0.1:8765`, served by the agent.
**Feature:** Mode D, one-click local proxy.

**In scope:** HTTP proxy, HTTPS CONNECT, DNS over HTTPS, optional upstream HTTP or SOCKS5 proxy, GNOME system proxy backup/apply/restore, `systemd` user service, `.deb` package.

**Out of scope:** Windows, macOS, phone modes, LAN sharing, SOCKS5 server, TUN/full-device routing, HTTPS decryption. Never install a root certificate.

**User flow**
1. Install the `.deb` package and open Smart Proxy from the application menu.
2. Click **Connect**.
3. On first use, read the planned changes and click **Allow**.
4. The agent starts a proxy on `127.0.0.1` (try port 8080, otherwise any free port), backs up the current settings, sets the system proxy and verifies it.
5. **Disconnect** restores the previous settings.

The user never types an IP address or port. Cancel changes nothing. Permission can be revoked in Settings.

**System proxy (GNOME)**
- Use `gsettings` (`org.gnome.system.proxy` and its child schemas) with fixed argument lists, never a shell string.
- Back up every key before changing it, including mode, PAC URL, host, port and ignore list.
- Never overwrite an existing backup with Smart Proxy's own values.
- Keep `localhost`, `127.0.0.0/8`, `::1` and private ranges on the ignore list.
- No `sudo` is expected. If settings are locked or the desktop is unsupported, stop and explain.
- Terminal tools, `apt` and some applications ignore this setting. Say so in the UI.

**Proxy safety**
- Listen on loopback only. Other programs on this computer can use it.
- Refuse destinations that resolve to loopback, private, link-local or metadata addresses, and connect to the address that was checked.
- Set timeouts and a connection limit. Do not log full URLs, headers or credentials.

**Acceptance tests**
1. A clean Ubuntu install connects with one Allow click and no typed proxy settings.
2. HTTP and HTTPS sites load in Chrome and Firefox set to use system proxy settings.
3. Disconnect restores the exact previous settings, including an existing proxy or PAC file.
4. Killing the agent restores the settings within 5 seconds.
5. A forced reboot while connected does not leave the computer without internet after login.
6. Cancel on the permission dialog changes nothing.
7. The proxy and dashboard ports are unreachable from another device.
8. Requests through the proxy to `127.0.0.1`, `192.168.0.1` and `169.254.169.254` are refused.
9. With an upstream set, the exit IP is the upstream's IP.
10. With the upstream stopped, traffic fails with a clear error and never switches to a direct connection.

---

# PART A — INSTRUCTIONS TO GITHUB COPILOT

## 1. Your role

Act as a Principal Software Architect, Senior Network Engineer, Backend Engineer, Frontend Engineer, Linux/Windows/macOS Integration Engineer, QA Engineer, Security Engineer, and Release Engineer.

You are responsible for delivering a working product, not just a UI prototype or architecture document.

You must:
- Inspect the existing repository before changing it.
- Preserve useful existing code and conventions.
- Make evidence-based platform decisions.
- Implement incrementally in independently testable phases.
- Run relevant tests and builds after changes.
- Document setup, operation, limitations, and recovery.
- Never claim a feature works unless it has been implemented and verified.
- Never replace real networking functionality with mock responses in production code.
- Never silently change operating-system network settings.
- Never leave a system proxy, route, DNS setting, firewall rule, or TUN interface in a modified state after a normal disconnect or recoverable failure.

## 2. First action: repository assessment only

On the first run, perform **Phase 0 only**.

Do not start implementing application features until the user approves the assessment.

Inspect:
- Repository structure and current branch.
- Existing source code, package managers, build tools, and tests.
- Existing React, Node.js, Go, or native code that can be reused.
- Supported operating systems and architectures.
- Existing CI/CD workflows.
- Existing security and configuration practices.
- Current documentation.

Then create or update:
- `docs/architecture.md`
- `docs/technical-decisions.md`
- `docs/platform-compatibility.md`
- `docs/development-roadmap.md`
- `DEVELOPMENT_STATUS.md`

Return:
1. Repository findings.
2. Proposed architecture and component boundaries.
3. Proposed repository structure.
4. Dependency recommendations with reasons.
5. Platform-specific implementation approach.
6. Risks and unresolved technical questions.
7. Phase-by-phase task breakdown.
8. Test strategy.
9. Build and release strategy.
10. Phase 1 implementation plan.

Wait for approval before Phase 1.

## 3. Execution rules after approval

- Implement one phase at a time.
- Break phases into small tasks.
- Before each task, state the objective and expected files affected.
- Keep changes focused; avoid unrelated refactoring.
- Run formatting, linting, type checks, unit tests, integration tests, and relevant builds.
- Fix failures before declaring the task complete.
- Update `DEVELOPMENT_STATUS.md` after each work session.
- Update documentation when behavior, APIs, configuration, or setup changes.
- Use real integration tests where possible; clearly identify tests that require physical devices or elevated privileges.
- Do not ask for approval for every trivial code edit. Ask before destructive changes, privileged network changes, new external services, or material architecture changes.
- If an OS feature cannot be safely or reliably implemented, report it as unsupported or partially supported and explain why. Do not simulate success.
- Do not implement all phases in one large generation operation.

---

# PART B — PRODUCT DEFINITION

## 4. Product vision

Smart Proxy makes it easy to create, share, manage, and use proxy connections through a simple browser interface.

The normal user experience should be:

1. Install Smart Proxy once on a supported computer.
2. The Smart Proxy background service starts automatically at login.
3. Open the dashboard in Chrome, Firefox, Edge, or another supported browser.
4. Choose a connection mode.
5. Click **Connect**.
6. Smart Proxy detects the relevant network and validates or starts the proxy.
7. If operating-system changes are needed, explain them and ask for approval.
8. Display actual connection details and live status.
9. Configure a phone or other device using the displayed guide.
10. Click **Disconnect** to close the session and restore the previous configuration.

The core product must work locally without a cloud account, remote backend, or subscription.

## 5. Supported operating modes

### Mode A — Computer provides a proxy to another device

The computer uses its current internet connection and runs an authenticated proxy server. A phone or another client device connects to the computer's reachable LAN address and port.

Example format (illustrative only):
- Server: computer's actual reachable LAN IP or hostname.
- Port: selected/allocated at runtime.
- Protocol: HTTP proxy with HTTPS CONNECT, or SOCKS5.
- Credentials: generated for the sharing session.

Requirements:
- Detect usable network interfaces and routes.
- Bind only to a selected, reachable interface by default.
- Require authentication for network-accessible listeners. The one exception is the approved-device option below.
- Approved-device option: for phones that cannot send a password, the user may approve a single device IP address on a trusted private network. No password, off by default, expires when the session ends. Never approve a whole network or a public address, and warn that an IP address can be spoofed or reassigned.
- Use HTTP proxy for phone Wi-Fi settings; they do not offer SOCKS5.
- Restrict allowed client networks where practical.
- Show reachability diagnostics.
- Show actual endpoint details, not guessed values.
- Provide copy-to-clipboard connection details. A QR code only opens a setup page; phones generally do not apply proxy settings from it.
- Show connected clients and traffic statistics where available.
- Provide a way to revoke a client/session.

Do not assume the computer's loopback address or public IP is suitable for a phone on the LAN. Do not expose a proxy to the public internet by default.

### Mode B — Phone provides a proxy to the computer

The phone runs a compatible proxy-server application or supported service. The computer uses that phone endpoint as an upstream proxy.

Initial Android approach:
- Provide step-by-step instructions for a compatible Android proxy-server application, such as Every Proxy, while keeping the integration provider-neutral.
- Allow manual server address, port, protocol, username, and password.
- Test reachability and authentication before activation.
- Save profiles securely.
- Support reconnect and diagnostics.

iOS approach:
- Support manual use of compatible proxy endpoints and provide accurate instructions for supported iOS settings.
- Do not claim that iOS has a general built-in proxy-server feature.
- Do not claim that Smart Proxy can automatically create an iPhone proxy server unless a verified, supported implementation exists.
- Clearly distinguish an iPhone using a Wi-Fi proxy from an iPhone providing a proxy server.

USB tethering and reverse tethering are separate capabilities. Detect and support only verified configurations. Do not assume ordinary Android USB tethering makes the phone a proxy server or that reverse tethering works on every device.

### Mode C — Connect through an existing proxy provider

Allow a user to configure:
- HTTP proxy with HTTPS CONNECT support.
- HTTPS proxy, where supported by the selected engine.
- SOCKS5.
- Hostname or IP.
- Port.
- Optional username/password.
- Optional TLS verification settings, with secure verification enabled by default.

Features:
- Test connection.
- Validate authentication.
- Save, edit, activate, and delete profiles.
- Display clear error reasons.
- Store secrets securely.
- Never log passwords or include them in URLs.

### Mode D — One-click local proxy (version 1)

Smart Proxy starts a proxy on this computer and sets this computer's system proxy to it automatically, after the user's permission. It listens on loopback only and needs no proxy password. See Part 0.

#### What it can and cannot unblock

Traffic from a local proxy still leaves through this computer's internet connection.

| Type of block | Local proxy + DNS over HTTPS | With an upstream proxy outside the block |
|---|---|---|
| DNS-based block | Works | Works |
| Block by site name (TLS SNI) or IP address | Does not work | Works |
| Website refuses your country | Does not work | Works if the upstream is in an allowed country |

- Resolve names with DNS over HTTPS (RFC 8484), cached by TTL, with a primary and a fallback resolver.
- If both resolvers fail, report it. Use system DNS only if the user enabled that option.
- With an upstream proxy, send it the hostname so it resolves DNS. Still refuse local names and private IP literals.
- If the upstream fails, show an error. Never silently connect directly.
- Never show a site as unblocked unless a request to it succeeded.
- The user is responsible for following local law and network rules.

## 6. Two distinct traffic modes

Do not confuse these capabilities.

### System proxy mode

Configure the operating-system proxy setting where the OS and applications support it. Not every application honors system proxy settings.

Before making changes:
1. Read current settings.
2. Save a restorable backup.
3. Show the planned changes.
4. Ask the user for approval.
5. Apply changes.
6. Verify the result.
7. Restore the exact previous settings on disconnect.

### Full-device routing mode

An advanced, optional mode that routes supported device traffic through a TUN/VPN-style interface and the selected upstream proxy.

It requires a separate engineering implementation for:
- TUN interface lifecycle.
- Route management.
- DNS routing and leak prevention.
- IPv4 and IPv6.
- Loop prevention.
- Firewall integration where needed.
- Privilege management.
- Kill switch, only when explicitly enabled.
- Crash recovery and cleanup.

Do not claim every application or protocol can be proxied. Some apps use direct sockets, UDP, certificate pinning, custom DNS, or other behavior that needs specific support. Define exactly which traffic is supported and test it.

---

# PART C — CROSS-PLATFORM REQUIREMENTS

## 7. First-class desktop platforms

The same product and shared codebase must support:

1. Ubuntu and compatible Debian-based Linux distributions.
2. Other Linux distributions where dependencies and packaging are verified.
3. Windows 10/11, subject to current vendor support and tested editions.
4. macOS, subject to tested supported versions and Apple security requirements.

Ubuntu/Linux is a first-class development and test target, not a future add-on.

### Required deliverables by platform

| Platform | Distribution format | Background operation | Network integration |
|---|---|---|---|
| Ubuntu/Debian | `.deb` | `systemd` user service | Desktop proxy settings; NetworkManager when needed |
| Other Linux | AppImage and/or distro packages | `systemd` user service where available | Linux adapter; document distro limitations |
| Fedora/RHEL family | `.rpm` when validated | `systemd` user service | NetworkManager where available |
| Windows | `.exe` installer | Per-user background process started at login | Windows-specific adapter |
| macOS | `.dmg` installer and signed app bundle | LaunchAgent; separate privileged helper only if needed | macOS-specific adapter and permissions |

Do not state that every Linux distribution is supported merely because an AppImage launches. Publish a tested compatibility matrix.

### CPU architectures

Plan for:
- Linux x86_64.
- Linux ARM64 where dependencies and tests permit.
- Windows x64.
- Windows ARM64 only when all components and installers are verified.
- macOS Apple Silicon ARM64.
- macOS Intel x64 only if supported by the selected toolchain and tested.

Do not produce a release artifact for an architecture unless its build and smoke tests pass.

## 8. Shared code and platform-specific adapters

Keep shared product logic independent of operating-system APIs.

Define interfaces for:
- Network interface discovery.
- Default route discovery.
- Local address discovery.
- System proxy read/apply/restore.
- TUN lifecycle.
- Route and DNS configuration.
- Firewall management.
- Privilege escalation.
- Service installation/start/stop.
- Secure credential storage.
- OS notifications, if used.

Implement platform-specific adapters separately:
- `adapters/linux`
- `adapters/windows`
- `adapters/macos`

Each adapter must declare its capabilities. The frontend must render only features actually supported by the current platform and version.

Do not scatter `if (process.platform...)` checks throughout business logic. Centralize OS selection in the adapter layer.

## 9. Linux and Ubuntu specifics

For Ubuntu:
- Build and test `.deb` packages.
- Provide AppImage only after validating required runtime libraries and permissions.
- Run the agent as a `systemd` **user** service, because a system service cannot reliably change the desktop user's proxy settings. Use a separate privileged helper only for admin tasks.
- Integrate with NetworkManager where installed, but support a documented fallback or clearly report unsupported network-management environments.
- Use supported Linux mechanisms for system proxy settings; desktop environments differ, so detect the environment and capabilities.
- Handle root/admin operations through a narrow, auditable privileged helper or carefully designed polkit integration.
- Do not run the entire dashboard or general application as root.
- Do not execute arbitrary shell commands derived from browser input.
- Manage TUN, routes, DNS, and firewall rules through typed, validated operations.
- Back up the precise state before changes.
- Restore only settings owned by the current Smart Proxy session.
- Support service logs through journald and provide a user-friendly diagnostics export.
- Ensure uninstall does not remove user-created network settings or unrelated files.

Test on a clean Ubuntu installation as well as the developer environment.

## 10. Windows specifics

- Produce a signed `.exe` installer when signing credentials are available.
- Run the agent as a per-user background process started at login, because a Windows service runs outside the user's proxy settings. Use a separate elevated helper only for admin tasks.
- Keep UI/dashboard execution in the user's session.
- Implement Windows-specific proxy and route adapters.
- Request elevation only for operations that require it.
- Avoid running the whole app with administrator privileges.
- Implement uninstall and service cleanup.
- Verify restoration after service crash and reboot.

## 11. macOS specifics

- Produce a macOS app bundle and `.dmg`.
- Run the agent as a LaunchAgent in the user session. Use a privileged helper only for admin tasks.
- Respect macOS permissions, signing, notarization, and network-extension restrictions.
- Do not assume a normal process can create a system-wide VPN/TUN configuration without the required entitlement and user approval.
- Separate features available without a Network Extension from advanced features that require one.
- Clearly document unsupported capabilities.

---

# PART D — RECOMMENDED TECHNICAL ARCHITECTURE

## 12. Technology choices

Use these as the default choices; confirm versions and compatibility during Phase 0.

Version 1 runs the proxy inside the Node.js agent, as a separate module behind a `ProxyEngine` interface.

### Frontend
- React.
- TypeScript.
- Vite.
- Responsive design.
- Accessible controls and clear status indicators.

### Local agent
- Node.js LTS.
- TypeScript.
- Fastify or Express (choose one and document why).
- WebSocket for live events.
- SQLite for non-secret metadata and session records.

### Proxy engine
- Version 1: Node.js/TypeScript module.
- Later, only if measurements justify it: Go, run as a child process. Define its control protocol before building it.
- A maintained, well-reviewed proxy implementation or carefully scoped custom implementation.
- HTTP proxy and HTTPS CONNECT.
- SOCKS5.
- Upstream proxy support.
- Authentication and connection limits.
- Graceful shutdown and metrics.

Do not write cryptographic protocols or TLS implementations from scratch. Use maintained libraries and secure defaults.

### Packaging
Choose a packaging approach that produces a real, self-contained installable product for each target OS. Evaluate whether the Node.js agent should be bundled with a runtime or compiled/packaged in another maintainable way. If a Go engine is added later, compile it for each target OS/architecture.

The browser dashboard may be served locally by the agent. It does not require a permanently open desktop window.

## 13. High-level architecture

```text
Browser (Chrome / Firefox / Edge)
          |
          | http://127.0.0.1:8765, authenticated
          | WebSocket live events
          v
Smart Proxy Local Agent
  - API and authentication
  - Session state machine
  - Network discovery
  - Platform capability detection
  - Permission workflow
  - Configuration backup/recovery
  - Profile and settings management
          |
          +-----------------------+
          |                       |
          v                       v
     Proxy Engine           OS Adapter Layer
     - HTTP                  - Linux
     - CONNECT               - Windows
     - SOCKS5                - macOS
     - Upstream proxy        - System proxy
     - Auth                  - TUN/routes/DNS
     - Metrics               - Firewall/privileges
          |
          v
Network interfaces / upstream proxy / connected devices
```

## 14. Suggested repository structure

Adapt this structure to the existing repository rather than blindly overwriting it.

```text
smart-proxy/
├── apps/
│   └── dashboard/
│       ├── src/
│       │   ├── components/
│       │   ├── pages/
│       │   ├── features/
│       │   ├── hooks/
│       │   ├── services/
│       │   └── styles/
│       └── package.json
├── services/
│   ├── local-agent/
│   │   ├── src/
│   │   │   ├── api/
│   │   │   ├── auth/
│   │   │   ├── sessions/
│   │   │   ├── network/
│   │   │   ├── profiles/
│   │   │   ├── recovery/
│   │   │   ├── security/
│   │   │   └── telemetry/
│   │   └── package.json
│   └── proxy-engine/
│       ├── cmd/
│       ├── internal/
│       │   ├── http/
│       │   ├── socks5/
│       │   ├── upstream/
│       │   ├── auth/
│       │   ├── limits/
│       │   └── metrics/
│       └── go.mod
├── adapters/
│   ├── linux/
│   ├── windows/
│   └── macos/
├── shared/
│   ├── contracts/
│   ├── types/
│   └── protocol/
├── packaging/
│   ├── linux/
│   ├── windows/
│   └── macos/
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── networking/
│   ├── security/
│   └── recovery/
├── docs/
│   ├── architecture.md
│   ├── technical-decisions.md
│   ├── platform-compatibility.md
│   ├── api.md
│   ├── security.md
│   ├── installation-guide.md
│   ├── user-guide.md
│   ├── troubleshooting.md
│   └── development-roadmap.md
├── scripts/
│   ├── dev/
│   ├── test/
│   └── release/
├── SMART_PROXY_MASTER_PLAN.md
├── DEVELOPMENT_STATUS.md
└── README.md
```

---

# PART E — AGENT, API, DATA, AND NETWORK DESIGN

## 15. Local agent responsibilities

The local agent is the control plane and must:
- Start and stop the proxy engine.
- Own the connection state machine.
- Discover network interfaces and default routes.
- Select the interface based on user preference and reachability.
- Validate upstream endpoints.
- Create and close proxy sessions.
- Back up and restore OS settings.
- Request permissions through the appropriate platform mechanism.
- Detect network changes.
- Reconnect using bounded retry/backoff.
- Report actual status and errors.
- Maintain recoverable session metadata.
- Expose only narrow, typed operations to the browser.

Do not let the browser directly run shell commands or call privileged OS APIs.

## 16. Local API

Use a versioned API. Suggested endpoints:

```text
GET    /api/v1/health
GET    /api/v1/capabilities
GET    /api/v1/status

GET    /api/v1/network/interfaces
GET    /api/v1/network/active
POST   /api/v1/network/refresh

GET    /api/v1/profiles
POST   /api/v1/profiles
GET    /api/v1/profiles/:id
PUT    /api/v1/profiles/:id
DELETE /api/v1/profiles/:id
POST   /api/v1/profiles/:id/test

POST   /api/v1/sessions/connect
POST   /api/v1/sessions/disconnect
GET    /api/v1/sessions/current

GET    /api/v1/devices
POST   /api/v1/devices/:id/revoke

GET    /api/v1/statistics
GET    /api/v1/diagnostics
POST   /api/v1/recovery/restore
```

Use WebSocket events for:
- Agent status.
- Connection state transitions.
- Network changes.
- Connected/disconnected client devices.
- Traffic counters.
- Proxy engine events.
- Warnings and errors.

API requirements:
- Bind to loopback by default.
- Use a securely generated local pairing/session token.
- Validate `Origin` and `Host`.
- Protect against DNS rebinding and cross-origin requests.
- Require authentication for state-changing operations.
- Rate-limit sensitive endpoints.
- Validate all input with schemas.
- Do not expose arbitrary command execution.
- Do not put credentials in query strings.
- Do not expose secrets in status responses.

Serve the dashboard and API at `http://127.0.0.1:8765`. Local HTTPS certificates are not needed for version 1. If the port is busy, report it clearly.

Pairing: the application-menu launcher opens the dashboard with a short-lived, one-time code in the URL fragment. The dashboard exchanges it for an `HttpOnly`, `SameSite=Strict` session cookie and clears the fragment. Accept only the expected `Host` and `Origin`, including on WebSocket connections.

## 17. Connection state machine

Use explicit states:

```text
INITIALIZING
AGENT_READY
DISCONNECTED
DETECTING_NETWORK
VALIDATING_PROXY
BACKING_UP_CONFIGURATION
WAITING_FOR_PERMISSION
STARTING_PROXY
CONFIGURING_SYSTEM_PROXY
CONFIGURING_TUN
CONNECTED
RECONNECTING
DISCONNECTING
RESTORING_CONFIGURATION
ERROR
RECOVERY_REQUIRED
```

The UI must reflect the real state returned by the agent. Never display `CONNECTED` until the required proxy and routing checks have succeeded.

## 18. Connect lifecycle

1. Validate the requested mode and platform capabilities.
2. Detect network interfaces and routes.
3. Select the appropriate interface.
4. Start the local proxy or validate the supplied upstream proxy.
5. Verify the endpoint and authentication.
6. Create a unique session.
7. Capture a backup of every OS setting that may be changed.
8. Explain the planned changes.
9. Obtain user approval.
10. Apply the selected system proxy or full-device routing configuration.
11. Verify the effective configuration.
12. Start monitoring and live status reporting.
13. Mark the session connected only after successful verification.

If any step fails, roll back changes made during that attempt.

## 19. Disconnect and crash recovery

Normal disconnect:
1. Stop accepting new proxy connections.
2. Gracefully close active sessions.
3. Stop the proxy engine when no longer needed.
4. Remove only Smart Proxy-managed routes, DNS changes, firewall rules, and TUN interfaces.
5. Restore the exact previous proxy/network settings.
6. Verify restoration.
7. Revoke session credentials.
8. Mark the session disconnected.

Immediate restore (do not wait for the next start):
- Ubuntu: the user service sets `Restart=on-failure` and `ExecStopPost=` running `smartproxy restore`.
- Windows and macOS: a small watchdog process restores settings as soon as the agent exits unexpectedly.
- Power loss or forced reboot: run restore at login before anything else.
- `restore` must work without the dashboard or agent running, and be safe to run repeatedly.

Crash/reboot recovery:
- Persist enough metadata to identify application-owned changes.
- On agent startup, detect stale sessions.
- Compare current settings with the recorded backup and ownership markers.
- Restore safely where it is unambiguous.
- If restoration could overwrite a user's subsequent changes, do not blindly overwrite; enter `RECOVERY_REQUIRED` and provide a safe recovery flow.
- Never delete unrelated routes, firewall rules, or user proxy settings.

## 20. Network selection and failover

Detect:
- Wi-Fi.
- Ethernet.
- USB network interfaces.
- Default route.
- Interface state.
- Local IPv4/IPv6 addresses.
- Gateway and DNS where available.
- Network changes.

Allow user-configurable interface priority. A reasonable default is Ethernet, then Wi-Fi, then USB, but use actual reachability and user preference rather than blindly choosing the first interface.

On network change:
1. Detect interface/route change.
2. Re-evaluate the selected interface.
3. Re-check endpoint reachability.
4. Rebind a local server if necessary.
5. Update the displayed endpoint.
6. Revalidate upstream connectivity.
7. Reconnect if enabled.
8. Use bounded exponential backoff.
9. Report failure and preserve recoverability.

Do not silently change the user's selected network if doing so would disrupt the connection.

## 21. Data model

Use SQLite for metadata and non-secret settings. Store secrets in OS credential storage where available:
- Linux: Secret Service/libsecret where available; provide a documented secure fallback or disable persistent secret storage if no safe backend exists.
- Windows: Windows Credential Manager/DPAPI-backed storage.
- macOS: Keychain.

Suggested entities:

`proxy_profiles`
- id
- name
- protocol
- host
- port
- auth_enabled
- secret_reference
- created_at
- updated_at

`connection_sessions`
- id
- mode
- state
- platform
- selected_interface
- local_address
- proxy_endpoint
- started_at
- ended_at
- error_code

`network_interfaces`
- interface_id
- name
- type
- addresses
- is_up
- priority
- last_seen

`application_settings`
- key
- value
- updated_at

`configuration_backups`
- id
- session_id
- platform
- configuration_type
- protected_backup_reference
- created_at
- restored_at
- ownership_metadata

`connection_statistics`
- id
- session_id
- bytes_sent
- bytes_received
- active_connections
- recorded_at

Never store plaintext passwords in SQLite, logs, diagnostics exports, or frontend state longer than necessary.

---

# PART F — USER EXPERIENCE AND COMPLETE USER GUIDE

## 22. Dashboard screens

Build a clean, accessible, responsive dashboard.

### Home dashboard

Show:
- Agent status.
- Operating system and detected capabilities.
- Current internet status.
- Active network interface and local address.
- Current mode.
- Current proxy/routing mode.
- Connection status.
- Upload/download counters.
- Connected client devices.
- Connect and Disconnect actions.
- Clear errors and next steps.

### Choose connection mode

Provide four cards (version 1 shows only the first):
1. One-click local proxy.
2. Computer provides proxy.
3. Phone provides proxy.
4. Use existing proxy.

Each card must explain what it does in plain language.

### Computer provides proxy screen

Show:
- Selected interface.
- Reachable local IP address.
- Protocol.
- Port.
- Generated username/password.
- Copy controls.
- QR code that opens the phone setup page (it does not configure the phone).
- Approve-device control.
- Phone setup guide.
- Client connection status.
- Security warning if the endpoint is not restricted to a trusted network.

### Phone provides proxy screen

Show:
- Android setup guide.
- iPhone limitations and supported setup guide.
- Host/IP, port, protocol, username, password fields.
- Test Connection.
- Save Profile.
- Connect.

### Existing proxy screen

Show validated fields and a Test Connection action before activation.

### Settings

Include:
- Interface preference.
- Default protocol.
- Listening port preference.
- Auto-reconnect.
- Start agent at login/startup.
- System proxy versus full-device mode.
- Authentication/session expiry.
- Advanced diagnostics.
- Privacy and log retention.

### Diagnostics

Show actual:
- Agent health.
- Proxy engine health.
- Platform capabilities.
- Interface and route status.
- Upstream reachability.
- Authentication test result.
- System proxy status.
- TUN status, where applicable.
- Last error and recovery state.

Never show fake IPs, fake devices, or invented traffic values.

---

# PART G — STEP-BY-STEP END-USER MANUAL

## 23. Required user documentation

Create a complete, beginner-friendly guide at:

`docs/user-guide.md`

Also create:
- `docs/installation-guide.md`
- `docs/troubleshooting.md`
- `docs/security.md`

The user guide must be included in the application UI under a clearly visible **Help & User Guide** section. It must also be shipped with the installers and linked from the README.

Use screenshots or diagrams where useful. If screenshots cannot yet be generated, include clearly marked placeholders and instructions for capturing them after the UI is implemented. Do not invent screenshots of functionality that does not exist.

The Help section should include searchable topics, a table of contents, step-by-step instructions, platform tabs or clearly separated sections, common errors, and recovery instructions.

### 23.1 What Smart Proxy does

Explain in simple language:
- What a proxy is.
- What Smart Proxy does.
- Difference between a proxy server and a proxy client.
- Difference between system proxy and full-device routing.
- Why a background agent is required.
- Why a browser page alone cannot change system networking.
- Which devices and platforms are supported.
- What information is shared between connected devices.

### 23.2 Installation guide

Provide exact, tested instructions for each supported platform.

Ubuntu/Debian:
1. Download the correct `.deb` package.
2. Open it with the system package installer or follow the documented package installation command.
3. Complete installation.
4. Allow the required service/helper setup.
5. Open the browser dashboard.
6. Verify Agent Status shows Ready.
7. If installation fails, show the exact diagnostics path and recovery instructions.

Also explain AppImage installation and its limitations if offered.

Other Linux:
- State tested distributions.
- Explain `.rpm` or AppImage installation where supported.
- Explain systemd and permission requirements.

Windows:
1. Download the correct `.exe` installer.
2. Verify publisher/signature where available.
3. Run the installer.
4. Approve only the requested permissions.
5. Launch the background agent.
6. Open the dashboard.
7. Confirm readiness.

macOS:
1. Download the correct `.dmg`.
2. Install the app.
3. Explain signing/notarization and permission prompts.
4. Start the agent.
5. Open the dashboard.
6. Confirm readiness.

### 23.3 First launch

Explain:
1. Start Smart Proxy.
2. Wait for Agent Ready.
3. Open the dashboard URL.
4. Review detected operating system and capabilities.
5. Review the detected internet connection.
6. Select a connection mode.
7. Understand the permissions that may be requested.

Explain what to do if the dashboard cannot contact the agent.

### 23.4 Guide: Computer shares internet with Android

Write beginner-friendly steps:

1. Connect the computer and Android phone to a network that allows them to communicate, normally the same Wi-Fi/LAN.
2. Open Smart Proxy.
3. Select **Computer provides proxy**.
4. Select the computer's active network interface.
5. Choose HTTP proxy (use SOCKS5 only with a client app that supports it).
6. Click Connect.
7. Review the permission/change summary.
8. Approve the requested system changes, if any.
9. Wait until the proxy endpoint is verified and shown as ready.
10. Copy the endpoint details, or scan the QR code to open the setup page.

Android instructions:
1. Open Android Settings.
2. Open Wi-Fi/Internet settings.
3. Select the connected Wi-Fi network.
4. Open Edit/Advanced network options.
5. Find Proxy.
6. Select Manual.
7. Enter the Smart Proxy server address and port.
8. Save.
9. Android's Wi-Fi proxy screen has no username or password fields, so approve the phone's IP address in Smart Proxy.
10. Test connectivity.

Important:
- Android settings vary by manufacturer and Android version.
- To keep password authentication, use a client application that supports it.
- This Wi-Fi proxy setup generally applies to that Wi-Fi connection and does not automatically cover mobile data.
- The phone and computer must be mutually reachable.

Include troubleshooting for:
- Wrong IP.
- Wrong port.
- Client isolation on Wi-Fi.
- Firewall blocking the proxy.
- Authentication unsupported by the phone's native settings.
- Computer sleep or network change.

### 23.5 Guide: Computer shares internet with iPhone

Explain:
1. Connect iPhone and computer to a network that allows local communication.
2. Start Computer provides proxy.
3. Copy the verified server address and port.
4. On iPhone, open Settings → Wi-Fi.
5. Tap the information button beside the connected network.
6. Find HTTP Proxy → Configure Proxy.
7. Select Manual.
8. Enter server and port.
9. Save and test.

Explain that menu names may differ by iOS version. iOS manual proxy settings offer an Authentication switch for a username and password; verify it on tested versions. Do not imply this configuration covers cellular data or every application.

### 23.6 Guide: Android shares internet with computer

Explain:
1. Install a compatible Android proxy-server application from a trusted source.
2. Review its permissions and security.
3. Start its HTTP or SOCKS server.
4. Identify the address and port it displays.
5. Ensure the computer can reach the phone over Wi-Fi or a supported USB network path.
6. In Smart Proxy, choose **Phone provides proxy**.
7. Enter the address, port, protocol, and optional credentials.
8. Click Test Connection.
9. Resolve any diagnostic errors.
10. Save the profile if desired.
11. Choose system proxy or supported full-device mode.
12. Approve changes and connect.
13. Verify traffic through the selected upstream proxy.

Explain that Android proxy-server applications may show different addresses for Wi-Fi, mobile data, and USB. The correct reachable address must be selected.

### 23.7 Guide: iPhone as a proxy source

Clearly explain the actual limitations:
- iOS Wi-Fi settings can configure an HTTP proxy for the iPhone to use.
- That does not mean iOS is automatically running a proxy server for a computer.
- Smart Proxy can accept an endpoint from a compatible third-party service, but a general-purpose iPhone proxy-server mode must not be advertised unless implemented and tested.
- Provide only verified, supported alternatives.

### 23.8 Guide: Use an existing proxy provider

Explain:
1. Obtain the proxy hostname/IP, port, protocol, and credentials from the provider.
2. Select Existing Proxy.
3. Enter the details.
4. Click Test Connection.
5. Review the result.
6. Save the profile securely if desired.
7. Select system proxy or full-device mode.
8. Connect.
9. Disconnect when finished.

Warn users to use trusted proxy providers and understand the provider's privacy policy.

### 23.9 System proxy versus full-device mode

Explain with examples:
- System proxy affects only applications that honor OS proxy settings.
- Full-device routing is advanced and requires additional permissions and platform support.
- Some apps or traffic types may bypass a proxy.
- DNS and IPv6 behavior must be tested.
- A successful browser test does not prove every application is routed.

### 23.10 Disconnect guide

Explain:
1. Return to the Smart Proxy dashboard.
2. Click Disconnect.
3. Wait for active sessions to close.
4. Wait for network configuration restoration.
5. Confirm Disconnected.
6. Confirm the previous system proxy/network settings are restored.
7. If Recovery Required appears, follow the guided recovery steps.

Explain that users should not manually delete network settings while Smart Proxy is actively managing them.

### 23.11 Network switching and automatic reconnect

Explain:
- What happens when Wi-Fi changes.
- What happens when Ethernet is unplugged.
- What happens when a phone proxy becomes unavailable.
- How automatic reconnect works.
- How to manually retry.
- Why a new IP/port may be displayed after a network change.

### 23.12 Help, diagnostics, and recovery

Provide instructions for:
- Agent not running.
- Dashboard cannot connect.
- Proxy engine failed to start.
- Port already in use.
- Phone cannot reach computer.
- Computer cannot reach phone.
- Authentication failure.
- Internet unavailable.
- Network changed.
- Permission denied.
- TUN unavailable.
- DNS failure.
- Stale session.
- Configuration restoration failed.

Provide a safe diagnostics export that excludes passwords, tokens, and sensitive content.

### 23.13 Privacy and security guide

Explain:
- What local information the agent reads.
- What information is stored.
- Where credentials are stored.
- How proxy authentication works.
- Why LAN-only binding is the default.
- Risks of sharing a proxy with unknown devices.
- Why public proxy exposure is disabled by default.
- How to revoke clients and delete saved profiles.
- What a proxy provider may be able to observe.
- Why Smart Proxy must not be described as an anonymity or security guarantee.

### 23.14 FAQ

Include:
- Does Smart Proxy require internet access to start?
- Does it require a cloud account?
- Can I use it without installing an app on my phone?
- Can my phone use the computer's internet?
- Can my computer use the phone's internet?
- Does it work on Ubuntu?
- Does it work on Windows?
- Does it work on macOS?
- Does it work over USB?
- Does it support Android?
- Does it support iPhone?
- Does it change my original network settings?
- What happens when I disconnect?
- Does system proxy route every application?
- What is full-device routing?
- Why does my phone show a different IP?
- Why does a proxy work on Wi-Fi but not mobile data?

All answers must match implemented behavior and platform limitations.

---

# PART H — SECURITY AND PRIVILEGE BOUNDARIES

## 24. Security baseline

- Bind the local dashboard API to loopback by default.
- Use a secure pairing/session token.
- Validate Origin and Host headers.
- Prevent DNS rebinding and CSRF-style local API attacks.
- Require authentication for state-changing operations.
- Validate all input.
- Apply rate limits.
- Never provide arbitrary shell execution through the API.
- Generate strong random proxy credentials.
- Require authentication for network-accessible proxy listeners, except for a single approved device on a trusted private network (see Mode A).
- Restrict listener interfaces and client networks.
- Prevent open-proxy behavior.
- Prevent access to sensitive local services and cloud metadata endpoints through the proxy.
- Apply timeouts and connection limits.
- Protect stored secrets with OS credential storage.
- Redact secrets from logs and exports.
- Use maintained dependencies and scan them.
- Define a responsible update process.

## 25. Privileged operations

Do not run the entire Node.js agent or dashboard as root/Administrator.

Use a narrow privileged helper or native service boundary for operations that genuinely require elevation.

The helper must:
- Expose a small set of typed operations.
- Validate all parameters.
- Enforce allowed interface/route/configuration operations.
- Never accept arbitrary commands.
- Log auditable operation metadata without secrets.
- Require appropriate OS authorization.
- Clean up resources it owns.
- Be independently tested.

---

# PART I — TESTING AND ACCEPTANCE

## 26. Unit tests

Test:
- Input validation.
- Profile handling.
- State transitions.
- Network selection.
- Retry/backoff.
- Credential lifecycle.
- Configuration backup metadata.
- Restore logic.
- Platform capability reporting.

## 27. Proxy integration tests

Test:
- HTTP proxy requests.
- HTTPS CONNECT tunnelling.
- SOCKS5.
- Upstream HTTP proxy.
- Upstream SOCKS5 proxy.
- Authentication success/failure.
- Timeout handling.
- Connection limits.
- Graceful shutdown.
- Traffic counters.

Use a local controlled test server where possible. Do not rely solely on an external website.

## 28. Platform integration tests

Ubuntu/Linux:
- Agent service install/start/stop.
- NetworkManager detection.
- Supported desktop proxy configuration.
- Backup and restoration.
- TUN and route operations where implemented.
- Package install/uninstall.
- Reboot and stale-session recovery.

Windows:
- Installer and service lifecycle.
- Proxy backup/restoration.
- Permission elevation.
- Network changes.
- Uninstall cleanup.

macOS:
- App installation and signing workflow.
- launchd lifecycle.
- Supported proxy configuration.
- Permission and entitlement behavior.
- Cleanup and recovery.

## 29. Device tests

Where physical devices are available, test:
- Android using computer proxy over Wi-Fi.
- iPhone using computer proxy over Wi-Fi.
- Computer using Android proxy over Wi-Fi.
- Supported USB network configurations.
- Client isolation and firewall scenarios.
- Authentication compatibility.

Mark device-dependent tests as `NOT RUN` if no device is available. Never mark them passed based on assumptions.

## 30. Recovery and security tests

Test:
- Agent crash during active connection.
- Proxy engine crash.
- Computer reboot.
- Network interface change.
- Disconnect during setup.
- Disconnect during active traffic.
- Failed permission request.
- Failed restoration.
- Unauthorized API request.
- Untrusted browser origin.
- Invalid credentials.
- Open-proxy prevention.
- Credential leakage.
- SSRF and local-network access controls.
- Stale session recovery.

## 31. Definition of done

A phase is complete only when:
- Code is implemented.
- Relevant tests pass.
- Platform limitations are documented.
- User-facing errors are understandable.
- Documentation is updated.
- No known critical regression remains.
- `DEVELOPMENT_STATUS.md` is updated with evidence.

The product is release-ready only when each advertised platform and feature has passed its corresponding build, install, smoke, integration, and recovery tests.

---

# PART J — DEVELOPMENT MILESTONES

## 32. Phase 0: Short assessment

Inspect the repository, confirm the version 1 design against Part 0, and list risks and the Phase 1 tasks. No feature code. Wait for approval.

## 33. Phase 1: One-click local proxy on Ubuntu (version 1)

Build in this order, testing each step:
1. Project setup, TypeScript strict mode, logging.
2. HTTP and CONNECT proxy with limits and address checks.
3. DNS over HTTPS resolver.
4. GNOME system proxy backup, apply, verify and restore, plus `smartproxy restore`.
5. `systemd` user service and crash recovery.
6. Authenticated local API, WebSocket and React dashboard with permission dialog.
7. Optional upstream HTTP and SOCKS5 proxy.
8. `.deb` package, install and troubleshooting guides.

Version 1 keeps settings in a protected JSON file; SQLite comes with profiles in Phase 3. Store an upstream password in Secret Service, or ask for it each session if unavailable.

Acceptance: all tests in Part 0 pass.

## 34. Phase 2: Computer as proxy server

HTTP, HTTPS CONNECT, SOCKS5, authentication, approved devices, LAN interface discovery, listener binding, client restrictions, traffic statistics, copy controls and setup-page QR code.

Acceptance: a second device reaches a controlled external test endpoint through the computer.

## 35. Phase 3: Phone as upstream and saved profiles

Manual endpoint entry, HTTP and SOCKS5 upstream, credentials, testing, profiles, SQLite, Android instructions, reconnect and diagnostics.

Acceptance: computer traffic demonstrably uses an Android-provided proxy.

## 36. Phase 4: Windows and macOS

Native system proxy adapters, background processes, watchdogs, installers and signing.

Acceptance: the Phase 1 tests pass on each platform.

## 37. Phase 5: Network changes and USB

Interface monitoring, Wi-Fi/Ethernet switching, USB detection, supported tethering, rebinding, retry with backoff and recovery.

Acceptance: supported changes are handled without stale configuration.

## 38. Phase 6: Full-device routing

Per-platform TUN and routing: DNS, IPv4/IPv6, loop prevention, firewall, privileges, kill switch, restore and recovery.

Acceptance: traffic from documented applications follows the selected route, and all settings are safely restored.

## 39. Phase 7: Release engineering

CI build matrix, `.deb`, validated AppImage/RPM, `.exe`, `.dmg`, signing, versioning, release notes, upgrade and rollback tests, and the user guide inside the product.

Acceptance: a clean machine can install, use, update and uninstall using the documented steps.

---

# PART K — BUILD AND RELEASE ENGINEERING

## 40. Cross-platform build pipeline

Create CI workflows that:
- Build each supported OS independently.
- Build each supported architecture independently.
- Run unit tests and static checks.
- Build Go binaries for target platforms, if the Go engine is added.
- Build and package the dashboard and agent.
- Generate checksums.
- Run package validation and smoke tests.
- Publish artifacts only for targets that pass.

Suggested build targets:
- `build:linux`
- `build:ubuntu-deb`
- `build:linux-appimage`
- `build:linux-rpm`
- `build:windows`
- `build:macos`

Do not try to produce a Windows `.exe` as the only release output. Do not assume a Windows executable runs natively on Ubuntu.

Prefer native CI runners for platform-specific packaging and signing. Cross-compilation may be used for suitable components, but final installers must be validated on their target OS.

## 41. Installation and uninstallation

Installers must:
- Install the agent and proxy engine (one Node.js package in version 1).
- Register the correct background service.
- Set safe default permissions.
- Create required local data directories.
- Avoid enabling a network proxy during installation.
- Provide a dashboard launch/open action.
- Include Help & User Guide.
- Support clean uninstall.

Uninstall must:
- Stop services.
- Close proxy listeners.
- Remove application-owned routes/firewall/TUN resources.
- Restore application-owned network settings where safe.
- Preserve user-created profiles only if the user chooses to retain them.
- Never remove unrelated system configuration.

---

# PART L — REQUIRED DOCUMENTATION AND STATUS MANAGEMENT

## 42. Documentation files

Maintain:
- `README.md` — project overview and quick start.
- `SMART_PROXY_MASTER_PLAN.md` — this master plan.
- `DEVELOPMENT_STATUS.md` — live progress and evidence.
- `docs/architecture.md`
- `docs/technical-decisions.md`
- `docs/platform-compatibility.md`
- `docs/api.md`
- `docs/database.md`
- `docs/security.md`
- `docs/installation-guide.md`
- `docs/user-guide.md`
- `docs/troubleshooting.md`
- `docs/development-roadmap.md`

## 43. DEVELOPMENT_STATUS.md format

Keep this file current:

```markdown
# Smart Proxy Development Status

## Current phase
## Current task
## Overall status

## Completed
- [ ] ...

## In progress
- [ ] ...

## Pending
- [ ] ...

## Platform status
| Platform | Build | Install | Proxy server | System proxy | Full routing |
|---|---|---|---|---|---|

## Tests
| Test suite | Result | Evidence |
|---|---|---|

## Known issues
## Security concerns
## Decisions required
## Next recommended task
## Last updated
```

Use `PASS`, `FAIL`, `NOT RUN`, or `BLOCKED`; do not use vague completion claims.

---

# PART M — FINAL COPILOT START COMMAND

After adding this document to the repository, paste the following into GitHub Copilot Agent Mode:

> Read `SMART_PROXY_MASTER_PLAN.md` completely. Treat it as the product requirements and implementation source of truth.
>
> Part 0 defines version 1: a one-click local proxy on Ubuntu, in Node.js/TypeScript with a React dashboard. Later parts are the roadmap; do not build them yet.
>
> Start with Phase 0 only. Inspect the repository, confirm the version 1 design, list risks and give a detailed Phase 1 task plan. Wait for my approval before coding.
>
> After approval, work through Phase 1 one task at a time. Run tests, verify real behavior, update documentation and maintain `DEVELOPMENT_STATUS.md`. Never fake a successful connection or claim unsupported functionality.

---

# FINAL PRODUCT PRINCIPLE

Smart Proxy must be one product with a shared codebase and platform-specific implementations.

It must not be a Windows-only application with an Ubuntu compatibility workaround.

The browser dashboard provides one consistent user experience. The local agent and native adapters perform the real networking work on each operating system.

The final product should make proxy creation, sharing, connection, diagnostics, and restoration understandable to a non-technical user through one guided application.