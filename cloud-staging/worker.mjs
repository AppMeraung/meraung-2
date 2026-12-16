import {
  body,
  cookie,
  json,
  requireOrigin,
  issue,
  session,
  logout,
  removeTestUser,
  isLocal,
} from "./firebase.mjs";
import { isDemoModeAllowed } from "../api/_lib/runtime.mjs";
import { validateRange } from "../api/_lib/metrics.mjs";
import { browserDevice } from "./browser.mjs";
import { defaults, services, previewFCM } from "./services.mjs";
import { dashboard } from "./portfolio.mjs";

function withCookie(response, token, ttl) {
  response.headers.set("Set-Cookie", cookie(token, ttl));
  return response;
}
async function handle(req, env) {
  requireOrigin(req, env);
  const url = new URL(req.url);
  const { method } = req;
  if (
    (isLocal(env) && !isDemoModeAllowed(env)) ||
    (method !== "GET" && req.headers.get("Origin") !== url.origin)
  )
    return json({ error: "forbidden" }, 403);
  if (!url.pathname.startsWith("/api/")) return;
  const path = url.pathname.slice(4);
  if (path === "/auth/login" && method === "POST") {
    const { token, ttl, email } = await issue(env, await body(req));
    return withCookie(json({ authenticated: true, user: { email } }), token, ttl);
  }
  if (path === "/auth/logout" && method === "POST") return withCookie(await logout(req, env));
  if (path === "/auth/session" && method === "GET") {
    try {
      const { email } = await session(req, env);
      return json({ authenticated: true, user: { email } });
    } catch (e) {
      if (e instanceof Response && e.status === 401) return withCookie(json({ authenticated: false }));
      throw e;
    }
  }
  if (path.startsWith("/auth/")) return;
  const auth = await session(req, env);
  if (path === "/browser-push") return browserDevice(req, env, auth, defaults);
  if (path === "/command-center" && method === "GET") {
    const range = validateRange(url.searchParams.get("range"));
    return json(await dashboard(env.DB, auth.uid, range, isLocal(env) ? null : env));
  }
  if (path === "/notification-preview" && method === "POST") {
    const { category } = await body(req);
    const targets = await previewFCM(env.DB, auth.uid, category);
    return json({ category, eligible: targets.length, dispatched: false });
  }
  if (path === "/me" && method === "DELETE") return withCookie(await removeTestUser(env, auth));
  return services(req, env, path, auth.uid);
}
export default {
  async fetch(req, env) {
    let response;
    try {
      response = (await handle(req, env)) ?? json({ error: "not_found" }, 404);
    } catch (error) {
      response = error instanceof Response ? error : json({ error: "service_unavailable" }, 503);
    }
    if (!isLocal(env) && response.headers.has("Set-Cookie"))
      response.headers.set("Set-Cookie", response.headers.get("Set-Cookie") + "; Secure");
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  },
};
