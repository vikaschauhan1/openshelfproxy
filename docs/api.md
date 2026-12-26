# Local API (v1)

Base URL `http://127.0.0.1:8765/api/v1`. All endpoints except `health`, `auth/*` need the session cookie. State-changing requests also need an `Origin` equal to the dashboard origin. Errors are `{ "error": { "code", "message" } }`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | `{ ok, version }`, no auth |
| POST | `/auth/pairing` | Launcher only. `Authorization: Bearer <admin token>`, no `Origin`. Returns a one-time `code`. |
| POST | `/auth/exchange` | `{ code }` → sets the session cookie |
| POST | `/auth/logout` | Ends the session |
| GET | `/capabilities` | Platform, adapter support, modes, notes |
| GET | `/status`, `/sessions/current` | State, proxy endpoint, upstream, error, stats |
| GET | `/statistics` | Connection and byte counters |
| POST | `/sessions/plan` | Planned system changes (no changes made) |
| POST | `/sessions/connect` | `{ approve?, upstreamPassword? }`. `409 PERMISSION_REQUIRED` with `plan` when permission is needed. |
| POST | `/sessions/disconnect` | Stops the proxy and restores settings |
| POST | `/recovery/restore` | `{ force? }` for `RECOVERY_REQUIRED` |
| GET/PUT | `/settings` | `allowSystemDnsFallback`, `preferredPort` |
| POST | `/settings/revoke-permission` | Withdraw permission (disconnected only) |
| PUT/DELETE | `/upstream` | `{ type: "http"\|"socks5", host, port, username?, password? }` |
| POST | `/upstream/enabled` | `{ enabled }` |
| POST | `/upstream/test` | Same body as PUT; tries a test connection |
| GET | `/diagnostics` | Agent health, capabilities, status, DNS counters (no secrets) |
| GET (WebSocket) | `/events` | Pushes `{ type: "status", data }` on every change and every 2 s |

States: `INITIALIZING, DISCONNECTED, STARTING_PROXY, BACKING_UP_CONFIGURATION, WAITING_FOR_PERMISSION, CONFIGURING_SYSTEM_PROXY, VALIDATING_PROXY, CONNECTED, DISCONNECTING, RESTORING_CONFIGURATION, ERROR, RECOVERY_REQUIRED`. `CONNECTED` is reported only after the system settings are read back and a CONNECT through the proxy has succeeded.

## Additional endpoints (v0.2)

| Method | Path | Purpose |
|---|---|---|
| GET | `/network/interfaces` | Real interfaces (type, address, CIDR, default route, private) and the recommended one |
| GET | `/network/active` | Default-route interface |
| POST | `/network/refresh` | Re-read interfaces |
| GET | `/sharing/status` | State, endpoint, setup URL, approved device, clients, stats, reachability, warnings (no secrets) |
| POST | `/sharing/start` | `{ protocol: "http"\|"socks5", interfaceName?, approvedDevice?, upstreamPassword? }` |
| POST | `/sharing/stop` | Stop sharing |
| GET | `/sharing/credentials` | Generated username/password (only while running) |
| GET | `/sharing/qr` | SVG QR code that opens the phone setup page |
| POST | `/sharing/approve` | `{ ip: string\|null }` approve or remove one device |
| GET | `/devices` | Connected devices |
| POST | `/devices/:id/revoke` | Disconnect and block a device |
| GET/POST | `/profiles` | List (no secrets) / create |
| GET/PUT/DELETE | `/profiles/:id` | Read / update / delete |
| POST | `/profiles/:id/test` | Step-by-step diagnosis: reachable, login, internet |
| POST | `/profiles/:id/activate` | Use as the upstream (disconnected only) |
| GET | `/history` | Recent sessions (no destinations) |
| POST | `/sessions/reconnect` | Re-check the connection with bounded backoff |
| GET/PUT | `/settings` | now also `autoReconnect`, `interfacePreference` |

`/upstream/test` now returns `{ ok, code: OK\|UNREACHABLE\|AUTH_FAILED\|REFUSED\|NO_INTERNET, message, steps[], hint? }`. `/capabilities` lists the four modes and `fullDeviceRouting.supported: false`. The WebSocket also pushes `{ type: "sharing", data }`.
