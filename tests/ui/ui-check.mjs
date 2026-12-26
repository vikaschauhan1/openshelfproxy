// Drives the real dashboard in headless Chrome against a real agent (see tests/networking/ui-netns.sh).
// Env: UI_URL (one-time sign-in link), UI_PHONE_PID (namespace of the "phone"), SHOT_DIR (screenshots), CHROME (path).
import { chromium } from "playwright-core";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const { UI_URL, UI_PHONE_PID, SHOT_DIR = "/tmp/shots", CHROME = "/usr/bin/google-chrome" } = process.env;
mkdirSync(SHOT_DIR, { recursive: true });
let pass = 0, fail = 0;
const results = [];
async function step(name, fn) {
  try { await fn(); pass++; console.log(`  PASS  ${name}`); }
  catch (e) { fail++; console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0]}`); }
}
const eq = (a, b, msg) => { if (a !== b) throw new Error(`${msg ?? "value"}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (c, msg) => { if (!c) throw new Error(msg); };
const gs = (k) => execFileSync("gsettings", ["get", "org.gnome.system.proxy", k], { encoding: "utf8" }).trim();
const phoneCurl = (args) => spawnSync("nsenter", ["-t", UI_PHONE_PID, "-n", "curl", "-s", "-m", "6", "-o", "/dev/null", "-w", "%{http_code}", ...args], { encoding: "utf8" }).stdout;
const launch = () => chromium.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox", "--ignore-certificate-errors"] });

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
const shot = (n) => page.screenshot({ path: `${SHOT_DIR}/${n}.png` });

console.log("\n== Sign-in and home");
await step("one-time link signs in and the fragment is removed", async () => {
  await page.goto(UI_URL);
  await page.getByText("Agent: Ready").waitFor({ timeout: 8000 });
  ok(!page.url().includes("code="), "fragment still in URL: " + page.url());
});
await step("a second visit without the link is asked to sign in (fresh browser profile)", async () => {
  const c2 = await browser.newContext();
  const p2 = await c2.newPage();
  await p2.goto(UI_URL.split("#")[0]);
  await p2.getByText("Sign in needed").waitFor({ timeout: 8000 });
  await c2.close();
});
await step("the session cookie is HttpOnly and SameSite=Strict", async () => {
  const c = (await ctx.cookies()).find((x) => x.name === "sp_session");
  ok(c, "no cookie");
  ok(c.httpOnly, "not HttpOnly");
  eq(c.sameSite, "Strict");
});
await step("four mode cards are shown, local proxy first", async () => {
  for (const t of ["One-click local proxy", "Computer provides proxy", "Phone provides proxy", "Use existing proxy"]) await page.getByRole("radio", { name: new RegExp(t) }).waitFor();
  await shot("home-disconnected");
});

console.log("\n== Local proxy: permission, connect, browser through the system proxy");
await step("Cancel on the permission dialog changes nothing", async () => {
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("dialog").getByText("Allow Smart Proxy to change your proxy settings?").waitFor();
  await page.getByRole("dialog").getByText("Proxy mode").waitFor();
  await shot("permission-dialog");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  eq(gs("mode"), "'none'");
});
await step("Allow connects, system proxy becomes manual, status says Connected", async () => {
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Allow" }).click();
  await page.locator(".state").filter({ hasText: /^Connected$/ }).waitFor({ timeout: 25000 });
  eq(gs("mode"), "'manual'");
  await page.getByText("this computer only").waitFor();
  await shot("connected");
});
await step("a second Chrome that follows the system proxy loads an http site through Smart Proxy", async () => {
  const b2 = await launch();
  const p2 = await (await b2.newContext()).newPage();
  await p2.goto("http://203.0.113.10/browser-http", { timeout: 15000 });
  ok((await p2.textContent("body")).includes("/browser-http"), "page content missing");
  await b2.close();
});
await step("...and an https site (CONNECT tunnel)", async () => {
  const b2 = await launch();
  const p2 = await (await b2.newContext()).newPage();
  await p2.goto("https://203.0.113.10:8443/browser-https", { timeout: 15000 });
  ok((await p2.textContent("body")).includes('"tls":true'), "https content missing");
  await b2.close();
});
await step("the dashboard counters show that traffic really went through the proxy", async () => {
  await page.waitForFunction(() => /Sent \/ received/.test(document.body.innerText) && !/0 B \/ 0 B/.test(document.body.innerText), null, { timeout: 8000 });
});
await step("Disconnect restores the previous settings", async () => {
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.locator(".state").filter({ hasText: /^Disconnected$/ }).waitFor({ timeout: 15000 });
  eq(gs("mode"), "'none'");
});

console.log("\n== Settings: port, network, DNS");
await step("preferred port can be changed and is used on the next connect", async () => {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Preferred port").fill("9091");
  await page.getByRole("button", { name: "Save port" }).click();
  await page.getByText("Saved. Used the next time you connect.").waitFor();
  await page.getByRole("button", { name: "Home" }).click();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.locator(".state").filter({ hasText: /^Connected$/ }).waitFor({ timeout: 25000 });
  await page.getByText("127.0.0.1:9091").waitFor();
  await page.getByRole("button", { name: "Disconnect" }).click();
  await page.locator(".state").filter({ hasText: /^Disconnected$/ }).waitFor({ timeout: 15000 });
});
await step("invalid port is rejected by the form", async () => {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Preferred port").fill("70000");
  ok(await page.getByRole("button", { name: "Save port" }).isDisabled(), "Save should be disabled");
  await page.getByLabel("Preferred port").fill("8080");
  await page.getByRole("button", { name: "Save port" }).click();
  await page.getByText("Saved. Used the next time you connect.").waitFor();
  await shot("settings");
});

console.log("\n== Computer provides proxy (real second device)");
let creds = {};
await step("start sharing on the LAN interface shows endpoint, credentials, QR", async () => {
  await page.getByRole("button", { name: "Home" }).click();
  await page.getByRole("radio", { name: /Computer provides proxy/ }).click();
  await page.getByLabel("Network to share on").selectOption("enp7s0");
  await page.getByRole("button", { name: "Start sharing" }).click();
  await page.getByText("Sharing is on").waitFor({ timeout: 10000 });
  await page.locator(".qr img").waitFor();
  await page.waitForTimeout(300);
  await shot("sharing-running"); // taken with the password still hidden, so documentation images never show a credential
  await page.locator("dt", { hasText: /^Password$/ }).locator("xpath=following-sibling::dd[1]").getByRole("button", { name: "Show" }).click();
  const dd = (label) => page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("xpath=following-sibling::dd[1]//code").first().textContent();
  creds = { host: await dd("Server"), port: await dd("Port"), user: await dd("Username"), pass: await dd("Password") };
  eq(creds.host, "192.168.77.1");
  ok(creds.pass.length >= 20, "password too short");
  const qr = await page.locator(".qr img").evaluate((i) => i.complete && i.naturalWidth > 0);
  ok(qr, "QR image did not load");
});
await step("a real device (other IP) can use it, and appears in the table", async () => {
  eq(phoneCurl(["-x", `http://${creds.host}:${creds.port}`, "--proxy-user", `${creds.user}:${creds.pass}`, "http://203.0.113.10/phone"]), "200");
  await page.getByRole("cell", { name: "192.168.77.2" }).waitFor({ timeout: 8000 });
  await page.getByRole("cell", { name: "Password" }).first().waitFor();
});
await step("without credentials the device gets 407", async () => {
  eq(phoneCurl(["-x", `http://${creds.host}:${creds.port}`, "http://203.0.113.10/phone"]), "407");
});
await step("Revoke cuts the device off and marks it revoked", async () => {
  await page.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("cell", { name: "Revoked" }).waitFor({ timeout: 8000 });
  eq(phoneCurl(["-x", `http://${creds.host}:${creds.port}`, "--proxy-user", `${creds.user}:${creds.pass}`, "http://203.0.113.10/phone"]), "000");
});
await step("Stop sharing returns to the start form", async () => {
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await page.getByRole("button", { name: "Start sharing" }).waitFor({ timeout: 8000 });
});

console.log("\n== Phone provides proxy: profiles and diagnosis");
await step("add a phone profile, Test explains what is wrong, then delete it", async () => {
  await page.getByRole("radio", { name: /Phone provides proxy/ }).click();
  await page.getByRole("button", { name: "Add a profile" }).click();
  await page.getByLabel("Name", { exact: true }).fill("My phone");
  await page.getByLabel(/Phone address/).fill("192.168.77.2");
  await page.getByLabel("Port", { exact: true }).fill("8000");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByText("My phone").waitFor();
  await page.getByRole("button", { name: "Test" }).click();
  await page.getByText("Could not reach the proxy at that address and port.").first().waitFor({ timeout: 12000 });
  await page.getByText(/same network/).waitFor();
  await shot("phone-profile-test");
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByText("No saved phone profiles yet.").waitFor();
});
await step("iPhone limitation is stated plainly", async () => {
  await page.getByText(/iOS has no built-in proxy server/).waitFor();
});

console.log("\n== Help, diagnostics");
await step("Help & User Guide is searchable and has a table of contents", async () => {
  await page.getByRole("button", { name: "Help & User Guide" }).click();
  await page.getByRole("navigation", { name: "Table of contents" }).waitFor();
  await page.getByLabel("Search the guide").fill("restore");
  await page.getByRole("heading", { name: "Recovery" }).waitFor();
  await page.getByLabel("Search the guide").fill("zzzzqqqq");
  await page.getByText(/No topics match/).waitFor();
  await page.getByLabel("Search the guide").fill("");
  await page.getByRole("heading", { name: "Computer provides proxy (share with a phone)" }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll("img.guide-img").length >= 4, null, { timeout: 8000 });
  const loaded = await page.locator("img.guide-img").evaluateAll((imgs) => imgs.every((i) => i.complete && i.naturalWidth > 0));
  ok(loaded, "a guide screenshot failed to load");
  await shot("help");
});
await step("Diagnostics shows real agent data and recent sessions", async () => {
  await page.getByRole("button", { name: "Diagnostics" }).click();
  await page.getByRole("heading", { name: "Recent sessions" }).waitFor();
  const txt = await page.locator("pre").textContent();
  ok(txt.includes('"platform"') && txt.includes('"agent"'), "diagnostics JSON missing");
  ok(!/password|token/i.test(txt.replace(/"passwordStorage"/g, "")), "secret-looking field in diagnostics");
  await page.locator("table tbody tr").first().waitFor();
  await shot("diagnostics");
});
await step("no JavaScript errors were logged", async () => { eq(errors.join(" | "), ""); });

await browser.close();
console.log(`\nUI RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
