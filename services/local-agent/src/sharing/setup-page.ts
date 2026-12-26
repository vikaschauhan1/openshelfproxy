const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface SetupPageInfo {
  host: string;
  port: number;
  protocol: "http" | "socks5";
  /** The address of the device that opened this page, so it can be approved in the dashboard. */
  clientIp: string;
  approvedOnly: boolean;
}

/** Page opened from the QR code on a phone. It shows how to configure the phone and never contains the password. */
export function renderSetupPage(i: SetupPageInfo): string {
  const proto = i.protocol === "http" ? "HTTP proxy" : "SOCKS5 proxy";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Smart Proxy setup</title><style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:1rem auto;padding:0 1rem;line-height:1.45}code{background:#eee;padding:2px 6px;border-radius:4px;font-size:1.05em}.box{border:1px solid #ccc;border-radius:8px;padding:12px;margin:12px 0}</style></head><body>
<h1>Smart Proxy setup</h1>
<p>This page does not change your phone. Enter these values in your Wi-Fi proxy settings.</p>
<div class="box"><p>Type: <strong>${proto}</strong><br>Server: <code>${esc(i.host)}</code><br>Port: <code>${i.port}</code></p>
<p>This device's address (give it to the person running Smart Proxy to approve): <code>${esc(i.clientIp)}</code></p></div>
${i.protocol === "socks5" ? "<p><strong>Note:</strong> phone Wi-Fi settings only offer an HTTP proxy. Use SOCKS5 only with an app that supports it.</p>" : ""}
<h2>Android</h2><ol><li>Settings → Wi-Fi → tap the connected network → Edit / Advanced.</li><li>Proxy → Manual.</li><li>Enter the server and port above, then Save.</li></ol>
<p>Android's Wi-Fi proxy screen has no username or password. In Smart Proxy, approve the address shown above, or use an app that supports proxy passwords.</p>
<h2>iPhone</h2><ol><li>Settings → Wi-Fi → tap ⓘ beside the network.</li><li>HTTP Proxy → Configure Proxy → Manual.</li><li>Enter the server and port. If a password is needed, turn on Authentication and enter the username and password shown in the Smart Proxy dashboard.</li></ol>
<p>Menu names vary by system version. This applies to that Wi-Fi network only, not mobile data, and only to apps that follow the system proxy.</p>
${i.approvedOnly ? "" : "<p>Your phone and the computer must be on the same Wi-Fi/LAN, and Wi-Fi client isolation must be off.</p>"}
</body></html>`;
}
