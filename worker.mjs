import { queue } from "./cloud-staging/fcm.mjs";
import api from "./cloud-staging/worker.mjs";
import { requireOrigin } from "./cloud-staging/firebase.mjs";
export default {
  queue,
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return api.fetch(request, env);
    try {
      requireOrigin(request, env);
    } catch {
      return new Response(null, { status: 403 });
    }
    if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
    if (url.pathname.endsWith("/")) url.pathname += "index.html";
    const asset = await env.STATIC.fetch(new Request(url, request));
    const page = new Response(asset.body, asset);
    page.headers.set("X-Content-Type-Options", "nosniff");
    page.headers.set("Referrer-Policy", "no-referrer");
    if (url.pathname.startsWith("/command-center/")) {
      page.headers.set("Cache-Control", "private, no-store");
      page.headers.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      );
      page.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
      page.headers.set("X-Frame-Options", "DENY");
    }
    return page;
  },
};
