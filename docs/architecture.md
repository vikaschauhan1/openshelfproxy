# Architecture (version 1)

```text
Browser ──http://127.0.0.1:8765 (cookie, Host/Origin checked)──► Local agent (Node, systemd user service)
                                                                  ├─ API + WebSocket (/api/v1)
                                                                  ├─ SessionManager (state machine)
                                                                  ├─ ProxyEngine  (127.0.0.1:8080 or free port)
                                                                  │    └─ Dialer: direct (DoH + address guard) | HTTP upstream | SOCKS5 upstream
                                                                  └─ SystemProxyAdapter (GNOME / gsettings) + RecoveryStore
smartproxy CLI: start | restore [--force] | status | open
```

## Version 0.2 additions

- **SharingManager** (`sharing/`): second listener on one private LAN address (HTTP engine or `Socks5Engine`) with `SharingAccess` (subnet filter, credentials, one approved IP, lockout) and a `ClientRegistry` (per-device counters, revoke). A small setup-page server and QR generator run beside it.
- **NetworkMonitor** (`network/`): polls interfaces and notifies `SharingManager` (rebind) and `SessionManager` (re-check with backoff).
- **ProfileStore / HistoryStore** (`profiles/`): SQLite via `node:sqlite`; secrets stay in the keyring.
- **Adapters** (`adapters/{linux,windows,macos}` behind `createSystemProxyAdapter`): the only place that switches on the OS.

## Boundaries

- **Browser** never runs commands; it calls typed, schema-validated endpoints.
- **SessionManager** owns states (`DISCONNECTED → STARTING_PROXY → BACKING_UP_CONFIGURATION → WAITING_FOR_PERMISSION → CONFIGURING_SYSTEM_PROXY → CONNECTED → DISCONNECTING → RESTORING_CONFIGURATION`, plus `ERROR`, `RECOVERY_REQUIRED`). `CONNECTED` is only reported after read-back verification and an end-to-end CONNECT through the proxy.
- **ProxyEngine** listens on loopback only. Direct dialer: resolve (DoH) → reject blocked addresses → connect to the checked IP. Upstream dialers send the hostname to the upstream and never fall back to direct.
- **Adapter** reads/backs up/applies/verifies/restores every key in `org.gnome.system.proxy*`.
- **RecoveryStore** (`$XDG_STATE_HOME/smart-proxy/state.json`, 0600) is written *before* the first change and never overwritten while a backup is active.

## Files

- Settings: `$XDG_CONFIG_HOME/smart-proxy/settings.json` (0600)
- State/backup: `$XDG_STATE_HOME/smart-proxy/state.json` (0600)
- Admin token: `$XDG_RUNTIME_DIR/smart-proxy/admin-token` (0600)
