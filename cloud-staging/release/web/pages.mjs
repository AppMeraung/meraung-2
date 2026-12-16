// Cloudflare Pages sends API traffic to a private service binding. The
// browser keeps its own origin and never receives a Worker credential.
const csp =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'";
const owner = true;
const api = /^\/(?:api|me|auth|files|notification-preferences|notification-devices)(?:\/|$)/;
export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (u.protocol !== "https:" || env.SITE_URL !== u.origin) return new Response(null, { status: 403 });
    if (api.test(u.pathname)) {
      if (!env.API?.fetch) return new Response(null, { status: 503 });
      return env.API.fetch(request);
    }
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
    if (/^\/(?:payment(?:\.html)?|_worker\.js)$/.test(u.pathname)) return new Response(null, { status: 404 });
    // Pages serves .html files on clean paths. Retain the application URL
    // because the existing receipt and account clients use location.pathname.
    if (!owner && /^\/(?:account|terima-kasih|cart|product|thanks)$/.test(u.pathname)) {
      u.pathname += ".html";
      return Response.redirect(u.href, 302);
    }
    if (!owner) u.pathname = u.pathname.replace(/\.html$/, "").replace(/^\/index$/, "/");
    const raw = await env.ASSETS.fetch(new Request(u.href, { method: request.method, redirect: "manual" }));
    const res = new Response(raw.body, raw);
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("Referrer-Policy", "no-referrer");
    if (!owner || u.pathname.startsWith("/command-center") || u.pathname === "/firebase-messaging-sw.js") {
      res.headers.set("Content-Security-Policy", csp);
      res.headers.set("Cache-Control", "private, no-store");
    }
    return res;
  },
};
