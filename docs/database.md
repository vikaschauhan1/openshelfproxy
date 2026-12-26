# Database

SQLite file `~/.config/smart-proxy/smart-proxy.db` (mode 0600, created by Node's built-in `node:sqlite`, migrations tracked with `PRAGMA user_version`). It holds non-secret data only.

| Table | Purpose |
|---|---|
| `proxy_profiles` | Saved upstream profiles: name (unique), kind (`existing`/`phone`), protocol, host, port, auth flag, username, `secret_reference`, notes, timestamps |
| `connection_sessions` | One row per connected session: mode, final state, platform, proxy endpoint, start/end, error code |
| `connection_statistics` | Final byte and connection counters per session |

Not stored: passwords (system keyring, referenced by `secret_reference`), visited sites, URLs, headers, sharing credentials.

Not implemented: `application_settings` (settings stay in `settings.json`), `network_interfaces`, `configuration_backups` (backups stay in the 0600 `state.json` so restore works without the database or agent).

`node:sqlite` is marked experimental in Node 22 and prints a one-line warning at start. The package bundles Node 22.
