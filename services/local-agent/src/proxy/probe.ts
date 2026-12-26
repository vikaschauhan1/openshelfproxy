import net from "node:net";

export interface ProbeResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/** Asks the proxy to open a CONNECT tunnel and reports whether it answered 200. Used to verify a session end to end. */
export function probeConnect(proxy: { host: string; port: number }, host: string, port: number, timeoutMs = 10_000): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const socket = net.connect(proxy.port, proxy.host);
    let data = "";
    const done = (r: ProbeResult) => {
      socket.destroy();
      resolve(r);
    };
    socket.setTimeout(timeoutMs, () => done({ ok: false, error: "timeout" }));
    socket.once("error", (e) => done({ ok: false, error: e.message }));
    socket.once("connect", () => socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`));
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
      const eol = data.indexOf("\r\n");
      if (eol < 0) return;
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(data.slice(0, eol))?.[1]);
      done({ ok: status === 200, status, error: status === 200 ? undefined : `HTTP ${status}` });
    });
  });
}
