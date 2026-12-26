import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type Diagnosis, type Profile } from "./api";

export function ProfilesPanel({ kind, locked }: { kind: "phone" | "existing"; locked: boolean }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState({ name: "", protocol: "http" as "http" | "socks5", host: "", port: "", username: "", password: "", notes: "" });
  const [diag, setDiag] = useState<Record<string, Diagnosis>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api<{ profiles: Profile[]; activeProfileId: string | null }>("GET", "/profiles");
    setProfiles(r.profiles.filter((p) => p.kind === kind));
    setActive(r.activeProfileId);
  }, [kind]);
  useEffect(() => { void load(); }, [load]);

  const run = async (f: () => Promise<unknown>) => {
    setMsg(null);
    try {
      await f();
      await load();
    } catch (e) {
      setMsg(e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");
    }
  };

  const startEdit = (p?: Profile) => {
    setEditing(p ? p.id : "new");
    setForm({ name: p?.name ?? "", protocol: p?.protocol ?? "http", host: p?.host ?? "", port: p ? String(p.port) : "", username: p?.username ?? "", password: "", notes: p?.notes ?? "" });
  };
  const save = () =>
    run(async () => {
      const body = { name: form.name, kind, protocol: form.protocol, host: form.host.trim(), port: Number(form.port), ...(form.username ? { username: form.username, ...(form.password ? { password: form.password } : {}) } : {}), ...(form.notes ? { notes: form.notes } : {}) };
      if (editing === "new") await api("POST", "/profiles", body);
      else await api("PUT", `/profiles/${editing}`, body);
      setEditing(null);
    });

  return (
    <section className="card" aria-labelledby="prof">
      <h2 id="prof">{kind === "phone" ? "Phone provides proxy" : "Use an existing proxy"}</h2>
      {kind === "phone" ? (
        <>
          <p>Your computer uses a proxy that runs on your phone, for example through the phone's mobile data. This needs a proxy-server app on the phone.</p>
          <details>
            <summary>Android setup</summary>
            <ol>
              <li>Install a proxy-server app you trust from an official store and review its permissions.</li>
              <li>Start its HTTP or SOCKS5 server and note the address and port it shows for <strong>Wi-Fi</strong>.</li>
              <li>Make sure the phone and this computer are on the same Wi-Fi and Wi-Fi client isolation is off.</li>
              <li>Add the address below, click <strong>Test</strong>, then <strong>Use</strong> and Connect.</li>
            </ol>
          </details>
          <div className="notice warn"><strong>iPhone</strong><div>iOS has no built-in proxy server. Smart Proxy can use an endpoint from a compatible third-party app, but does not turn an iPhone into a proxy by itself. USB tethering does not make a phone a proxy server either.</div></div>
        </>
      ) : (
        <p>Use a proxy from a provider or your own server. Enter its details, test it, and save it. Use only providers you trust: they can see which sites you visit.</p>
      )}
      {msg && <div className="notice error" role="alert">{msg}</div>}
      {profiles.length === 0 && editing === null && <p className="hint">No saved {kind === "phone" ? "phone" : ""} profiles yet.</p>}
      {profiles.map((p) => (
        <div key={p.id} className="profile">
          <div><strong>{p.name}</strong> {active === p.id && <span className="pill ready">in use</span>}<br /><code>{p.protocol === "socks5" ? "SOCKS5" : "HTTP"} {p.host}:{p.port}</code>{p.username && <> · user <code>{p.username}</code> {p.hasPassword ? "(password saved)" : "(no password saved)"}</>}</div>
          <div className="actions">
            <button onClick={() => void run(async () => setDiag({ ...diag, [p.id]: await api<Diagnosis>("POST", `/profiles/${p.id}/test`, {}) }))}>Test</button>
            <button disabled={locked || active === p.id} onClick={() => void run(() => api("POST", `/profiles/${p.id}/activate`, {}))}>Use</button>
            <button disabled={locked && active === p.id} onClick={() => startEdit(p)}>Edit</button>
            <button disabled={locked && active === p.id} onClick={() => void run(() => api("DELETE", `/profiles/${p.id}`))}>Delete</button>
          </div>
          {diag[p.id] && (
            <div className={`notice ${diag[p.id]!.ok ? "ok" : "error"}`} role="status">
              <strong>{diag[p.id]!.message}</strong>
              <ul>{diag[p.id]!.steps.map((s) => <li key={s.name}>{s.ok ? "✓" : "✗"} {s.message}</li>)}</ul>
              {diag[p.id]!.hint && <div className="hint">{diag[p.id]!.hint}</div>}
            </div>
          )}
        </div>
      ))}
      {locked && <p className="hint">Disconnect to change which profile is in use.</p>}
      {editing === null ? <div className="actions"><button onClick={() => startEdit()}>Add a profile</button></div> : (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={60} /></label>
          <label>Type<select value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value as "http" | "socks5" })}><option value="http">HTTP proxy (supports HTTPS sites)</option><option value="socks5">SOCKS5</option></select></label>
          <label>{kind === "phone" ? "Phone address (Wi-Fi)" : "Host or IP"}<input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} required /></label>
          <label>Port<input value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} inputMode="numeric" required /></label>
          <label>Username (optional)<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} autoComplete="off" /></label>
          <label>Password (optional)<input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" placeholder={editing !== "new" ? "Leave blank to keep the saved password" : ""} /></label>
          <label>Notes (optional)<input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} /></label>
          <div className="actions"><button type="button" onClick={() => setEditing(null)}>Cancel</button><button className="primary">Save</button></div>
        </form>
      )}
    </section>
  );
}
