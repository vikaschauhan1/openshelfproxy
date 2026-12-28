// Real-OS smoke test: starts the real agent, drives its real API, and checks the operating system's OWN proxy settings
// with native tools (reg.exe on Windows, networksetup on macOS, gsettings on Linux), not through our adapters.
// Run it only on a machine you can afford to change (a CI runner or a VM). It restores what it changes.
//   node tests/platform/smoke.mjs            (after `npm run build`)
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
// SMOKE_NODE / SMOKE_CLI let the same test run against an INSTALLED copy (installer or dmg) instead of the source tree.
const NODE = process.env.SMOKE_NODE || process.execPath;
const CLI = process.env.SMOKE_CLI || path.join(ROOT, "services", "local-agent", "dist", "cli", "main.js");
const PORT = 18780;
const BASE = `http://127.0.0.1:${PORT}`;
const PLATFORM = process.platform;
const TMP = mkdtempSync(path.join(os.tmpdir(), "sp-smoke-"));

const env = { ...process.env, SMARTPROXY_DASHBOARD_PORT: String(PORT), SMARTPROXY_DASHBOARD_DIR: process.env.SMOKE_DASHBOARD_DIR || path.join(ROOT, "apps", "dashboard", "dist") };
for (const k of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "no_proxy", "NO_PROXY", "ALL_PROXY"]) delete env[k];
if (PLATFORM === "win32") {
  env.APPDATA = path.join(TMP, "Roaming");
  env.LOCALAPPDATA = path.join(TMP, "Local");
} else {
  env.HOME = path.join(TMP, "home");
  env.XDG_CONFIG_HOME = path.join(TMP, "config");
  env.XDG_STATE_HOME = path.join(TMP, "state");
  env.XDG_RUNTIME_DIR = path.join(TMP, "run");
}
if (PLATFORM === "linux" && !process.env.DBUS_SESSION_BUS_ADDRESS) {
  // No desktop session (CI): use an isolated settings store so nothing real is touched.
  env.GSETTINGS_BACKEND = "keyfile";
  env.XDG_CONFIG_HOME = path.join(TMP, "gs");
  env.XDG_CURRENT_DESKTOP ??= "ubuntu:GNOME";
}

let pass = 0, fail = 0;
const failures = [];
const log = (s) => console.log(s);
const ok = (name) => { pass++; log(`  PASS  ${name}`); };
const bad = (name, detail) => { fail++; failures.push(name); log(`  FAIL  ${name}${detail ? `\n        ${String(detail).split("\n").slice(0, 12).join("\n        ")}` : ""}`); };
const check = (name, cond, detail) => (cond ? ok(name) : bad(name, detail));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: "utf8", env, windowsHide: true, ...opts });

// ---------- native readers (independent of the agent) ----------
const WIN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
const WIN_VALUES = ["ProxyEnable", "ProxyServer", "ProxyOverride", "AutoConfigURL", "AutoDetect"];

function winRead() {
  const out = [];
  for (const v of WIN_VALUES) {
    const r = run("reg", ["query", WIN_KEY, "/v", v]);
    out.push(`${v}=${r.status === 0 ? (r.stdout.split(/\r?\n/).find((l) => l.trim().startsWith(v)) ?? "").trim().replace(/\s+/g, " ") : "<absent>"}`);
  }
  return out.join("\n");
}
function macServices() {
  const r = run("networksetup", ["-listallnetworkservices"]);
  return r.stdout.split("\n").slice(1).map((l) => l.trim()).filter((l) => l && !l.startsWith("*"));
}
function macRead() {
  const blocks = [];
  for (const svc of macServices()) {
    for (const flag of ["-getwebproxy", "-getsecurewebproxy", "-getautoproxyurl", "-getproxybypassdomains"]) {
      let text = run("networksetup", [flag, svc]).stdout.trim();
      // macOS cannot clear a proxy host once set; a disabled entry's server/port are meaningless, so ignore them.
      if (/Enabled: No/.test(text) && /Server:/.test(text)) text = text.split("\n").filter((l) => !/^(Server|Port):/.test(l)).join("\n");
      blocks.push(`[${svc}] ${flag}\n${text}`);
    }
  }
  return blocks.join("\n");
}
function linuxRead() {
  return run("gsettings", ["list-recursively", "org.gnome.system.proxy"]).stdout.trim();
}
const nativeRead = PLATFORM === "win32" ? winRead : PLATFORM === "darwin" ? macRead : linuxRead;

// ---------- a pre-existing configuration the product must preserve ----------
const PAC = "http://pac.example.test/smoke.pac";
function preparePreexisting() {
  if (PLATFORM === "win32") {
    run("reg", ["add", WIN_KEY, "/v", "AutoConfigURL", "/t", "REG_SZ", "/d", PAC, "/f"]);
    run("reg", ["add", WIN_KEY, "/v", "ProxyOverride", "/t", "REG_SZ", "/d", "corp.example.test;<local>", "/f"]);
  } else if (PLATFORM === "darwin") {
    for (const svc of macServices()) run("networksetup", ["-setautoproxyurl", svc, PAC]);
  } else {
    run("gsettings", ["set", "org.gnome.system.proxy", "mode", "'auto'"]);
    run("gsettings", ["set", "org.gnome.system.proxy", "autoconfig-url", `'${PAC}'`]);
  }
}

// ---------- agent plumbing ----------
const children = [];
function startAgent() {
  const out = [];
  const child = spawn(NODE, [CLI, "start"], { env, windowsHide: true });
  child.stdout.on("data", (d) => out.push(String(d)));
  child.stderr.on("data", (d) => out.push(String(d)));
  child.logs = out;
  children.push(child);
  return child;
}
function hardKill(child) {
  if (PLATFORM === "win32") run("taskkill", ["/PID", String(child.pid), "/F", "/T"]);
  else child.kill("SIGKILL");
}
async function waitHealth(up, seconds = 20) {
  for (let i = 0; i < seconds * 4; i++) {
    const r = await req("GET", "/api/v1/health").catch(() => null);
    if (up ? r?.status === 200 : !r) return true;
    await sleep(250);
  }
  return false;
}
let cookie = "";
function req(method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = http.request(BASE + url, { method, headers: { origin: BASE, ...(cookie ? { cookie } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let t = "";
      res.on("data", (d) => (t += d));
      res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json: j, headers: res.headers }); });
    });
    r.on("error", reject);
    r.setTimeout(30000, () => r.destroy(new Error("timeout")));
    r.end(data);
  });
}
async function signIn() {
  const r = run(NODE, [CLI, "open", "--print-url"]);
  const code = /#code=([\w-]+)/.exec(r.stdout)?.[1];
  if (!code) throw new Error(`could not get a sign-in link: ${r.stdout}${r.stderr}`);
  const res = await req("POST", "/api/v1/auth/exchange", { code });
  cookie = (res.headers["set-cookie"]?.[0] ?? "").split(";")[0];
  return !!cookie;
}
const curl = (args) => run(PLATFORM === "win32" ? "curl.exe" : "curl", ["-s", "-m", "25", "-o", os.devNull, "-w", "%{http_code}", ...args]).stdout.trim();

async function main() {
  log(`Platform: ${PLATFORM} ${os.release()} (${os.arch()}), Node ${process.version}${process.env.SMOKE_CLI ? `\nTesting installed copy: ${CLI}` : ""}`);
  log("\n== Baseline");
  preparePreexisting();
  const baseline = nativeRead();
  log("  baseline captured, " + baseline.split("\n").length + " lines");
  check("a pre-existing PAC URL is present to be preserved", baseline.includes("pac.example.test"), baseline.slice(0, 600));

  log("\n== Agent");
  let agent = startAgent();
  check("agent starts and answers /health", await waitHealth(true), agent.logs.join(""));
  check("sign-in link works and sets a session", await signIn());
  const caps = await req("GET", "/api/v1/capabilities");
  check("this platform's adapter reports supported", caps.json?.adapter?.supported === true, JSON.stringify(caps.json?.adapter));
  if (!caps.json?.adapter?.supported) throw new Error("adapter unsupported; cannot continue");

  log("\n== Cancel changes nothing");
  const noApprove = await req("POST", "/api/v1/sessions/connect", {});
  check("connect without permission is refused with the plan", noApprove.status === 409 && noApprove.json?.error?.code === "PERMISSION_REQUIRED" && noApprove.json?.plan?.changes?.length > 0, JSON.stringify(noApprove.json)?.slice(0, 300));
  check("native settings untouched", nativeRead() === baseline);

  log("\n== Connect");
  const conn = await req("POST", "/api/v1/sessions/connect", { approve: true });
  check("state is CONNECTED", conn.json?.state === "CONNECTED", JSON.stringify(conn.json)?.slice(0, 400));
  const port = conn.json?.proxy?.port;
  const during = nativeRead();
  check("the OS itself now shows 127.0.0.1 and the proxy port", during.includes("127.0.0.1") && during.includes(String(port)), during.slice(0, 800));
  check("the OS settings changed from the baseline", during !== baseline);

  log("\n== Traffic through the proxy (real internet)");
  check("HTTP site through the proxy", curl(["-x", `http://127.0.0.1:${port}`, "http://example.com/"]) === "200");
  check("HTTPS site through the proxy (CONNECT)", curl(["-x", `http://127.0.0.1:${port}`, "https://example.com/"]) === "200");
  check("127.0.0.1 is refused", curl(["-x", `http://127.0.0.1:${port}`, `http://127.0.0.1:${PORT}/`]) === "403");
  check("192.168.0.1 is refused", curl(["-x", `http://127.0.0.1:${port}`, "http://192.168.0.1/"]) === "403");
  check("169.254.169.254 is refused", curl(["-x", `http://127.0.0.1:${port}`, "http://169.254.169.254/latest/meta-data/"]) === "403");
  const st = await req("GET", "/api/v1/status");
  check("the dashboard counters show real traffic", (st.json?.stats?.bytesToClient ?? 0) > 0);

  log("\n== Disconnect restores exactly");
  const disc = await req("POST", "/api/v1/sessions/disconnect", {});
  check("state is DISCONNECTED", disc.json?.state === "DISCONNECTED", JSON.stringify(disc.json)?.slice(0, 300));
  const after = nativeRead();
  check("the OS settings are identical to the baseline (PAC included)", after === baseline, `--- baseline\n${baseline}\n--- after\n${after}`.slice(0, 1500));

  log("\n== Crash while connected, then restore");
  const c2 = await req("POST", "/api/v1/sessions/connect", { approve: true });
  check("connected again", c2.json?.state === "CONNECTED", JSON.stringify(c2.json)?.slice(0, 300));
  hardKill(agent);
  check("agent is gone", await waitHealth(false, 10));
  check("settings are still changed after the crash (stale)", nativeRead() !== baseline);
  const rs = run(NODE, [CLI, "restore"]);
  check("`smartproxy restore` reports success", rs.status === 0 && /Restored/.test(rs.stdout), rs.stdout + rs.stderr);
  check("the OS settings are identical to the baseline again", nativeRead() === baseline);
  const rs2 = run(NODE, [CLI, "restore"]);
  check("running restore again is a harmless no-op", rs2.status === 0 && /Nothing to restore/.test(rs2.stdout), rs2.stdout + rs2.stderr);

  log("\n== Agent restart recovers a stale session by itself");
  agent = startAgent();
  await waitHealth(true);
  await signIn();
  const c3 = await req("POST", "/api/v1/sessions/connect", { approve: true });
  check("connected a third time", c3.json?.state === "CONNECTED");
  hardKill(agent);
  await waitHealth(false, 10);
  agent = startAgent();
  check("a new agent starts", await waitHealth(true), agent.logs.join(""));
  check("it restored the stale session on startup", nativeRead() === baseline);
  await signIn();

  log("\n== Watchdog restores when the agent dies (Windows/macOS design; also works here)");
  const c4 = await req("POST", "/api/v1/sessions/connect", { approve: true });
  check("connected a fourth time", c4.json?.state === "CONNECTED");
  const dog = spawn(NODE, [CLI, "watchdog"], { env, windowsHide: true });
  const dogOut = [];
  dog.stdout.on("data", (d) => dogOut.push(String(d)));
  dog.stderr.on("data", (d) => dogOut.push(String(d)));
  children.push(dog);
  await sleep(3000);
  hardKill(agent);
  let restored = false;
  for (let i = 0; i < 90 && !restored; i++) { await sleep(500); restored = nativeRead() === baseline; }
  check("the watchdog put the settings back within 45 seconds", restored, dogOut.join(""));
  hardKill(dog);
}

let fatal = null;
try {
  await main();
} catch (e) {
  fatal = e;
  bad("run completed without an unexpected error", e?.stack ?? e);
} finally {
  for (const c of children) { try { hardKill(c); } catch {} }
  await sleep(500);
  run(NODE, [CLI, "restore", "--force"]);
  if (PLATFORM === "win32") { run("reg", ["delete", WIN_KEY, "/v", "AutoConfigURL", "/f"]); }
  else if (PLATFORM === "darwin") { for (const svc of macServices()) run("networksetup", ["-setautoproxyurl", svc, " "]); }
  else run("gsettings", ["reset-recursively", "org.gnome.system.proxy"]);
  try { rmSync(TMP, { recursive: true, force: true }); } catch {}
}
if (fail) {
  log("\n== Agent log (for diagnosis)");
  for (const c of children) if (c.logs?.length) log(c.logs.join("").split("\n").filter((l) => !/ExperimentalWarning|trace-warnings/.test(l)).slice(-60).join("\n"));
}
log(`\nSMOKE RESULT (${PLATFORM}): ${pass} passed, ${fail} failed${fail ? `\nFailed: ${failures.join("; ")}` : ""}`);
process.exit(fail || fatal ? 1 : 0);
