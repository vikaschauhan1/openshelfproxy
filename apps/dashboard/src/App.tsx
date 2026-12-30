import { useEffect, useRef, useState } from "react";
import { api, ApiError, discoverNetworkProxy, fmtBytes, type DiscoverResult, type Plan, type Settings, type Status } from "./api";
import { ProfilesPanel } from "./Profiles";
import { SharingPanel } from "./Sharing";
import { Markdown } from "./Markdown";
import guide from "../../../docs/user-guide.md?raw";

const STATE_TEXT: Record<string, string> = {
  INITIALIZING: "Starting…",
  DISCONNECTED: "Disconnected",
  STARTING_PROXY: "Starting the proxy…",
  BACKING_UP_CONFIGURATION: "Saving your current settings…",
  WAITING_FOR_PERMISSION: "Waiting for your permission…",
  CONFIGURING_SYSTEM_PROXY: "Applying the system proxy…",
  VALIDATING_PROXY: "Checking the connection…",
  CONNECTED: "Connected",
  RECONNECTING: "Network changed, checking the connection…",
  DISCONNECTING: "Disconnecting…",
  RESTORING_CONFIGURATION: "Restoring your previous settings…",
  ERROR: "Error",
  RECOVERY_REQUIRED: "Recovery required",
};
const BUSY = new Set(["INITIALIZING", "STARTING_PROXY", "BACKING_UP_CONFIGURATION", "WAITING_FOR_PERMISSION", "CONFIGURING_SYSTEM_PROXY", "VALIDATING_PROXY", "RECONNECTING", "DISCONNECTING", "RESTORING_CONFIGURATION"]);

const KEY_LABEL: Record<string, string> = {
  "org.gnome.system.proxy mode": "Proxy mode",
  "org.gnome.system.proxy ignore-hosts": "Addresses that skip the proxy",
  "org.gnome.system.proxy.http host": "HTTP proxy address",
  "org.gnome.system.proxy.http port": "HTTP proxy port",
  "org.gnome.system.proxy.http enabled": "HTTP proxy enabled",
  "org.gnome.system.proxy.http use-authentication": "HTTP proxy login",
  "org.gnome.system.proxy.https host": "HTTPS proxy address",
  "org.gnome.system.proxy.https port": "HTTPS proxy port",
};

type Tab = "home" | "settings" | "diagnostics" | "help";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [auth, setAuth] = useState<"checking" | "ok" | "signed-out" | "offline">("checking");
  const [tab, setTab] = useState<Tab>("home");

  useEffect(() => {
    let ws: WebSocket | null = null;
    let poll: number | undefined;
    let closed = false;
    const refresh = async () => {
      try {
        setStatus(await api<Status>("GET", "/status"));
        setAuth("ok");
      } catch (e) {
        setAuth(e instanceof ApiError && e.status === 401 ? "signed-out" : "offline");
      }
    };
    const open = () => {
      ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/v1/events`);
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data) as { type: string; data: Status };
        if (msg.type === "status") {
          setStatus(msg.data);
          setAuth("ok");
        }
      };
    };
    void refresh().then(() => {
      if (!closed) open();
    });
    poll = window.setInterval(() => {
      if (!ws || ws.readyState !== WebSocket.OPEN) void refresh();
    }, 3000);
    return () => {
      closed = true;
      ws?.close();
      window.clearInterval(poll);
    };
  }, []);

  if (auth === "offline") {
    return <Shell tab={tab} setTab={setTab} agent="offline"><Notice kind="error" title="Cannot reach the Smart Proxy agent">Start it with <code>systemctl --user start smartproxy</code>, then reload this page. See Help → Troubleshooting.</Notice></Shell>;
  }
  if (auth === "signed-out") {
    return <Shell tab={tab} setTab={setTab} agent="signed-out"><Notice kind="warn" title="Sign in needed">For your security, open Smart Proxy from the application menu (or run <code>smartproxy open</code>). That opens this page with a one-time sign-in link.</Notice></Shell>;
  }
  return (
    <Shell tab={tab} setTab={setTab} agent={auth === "ok" ? "ready" : "checking"}>
      {tab === "home" && status && <Home status={status} />}
      {tab === "settings" && status && <SettingsPage status={status} />}
      {tab === "diagnostics" && <Diagnostics />}
      {tab === "help" && <Markdown source={guide} />}
    </Shell>
  );
}

function Shell(props: { tab: Tab; setTab: (t: Tab) => void; agent: string; children: React.ReactNode }) {
  const tabs: [Tab, string][] = [["home", "Home"], ["settings", "Settings"], ["diagnostics", "Diagnostics"], ["help", "Help & User Guide"]];
  return (
    <div className="app">
      <header>
        <h1>Smart Proxy</h1>
        <span className={`pill ${props.agent}`} role="status">Agent: {props.agent === "ready" ? "Ready" : props.agent === "offline" ? "Not reachable" : props.agent === "signed-out" ? "Sign-in needed" : "Checking…"}</span>
      </header>
      <nav aria-label="Main">
        {tabs.map(([id, label]) => (
          <button key={id} className={props.tab === id ? "active" : ""} aria-current={props.tab === id ? "page" : undefined} onClick={() => props.setTab(id)}>{label}</button>
        ))}
      </nav>
      <main>{props.children}</main>
    </div>
  );
}

function Notice(props: { kind: "info" | "warn" | "error" | "ok"; title?: string; children: React.ReactNode }) {
  return (
    <div className={`notice ${props.kind}`} role={props.kind === "error" ? "alert" : undefined}>
      {props.title && <strong>{props.title}</strong>}
      <div>{props.children}</div>
    </div>
  );
}

type Mode = "local" | "discover" | "computer" | "phone" | "existing";
const MODES: { id: Mode; title: string; text: string }[] = [
  { id: "local", title: "One-click local proxy", text: "Start a proxy on this computer and use it here. One click, nothing to type." },
  { id: "discover", title: "Discover network proxy", text: "Find a WPAD/PAC proxy advertised by your Wi-Fi or LAN." },
  { id: "computer", title: "Computer provides proxy", text: "Let your phone or another device use this computer's internet through a proxy." },
  { id: "phone", title: "Phone provides proxy", text: "Use a proxy running on your phone as this computer's connection." },
  { id: "existing", title: "Use existing proxy", text: "Send this computer's traffic through a proxy from a provider or your own server." },
];

function Home({ status }: { status: Status }) {
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem("sp-mode") as Mode) || "local");
  const setMode = (m: Mode) => { localStorage.setItem("sp-mode", m); setModeState(m); };
  const [plan, setPlan] = useState<Plan | null>(null);
  const [pwPrompt, setPwPrompt] = useState(false);
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const approved = useRef(false);

  const [discoverRes, setDiscoverRes] = useState<DiscoverResult | null>(null);
  const [discovering, setDiscovering] = useState(false);

  const runDiscover = async () => {
    setMsg(null);
    setDiscovering(true);
    try {
      setDiscoverRes(await discoverNetworkProxy());
    } catch (e) {
      setDiscoverRes({ found: false, code: "DISCOVERY_FAILED", message: e instanceof Error ? e.message : "Discovery failed." });
    } finally {
      setDiscovering(false);
    }
  };

  const connect = async (approve: boolean, upstreamPassword?: string) => {
    setMsg(null);
    setWorking(true);
    try {
      const payload: Record<string, unknown> = { approve };
      if (upstreamPassword) payload.upstreamPassword = upstreamPassword;
      if (mode === "discover") {
        payload.mode = "discover";
        if (discoverRes?.found && discoverRes.pacUrl) payload.pacUrl = discoverRes.pacUrl;
      }
      await api("POST", "/sessions/connect", payload);
      setPlan(null);
      setPwPrompt(false);
      setPassword("");
    } catch (e) {
      if (e instanceof ApiError && e.code === "PERMISSION_REQUIRED") setPlan((e.body as { plan: Plan }).plan);
      else if (e instanceof ApiError && e.code === "UPSTREAM_PASSWORD_REQUIRED") {
        approved.current = approve;
        setPwPrompt(true);
      } else setMsg(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setWorking(false);
    }
  };
  const call = async (path: string, body?: unknown) => {
    setMsg(null);
    setWorking(true);
    try {
      await api("POST", path, body ?? {});
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setWorking(false);
    }
  };

  const { state } = status;
  const connected = state === "CONNECTED";
  const busy = BUSY.has(state) || working;
  return (
    <>
      <section className="card" aria-labelledby="mode">
        <h2 id="mode">Choose how to use Smart Proxy</h2>
        <div className="modes" role="radiogroup" aria-label="Connection mode">
          {MODES.map((m) => (
            <button key={m.id} role="radio" aria-checked={mode === m.id} className={`mode ${mode === m.id ? "active" : ""}`} onClick={() => setMode(m.id)}>
              <strong>{m.title}</strong>
              <span>{m.text}</span>
            </button>
          ))}
        </div>
      </section>

      {mode === "computer" && <SharingPanel />}
      {mode === "discover" && (
        <section className="card" aria-labelledby="disc">
          <h2 id="disc">Network proxy discovery (WPAD / PAC)</h2>
          <p className="hint">Checks for a proxy advertised by your connected network without scanning LAN devices.</p>
          <div className="actions" style={{ justifyContent: "flex-start", marginBottom: "0.75rem" }}>
            <button type="button" disabled={busy || discovering} onClick={() => void runDiscover()}>
              {discovering ? "Discovering..." : "Discover network proxy"}
            </button>
          </div>
          {discoverRes && discoverRes.found && (
            <Notice kind="ok" title="Proxy advertised">
              Source: <code>{discoverRes.source}</code> ({discoverRes.pacUrl})<br />
              Proxy: <code>{discoverRes.sampleProxies?.[0]?.type.toUpperCase()} {discoverRes.sampleProxies?.[0]?.host}:{discoverRes.sampleProxies?.[0]?.port}</code>
            </Notice>
          )}
          {discoverRes && !discoverRes.found && (
            <Notice kind="error" title="No proxy advertised">{discoverRes.message}</Notice>
          )}
        </section>
      )}
      {(mode === "phone" || mode === "existing") && <ProfilesPanel kind={mode} locked={state !== "DISCONNECTED" && state !== "ERROR"} />}

      {mode !== "computer" && (
      <section className="card" aria-labelledby="conn">
        <h2 id="conn">Connection</h2>
        <div className="status-row">
          <span className={`dot ${state}`} aria-hidden="true" />
          <span className="state" aria-live="polite">{STATE_TEXT[state] ?? state}</span>
        </div>
        {status.error && <Notice kind="error" title={status.error.code === "RECOVERY_REQUIRED" ? "Recovery required" : "Could not connect"}>{status.error.message}</Notice>}
        {msg && <Notice kind="error">{msg}</Notice>}
        {connected && status.proxy && (
          <dl className="details">
            <dt>Local proxy</dt><dd><code>{status.proxy.host}:{status.proxy.port}</code> (this computer only)</dd>
            <dt>Traffic leaves via</dt><dd>{status.upstream ? <><code>{status.upstream.type === "socks5" ? "SOCKS5" : "HTTP"} {status.upstream.host}:{status.upstream.port}</code> (your upstream proxy)</> : "this computer's internet connection, with DNS over HTTPS"}</dd>
            {status.stats && (<>
              <dt>Active connections</dt><dd>{status.stats.activeConnections}</dd>
              <dt>Sent / received</dt><dd>{fmtBytes(status.stats.bytesFromClient)} / {fmtBytes(status.stats.bytesToClient)}</dd>
              <dt>Blocked requests</dt><dd>{status.stats.refusedByPolicy} (local or private addresses are always refused)</dd>
              {status.upstream && <><dt>Upstream failures</dt><dd>{status.stats.failedUpstream}</dd></>}
            </>)}
          </dl>
        )}
        {state === "RECOVERY_REQUIRED" ? (
          <Recovery status={status} busy={busy} call={call} />
        ) : connected ? (
          <div className="actions" style={{ justifyContent: "flex-start" }}><button className="primary danger" disabled={busy} onClick={() => void call("/sessions/disconnect")}>Disconnect</button><button disabled={busy} onClick={() => void call("/sessions/reconnect")}>Check connection</button></div>
        ) : (
          <button className="primary" disabled={busy} onClick={() => void connect(false)}>Connect</button>
        )}
        {busy && state === "STARTING_PROXY" && <p className="hint">Cancel by clicking Disconnect once it appears.</p>}
        <p className="hint">Some programs ignore the desktop proxy setting, including terminal tools such as <code>curl</code>, <code>apt</code>, and some applications. Browsers set to "use system proxy settings" (Chrome, Firefox) follow it. Smart Proxy does not decrypt HTTPS and never installs a certificate.</p>
      </section>
      )}

      {plan && <PermissionDialog plan={plan} busy={working} onCancel={() => setPlan(null)} onAllow={() => void connect(true)} />}
      {pwPrompt && (
        <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pwt">
          <form className="dialog" onSubmit={(e) => { e.preventDefault(); void connect(approved.current, password); }}>
            <h2 id="pwt">Upstream proxy password</h2>
            <p>This computer could not find a saved password for your upstream proxy. Enter it for this session.</p>
            <label>Password<input type="password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" /></label>
            <div className="actions"><button type="button" onClick={() => setPwPrompt(false)}>Cancel</button><button className="primary" disabled={!password}>Connect</button></div>
          </form>
        </div>
      )}
    </>
  );
}

function PermissionDialog(props: { plan: Plan; busy: boolean; onCancel: () => void; onAllow: () => void }) {
  const { plan } = props;
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="pt">
      <div className="dialog">
        <h2 id="pt">Allow Smart Proxy to change your proxy settings?</h2>
        <p>Smart Proxy will start a proxy on <code>127.0.0.1</code> (this computer only) and update your desktop's proxy settings so applications use it. Your current settings are saved first and are restored when you disconnect.</p>
        <table>
          <thead><tr><th>Setting</th><th>Now</th><th>Will become</th></tr></thead>
          <tbody>
            {plan.changes.map((c) => (
              <tr key={`${c.schema}${c.key}`}><td>{KEY_LABEL[`${c.schema} ${c.key}`] ?? `${c.schema} ${c.key}`}</td><td><code>{c.from}</code></td><td><code>{c.to}</code></td></tr>
            ))}
          </tbody>
        </table>
        <p className="hint">The port may differ if 8080 is in use. You can withdraw this permission later in Settings. Cancel changes nothing.</p>
        <div className="actions"><button onClick={props.onCancel} autoFocus>Cancel</button><button className="primary" disabled={props.busy} onClick={props.onAllow}>Allow</button></div>
      </div>
    </div>
  );
}

function Recovery({ status, busy, call }: { status: Status; busy: boolean; call: (p: string, b?: unknown) => Promise<void> }) {
  return (
    <div>
      <Notice kind="warn" title="Your proxy settings were changed after Smart Proxy set them">
        Smart Proxy did not overwrite them. Changed: {status.diverged.length ? status.diverged.map((d) => KEY_LABEL[d] ?? d).join(", ") : "unknown"}.
      </Notice>
      <div className="actions">
        <button disabled={busy} onClick={() => void call("/recovery/restore", { force: false })}>Try again</button>
        <button className="primary" disabled={busy} onClick={() => void call("/recovery/restore", { force: true })}>Restore my original settings</button>
      </div>
    </div>
  );
}

function SettingsPage({ status }: { status: Status }) {
  const [s, setS] = useState<Settings | null>(null);
  const [type, setType] = useState<"http" | "socks5">("http");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [proxyPort, setProxyPort] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const locked = status.state !== "DISCONNECTED" && status.state !== "ERROR";

  const load = async () => {
    const v = await api<Settings>("GET", "/settings");
    setS(v);
    setProxyPort(String(v.preferredPort));
    if (v.upstream) {
      setType(v.upstream.type);
      setHost(v.upstream.host);
      setPort(String(v.upstream.port));
      setUsername(v.upstream.username ?? "");
    }
  };
  useEffect(() => { void load(); }, []);

  const body = () => ({ type, host: host.trim(), port: Number(port), ...(username ? { username, ...(password ? { password } : {}) } : {}) });
  const run = async (f: () => Promise<unknown>, okText: string) => {
    try {
      await f();
      setResult({ ok: true, text: okText });
      await load();
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : "Failed." });
    }
  };
  if (!s) return <p>Loading…</p>;
  return (
    <>
      {locked && <Notice kind="info">Disconnect to change these settings.</Notice>}
      <section className="card">
        <h2>Upstream proxy (optional)</h2>
        <p>Send your traffic through an HTTP or SOCKS5 proxy you control or trust, for example one outside a network block. If it stops working, Smart Proxy shows an error. It never switches to a direct connection by itself. The proxy provider can see which sites you visit.</p>
        <form onSubmit={(e) => { e.preventDefault(); void run(() => api("PUT", "/upstream", body()), "Saved."); }}>
          <label>Type<select value={type} onChange={(e) => setType(e.target.value as "http" | "socks5")} disabled={locked}><option value="http">HTTP proxy (supports HTTPS sites)</option><option value="socks5">SOCKS5</option></select></label>
          <label>Host or IP<input value={host} onChange={(e) => setHost(e.target.value)} required disabled={locked} /></label>
          <label>Port<input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" required disabled={locked} /></label>
          <label>Username (optional)<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" disabled={locked} /></label>
          <label>Password (optional)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" disabled={locked} placeholder={s.upstream?.username ? "Leave blank to keep the saved password" : ""} /></label>
          <p className="hint">{s.passwordStorage === "keyring" ? "Passwords are stored in your system keyring." : "No system keyring was found, so the password is kept only until the agent restarts and will be requested again."}</p>
          <div className="actions">
            <button type="button" onClick={() => void run(async () => {
              const r = await api<{ ok: boolean; message?: string }>("POST", "/upstream/test", body());
              if (!r.ok) throw new Error(r.message ?? "Test failed.");
            }, "The upstream proxy accepted a test connection.")}>Test connection</button>
            <button className="primary" disabled={locked}>Save</button>
            {s.upstream && <button type="button" disabled={locked} onClick={() => void run(() => api("POST", "/upstream/enabled", { enabled: !s.upstream!.enabled }), s.upstream!.enabled ? "Upstream turned off." : "Upstream turned on.")}>{s.upstream.enabled ? "Turn off" : "Turn on"}</button>}
            {s.upstream && <button type="button" disabled={locked} onClick={() => void run(() => api("DELETE", "/upstream"), "Removed.")}>Remove</button>}
          </div>
        </form>
        {s.upstream && <p>Status: <strong>{s.upstream.enabled ? "in use for the next connection" : "saved, turned off"}</strong></p>}
        {result && <Notice kind={result.ok ? "ok" : "error"}>{result.text}</Notice>}
      </section>

      <section className="card">
        <h2>Permission</h2>
        <p>{s.permissionGranted ? "You have allowed Smart Proxy to change the system proxy when you click Connect." : "Smart Proxy will ask before it changes any setting."}</p>
        <button disabled={locked || !s.permissionGranted} onClick={() => void run(() => api("POST", "/settings/revoke-permission", {}), "Permission withdrawn.")}>Withdraw permission</button>
      </section>

      <section className="card">
        <h2>Local proxy port</h2>
        <form onSubmit={(e) => { e.preventDefault(); void run(() => api("PUT", "/settings", { preferredPort: Number(proxyPort) }), "Saved. Used the next time you connect."); }}>
          <label>Preferred port<input value={proxyPort} onChange={(e) => setProxyPort(e.target.value)} inputMode="numeric" disabled={locked} aria-describedby="portHelp" /></label>
          <p id="portHelp" className="hint">Smart Proxy tries this port first (default 8080) and uses any free port if it is busy. You never need to type it anywhere else.</p>
          <div className="actions"><button className="primary" disabled={locked || !/^\d{1,5}$/.test(proxyPort) || Number(proxyPort) < 1 || Number(proxyPort) > 65535}>Save port</button></div>
        </form>
      </section>

      <section className="card">
        <h2>Network</h2>
        <label className="check"><input type="checkbox" checked={s.autoReconnect} onChange={(e) => void run(() => api("PUT", "/settings", { autoReconnect: e.target.checked }), "Saved.")} /> When the network changes, check the connection and retry automatically before giving up</label>
        <label>Prefer this connection type when sharing
          <select value={s.interfacePreference} onChange={(e) => void run(() => api("PUT", "/settings", { interfacePreference: e.target.value }), "Saved.")}>
            <option value="ethernet">Ethernet, then Wi-Fi, then USB</option><option value="wifi">Wi-Fi, then Ethernet, then USB</option><option value="usb">USB, then Ethernet, then Wi-Fi</option>
          </select>
        </label>
        <p className="hint">If the connection cannot be restored, Smart Proxy puts your previous proxy settings back and shows an error. It never leaves a broken setting behind.</p>
      </section>

      <section className="card">
        <h2>DNS</h2>
        <label className="check"><input type="checkbox" checked={s.allowSystemDnsFallback} onChange={(e) => void run(() => api("PUT", "/settings", { allowSystemDnsFallback: e.target.checked }), "Saved.")} /> If both DNS-over-HTTPS resolvers fail, use this computer's normal DNS (less private)</label>
      </section>
    </>
  );
}

interface HistoryRow { id: string; state: string; startedAt: string; endedAt: string | null; errorCode: string | null; proxyEndpoint: string | null; bytesSent: number | null; bytesReceived: number | null }

function Diagnostics() {
  const [hist, setHist] = useState<HistoryRow[]>([]);
  useEffect(() => { void api<{ sessions: HistoryRow[] }>("GET", "/history").then((r) => setHist(r.sessions)).catch(() => undefined); }, []);
  const [d, setD] = useState<Record<string, unknown> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<Record<string, unknown>>("GET", "/diagnostics").then(setD).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  if (err) return <Notice kind="error">{err}</Notice>;
  if (!d) return <p>Loading…</p>;
  return (
    <section className="card">
      <h2>Diagnostics</h2>
      <p className="hint">Real values from the agent. Passwords and tokens are never included, so this is safe to copy into a bug report.</p>
      <pre tabIndex={0}>{JSON.stringify(d, null, 2)}</pre>
      <div className="actions"><button onClick={() => void load()}>Refresh</button><button onClick={() => void navigator.clipboard.writeText(JSON.stringify(d, null, 2))}>Copy</button></div>
      <h3>Recent sessions</h3>
      {hist.length === 0 ? <p className="hint">No sessions recorded yet.</p> : (
        <table><thead><tr><th>Started</th><th>Ended</th><th>Result</th><th>Sent / received</th></tr></thead><tbody>
          {hist.slice(0, 10).map((h) => <tr key={h.id}><td>{new Date(h.startedAt).toLocaleString()}</td><td>{h.endedAt ? new Date(h.endedAt).toLocaleString() : "in progress"}</td><td>{h.errorCode ?? h.state}</td><td>{h.bytesSent === null ? "–" : `${fmtBytes(h.bytesSent)} / ${fmtBytes(h.bytesReceived ?? 0)}`}</td></tr>)}
        </tbody></table>
      )}
    </section>
  );
}
