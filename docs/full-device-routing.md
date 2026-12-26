# Full-device routing (Phase 6): status and design

**Status: not implemented.** The agent reports `fullDeviceRouting.supported: false` and the dashboard does not offer it. Smart Proxy changes only the system proxy setting; programs that ignore it are not covered.

## Why it is not built

Routing all traffic needs a TUN interface, a user-space TCP/IP stack that turns packets into proxy connections, route and DNS changes, IPv6 handling, loop prevention, and an administrator-level helper. A mistake leaves a computer without internet or leaking traffic. It cannot be built safely without disposable test machines per OS and a tested privileged helper, and nothing here may pretend otherwise.

## Requirements before implementation

1. **Privileged helper:** a separate small root (Linux, via polkit) / elevated (Windows) / privileged-helper (macOS) process with a typed operation list (create TUN, add/remove route, set/restore DNS, add/remove firewall rule), no arbitrary commands, audit log, and cleanup of everything it created.
2. **Packet to proxy engine:** a maintained user-space stack (for example tun2socks-style) feeding the existing proxy engine and upstream dialers, TCP first; UDP/QUIC and DNS must be defined explicitly.
3. **Loop prevention:** the upstream and DoH sockets must bypass the TUN (policy routing / bound interface).
4. **DNS and IPv6:** DNS through DoH or the upstream, no leaks, IPv6 either routed or blocked on purpose, tested.
5. **Kill switch** only when explicitly enabled, with a visible way out.
6. **Recovery:** state persisted before any change; restore at agent start, at login, and from a watchdog; `RECOVERY_REQUIRED` rather than overwriting user changes (the existing `restore` design applies).
7. **Tests:** per-OS VM tests for apply, connect, traffic from documented applications, DNS and IPv6 leak checks, crash, reboot, restore.
8. **macOS:** a Network Extension entitlement and notarization are required for a supported VPN-style implementation.

Until these exist, Phase 6 stays out of the product.
