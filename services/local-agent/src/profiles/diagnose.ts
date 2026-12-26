import { connectTcp, DialError } from "../proxy/dialer.js";
import { createUpstreamDialer, type UpstreamConfig } from "../proxy/upstream.js";

export interface DiagnosisStep {
  name: "reach" | "login" | "internet";
  ok: boolean;
  message: string;
}

export interface Diagnosis {
  ok: boolean;
  code: "OK" | "UNREACHABLE" | "AUTH_FAILED" | "REFUSED" | "NO_INTERNET" | "ERROR";
  message: string;
  steps: DiagnosisStep[];
  hint?: string;
}

const PHONE_HINT =
  "Check that the proxy app is running on the phone, that you used the address it shows for Wi-Fi (not mobile data), that the phone and this computer are on the same network, and that Wi-Fi client isolation is off.";

/** Tests an upstream step by step so the error says what to fix: reachable, login accepted, internet works through it. */
export async function diagnoseUpstream(cfg: UpstreamConfig, opts: { phone?: boolean; timeoutMs?: number; probe?: { host: string; port: number } } = {}): Promise<Diagnosis> {
  const steps: DiagnosisStep[] = [];
  const hint = opts.phone ? PHONE_HINT : undefined;
  try {
    const s = await connectTcp(cfg.host, cfg.port, opts.timeoutMs ?? 5000);
    s.destroy();
    steps.push({ name: "reach", ok: true, message: "The proxy answered." });
  } catch {
    steps.push({ name: "reach", ok: false, message: "Could not reach the proxy at that address and port." });
    return { ok: false, code: "UNREACHABLE", message: "Could not reach the proxy at that address and port.", steps, hint };
  }
  const dialer = createUpstreamDialer(cfg, { connectTimeoutMs: opts.timeoutMs ?? 5000, handshakeTimeoutMs: opts.timeoutMs ?? 8000 });
  const probe = opts.probe ?? { host: "1.1.1.1", port: 443 };
  try {
    const s = await dialer.dial(probe.host, probe.port);
    s.destroy();
    steps.push({ name: "login", ok: true, message: "The proxy accepted the connection." });
    steps.push({ name: "internet", ok: true, message: "Traffic went through the proxy to the internet." });
    return { ok: true, code: "OK", message: "The proxy works.", steps };
  } catch (err) {
    const code = err instanceof DialError ? err.code : "ERROR";
    if (code === "UPSTREAM_AUTH") {
      steps.push({ name: "login", ok: false, message: "The proxy rejected the username or password." });
      return { ok: false, code: "AUTH_FAILED", message: "The proxy rejected the username or password.", steps, hint };
    }
    steps.push({ name: "login", ok: true, message: "The proxy answered the handshake." });
    steps.push({ name: "internet", ok: false, message: err instanceof Error ? err.message : "Failed." });
    const refused = err instanceof DialError && /refused/i.test(err.message);
    return {
      ok: false,
      code: refused ? "REFUSED" : "NO_INTERNET",
      message: refused ? "The proxy refused to connect onward. It may not allow HTTPS (CONNECT) or may block this destination." : "The proxy could not reach the internet.",
      steps,
      hint,
    };
  }
}
