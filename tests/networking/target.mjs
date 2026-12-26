// Stand-in "internet" for the namespace test. Listens on TEST-NET addresses assigned to the loopback of the "computer" namespace.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { readFileSync } from "node:fs";

let count = 0;
const server = http.createServer((req, res) => {
  if (req.url === "/__stats") {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ count }));
  }
  count++;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ peer: req.socket.remoteAddress, host: req.headers.host, path: req.url }));
});
server.listen(80, "203.0.113.10");

// Accepts TCP on 1.1.1.1:443 so the agent's connection check ("can I reach the internet through myself?") succeeds.
net.createServer((s) => s.on("error", () => {}).on("data", () => {})).listen(443, "1.1.1.1");
console.log("target ready");

// HTTPS stand-in (self-signed) so browsers can be checked through CONNECT.
if (process.env.TARGET_CERT_DIR) {
  const dir = process.env.TARGET_CERT_DIR;
  https
    .createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (req, res) => {
      if (req.url === "/__stats") return res.end(JSON.stringify({ count }));
      count++;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ peer: req.socket.remoteAddress, tls: true, path: req.url }));
    })
    .listen(8443, "203.0.113.10");
}
