import { useCallback, useEffect, useState } from "react";
import { api, ApiError, fmtBytes, type NetInterface, type SharingStatus } from "./api";

function Copy({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500); })}>
      {done ? "Copied" : "Copy"}
    </button>
  );
}

export function SharingPanel() {
  const [st, setSt] = useState<SharingStatus | null>(null);
  const [ifaces, setIfaces] = useState<{ interfaces: NetInterface[]; recommended: string | null } | null>(null);
  const [iface, setIface] = useState("");
  const [protocol, setProtocol] = useState<"http" | "socks5">("http");
  const [approve, setApprove] = useState("");
  const [creds, setCreds] = useState<{ username: string; password: string } | null>(null);
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setSt(await api<SharingStatus>("GET", "/sharing/status"));
    } catch { /* the main page shows connection problems */ }
  }, []);
  const loadIfaces = useCallback(async () => {
    const r = await api<{ interfaces: NetInterface[]; recommended: string | null }>("POST", "/network/refresh", {});
    setIfaces(r);
    setIface((cur) => cur || r.recommended || "");
  }, []);
  useEffect(() => {
    void refresh();
    void loadIfaces();
    const t = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(t);
  }, [refresh, loadIfaces]);
  useEffect(() => {
    if (st?.state === "RUNNING" && !creds) void api<{ username: string; password: string }>("GET", "/sharing/credentials").then(setCreds).catch(() => undefined);
    if (st?.state === "STOPPED") { setCreds(null); setShow(false); }
  }, [st?.state, creds]);

  const act = async (f: () => Promise<unknown>) => {
    setMsg(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setMsg(e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  if (!st) return <p>Loading…</p>;
  const running = st.state === "RUNNING";
  return (
    <section className="card" aria-labelledby="share">
      <h2 id="share">Computer provides proxy</h2>
      <p>Other devices on your Wi-Fi or LAN, such as a phone, can use this computer's internet connection through Smart Proxy. It never listens on public addresses, and only devices on the same private network can connect.</p>
      {msg && <div className="notice error" role="alert">{msg}</div>}
      {st.error && <div className="notice warn"><strong>{st.error.code === "NETWORK_LOST" ? "Network lost" : "Could not start"}</strong><div>{st.error.message}</div></div>}

      {!running && st.state !== "REBINDING" && (
        <form onSubmit={(e) => { e.preventDefault(); void act(() => api("POST", "/sharing/start", { protocol, ...(iface ? { interfaceName: iface } : {}), ...(approve.trim() ? { approvedDevice: approve.trim() } : {}) })); }}>
          <label>Network to share on
            <select value={iface} onChange={(e) => setIface(e.target.value)}>
              {ifaces?.interfaces.length === 0 && <option value="">No network found</option>}
              {ifaces?.interfaces.map((i) => (
                <option key={`${i.name}${i.address}`} value={i.name} disabled={!i.isPrivate || i.type === "virtual"}>
                  {i.name} ({i.type}) {i.address}{i.isDefaultRoute ? " · in use for internet" : ""}{!i.isPrivate ? " · public, not allowed" : i.type === "virtual" ? " · virtual" : ""}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Protocol</legend>
            <label className="check"><input type="radio" checked={protocol === "http"} onChange={() => setProtocol("http")} /> HTTP proxy (works with phone Wi-Fi settings, recommended)</label>
            <label className="check"><input type="radio" checked={protocol === "socks5"} onChange={() => setProtocol("socks5")} /> SOCKS5 (only for apps that support it)</label>
          </fieldset>
          <label>Approve one device without a password (optional)
            <input value={approve} onChange={(e) => setApprove(e.target.value)} placeholder="e.g. 192.168.1.23" inputMode="decimal" />
          </label>
          <p className="hint">Android's Wi-Fi proxy screen has no username or password fields, so approve your phone's address here. Approving one address is not secure on its own: an address can be copied or reassigned. Use it only on a network you trust, and stop sharing when finished. Never a whole network.</p>
          <div className="actions"><button className="primary" disabled={busy || !iface}>Start sharing</button></div>
        </form>
      )}

      {st.state === "REBINDING" && <p aria-live="polite">The network changed. Re-establishing sharing…</p>}

      {running && st.endpoint && (
        <>
          <div className="notice ok"><strong>Sharing is on</strong><div>{st.reachability?.reachableOnThisComputer ? "The proxy answers on this computer's network address." : "The proxy did not answer on this computer's network address. Check the firewall."}</div></div>
          <dl className="details">
            <dt>Type</dt><dd>{st.protocol === "http" ? "HTTP proxy" : "SOCKS5 proxy"}</dd>
            <dt>Server</dt><dd><code>{st.endpoint.host}</code> <Copy value={st.endpoint.host} label="server" /></dd>
            <dt>Port</dt><dd><code>{st.endpoint.port}</code> <Copy value={String(st.endpoint.port)} label="port" /></dd>
            <dt>Network</dt><dd>{st.interface?.name} ({st.interface?.type}), {st.interface?.cidr}</dd>
            {creds && (<>
              <dt>Username</dt><dd><code>{creds.username}</code> <Copy value={creds.username} label="username" /></dd>
              <dt>Password</dt><dd><code>{show ? creds.password : "••••••••••••••••"}</code> <button type="button" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"}</button> <Copy value={creds.password} label="password" /></dd>
            </>)}
          </dl>
          {st.reachability && <p className="hint">{st.reachability.note}</p>}
          <div className="qr">
            <img src={`/api/v1/sharing/qr?${st.endpoint.port}`} alt="QR code that opens the phone setup page" width={160} height={160} />
            <p className="hint">Scan this with your phone camera to open a setup page with the server, port and steps. It does not configure the phone and does not contain the password. Setup page: <code>{st.setupUrl}</code></p>
          </div>
          <h3>Approved device</h3>
          {st.approvedDevice ? <p><code>{st.approvedDevice}</code> may connect without a password. <button onClick={() => void act(() => api("POST", "/sharing/approve", { ip: null }))}>Remove approval</button></p> : (
            <form onSubmit={(e) => { e.preventDefault(); void act(() => api("POST", "/sharing/approve", { ip: approve.trim() })); setApprove(""); }}>
              <label>Phone's IP address<input value={approve} onChange={(e) => setApprove(e.target.value)} placeholder="shown on the phone's setup page" inputMode="decimal" /></label>
              <button disabled={busy || !approve.trim()}>Approve this device</button>
            </form>
          )}
          <h3>Connected devices</h3>
          {st.clients.length === 0 ? <p className="hint">No device has connected yet.</p> : (
            <table>
              <thead><tr><th>Device</th><th>Access</th><th>Open</th><th>Sent / received</th><th /></tr></thead>
              <tbody>
                {st.clients.map((c) => (
                  <tr key={c.id}><td><code>{c.address}</code></td><td>{c.revoked ? "Revoked" : c.approved ? "Approved address" : c.authenticated ? "Password" : "Not signed in"}</td><td>{c.connections}</td><td>{fmtBytes(c.bytesFromClient)} / {fmtBytes(c.bytesToClient)}</td>
                    <td>{!c.revoked && <button onClick={() => void act(() => api("POST", `/devices/${c.id}/revoke`, {}))}>Revoke</button>}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {st.warnings.map((w) => <div key={w} className="notice warn">{w}</div>)}
          <details>
            <summary>Phone setup steps</summary>
            <h4>Android</h4>
            <ol><li>Settings → Wi-Fi → tap your network → Edit / Advanced.</li><li>Proxy → Manual.</li><li>Enter the server and port above and save.</li><li>Approve the phone's address here, because this screen has no password fields.</li></ol>
            <h4>iPhone</h4>
            <ol><li>Settings → Wi-Fi → ⓘ beside the network → HTTP Proxy → Configure Proxy → Manual.</li><li>Enter the server and port. Turn on Authentication and enter the username and password above.</li></ol>
            <p className="hint">Menus vary by version. This only affects that Wi-Fi network, not mobile data, and only apps that follow the system proxy. If it cannot connect, check the computer's firewall and that Wi-Fi "client isolation" is off.</p>
          </details>
          <div className="actions"><button className="primary danger" disabled={busy} onClick={() => void act(() => api("POST", "/sharing/stop", {}))}>Stop sharing</button></div>
        </>
      )}
    </section>
  );
}
