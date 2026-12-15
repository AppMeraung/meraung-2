// Explicit loopback routes only. Never serve .env, logs, fixtures or Vercel functions.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { isProductionRuntime } from "../api/_lib/runtime.mjs";
import { uiOrigin } from "./firebase.mjs";
if (isProductionRuntime()) throw Error("Local development only");
const ui = new URL(uiOrigin);
const assets = new Map();
for (const [file, type] of [
  ["/command-center/index.html", "text/html; charset=utf-8"],
  ["/command-center/app.js", "text/javascript; charset=utf-8"],
  ["/command-center/dashboard.css", "text/css; charset=utf-8"],
  ["/brand/meraung-navy.png", "image/png"],
  ["/favicon.ico", "image/x-icon"],
]) {
  let bytes = readFileSync(new URL(".." + file, import.meta.url));
  if (file.endsWith(".html")) {
    bytes = bytes
      .toString()
      .replace(/<link[^>]+https:\/\/fonts[^>]+>/g, "")
      .replace("Private workspace", "Local preview · demo accounts only");
  }
  assets.set(file, { type, bytes });
}
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  );
  if (req.headers.host !== ui.host || (req.headers.origin && req.headers.origin !== uiOrigin))
    return res.writeHead(403).end();
  try {
    const url = new URL(req.url, ui);
    if (url.origin !== uiOrigin) return res.writeHead(403).end();
    if (url.pathname.startsWith("/api/")) {
      const headers = {};
      for (const h of ["origin", "cookie", "content-type"]) if (req.headers[h]) headers[h] = req.headers[h];
      const upstream = await fetch("http://127.0.0.1:8808" + url.pathname + url.search, {
        method: req.method,
        headers,
        body: ["POST", "PUT"].includes(req.method) ? req : undefined,
        duplex: "half",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      for (const h of ["content-type", "content-disposition", "set-cookie"])
        if (upstream.headers.has(h)) res.setHeader(h, upstream.headers.get(h));
      return res.writeHead(upstream.status).end(Buffer.from(await upstream.arrayBuffer()));
    }
    const asset = assets.get(
      ["/", "/command-center/"].includes(url.pathname) ? "/command-center/index.html" : url.pathname,
    );
    if (req.method !== "GET" || !asset) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
  } catch {
    res.writeHead(502).end();
  }
}).listen(Number(ui.port), ui.hostname, () => console.log(uiOrigin + "/command-center/"));
