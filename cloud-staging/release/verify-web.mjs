// Exercise the packaged Pages and Worker entry points together. Only the
// identity endpoint and the notification service are fixtures. D1 and R2
// run in a disposable Wrangler environment with no remote bindings.
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { fixture, prepare } from "./config.mjs";
import worker from "./entry.mjs";
import pages from "./web/pages.mjs";
import { previewFCM, defaults } from "../services.mjs";
const { getPlatformProxy } = createRequire(realpathSync(process.argv[2]))("wrangler");
const proxy = await getPlatformProxy({
  configPath: fileURLToPath(new URL("../wrangler.local.jsonc", import.meta.url)),
  persist: false,
  remoteBindings: false,
});
const realFetch = globalThis.fetch;
try {
  const db = proxy.env.DB;
  const schema = readFileSync(new URL("../accounts.sql", import.meta.url), "utf8");
  await db.batch(
    schema
      .split(/;(?!\s*END;)/i)
      .filter((a) => a.trim())
      .map((a) => db.prepare(a)),
  );
  const cfg = prepare(fixture(), true);
  const origin = cfg.vars.SITE_URL,
    project = cfg.vars.FIREBASE_PROJECT_ID,
    owner = !!cfg.vars.MERAUNG_RUNTIME;
  const queue = [];
  const env = {
    ...cfg.vars,
    FIREBASE_WEB_API_KEY: "fixture-public-key",
    FCM_VALIDATE_ONLY: "false",
    DB: db,
    FILES: proxy.env.FILES,
    RATE_LIMIT: { limit: async () => ({ success: true }) },
    PUSH_QUEUE: { sendBatch: async (events) => queue.push(...events) },
  };
  const tokens = new Map();
  globalThis.fetch = async (url, opts) => {
    const target = new URL(url);
    assert.equal(target.origin, "https://identitytoolkit.googleapis.com");
    const data = JSON.parse(opts.body);
    if (target.pathname.endsWith(":signInWithPassword")) {
      const id = data.email.split("@")[0];
      const claims = {
        sub: id,
        aud: project,
        iss: "https://securetoken.google.com/" + project,
        auth_time: Math.floor(Date.now() / 1000),
      };
      const idToken = "demo." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".local";
      tokens.set(idToken, { email: data.email, emailVerified: true, validSince: "0", localId: id });
      return Response.json({ localId: id, idToken, refreshToken: crypto.randomUUID(), expiresIn: "3000" });
    }
    assert(target.pathname.endsWith(":lookup"));
    return Response.json({ users: [tokens.get(data.idToken)] });
  };
  function api(path, auth = {}, method = "GET", data) {
    const binary = data instanceof Uint8Array;
    const req = new Request(origin + (owner && !path.startsWith("/api/") ? "/api" : "") + path, {
      method,
      headers: { Origin: origin, ...auth, "Content-Type": binary ? "image/png" : "application/json" },
      body: binary ? data : JSON.stringify(data),
    });
    return pages.fetch(req, { SITE_URL: origin, API: { fetch: (r) => worker.fetch(r, env, {}) } });
  }
  async function login(uid) {
    const email = uid + "@example.invalid";
    if (owner) await db.prepare("INSERT INTO app_users(uid,email) VALUES(?,?)").bind(uid, email).run();
    const res = await api("/auth/login", {}, "POST", { email, password: "local-only-password" });
    assert.equal(res.status, 200, "login");
    return owner
      ? { Cookie: res.headers.get("set-cookie").split(";")[0] }
      : { Authorization: "Bearer " + (await res.json()).token };
  }
  const a = await login("alice"),
    b = await login("bob");
  const data = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]);
  const file = await api("/files", a, "POST", data);
  assert(file.ok, "upload " + file.status);
  const key = "/files/" + (await file.json()).id;
  assert.equal((await api(key, b)).status, 404, "isolation");
  assert.deepEqual(new Uint8Array(await (await api(key, a)).arrayBuffer()), data);
  assert.equal((await api("/api/browser-push", a, "POST", { token: "dummy-browser".repeat(6) })).status, 200);
  const category = Object.keys(defaults)[0];
  assert.equal((await previewFCM(db, "alice", category)).length, 1);
  if (!owner) {
    if (category === "report")
      await db.prepare("INSERT INTO reports(owner,jenis,lat,lng,masa) VALUES('alice','🚗',1,2,3)").run();
    else {
      await db
        .prepare(
          "INSERT INTO orders(id,owner,request_id,amount_cents,details) VALUES('1','alice','order-1',10,'{}')",
        )
        .run();
      await db.prepare("UPDATE orders SET status='paid' WHERE id='1'").run();
    }
    await worker.scheduled({}, env);
    assert.deepEqual(queue, [{ body: { uid: "alice", category } }]);
  }
  assert((await api(key, a, "DELETE")).ok);
  assert.equal((await api(key, a)).status, 404);
  assert((await api("/auth/logout", a, "POST", {})).ok);
  assert.equal((await previewFCM(db, "alice", category)).length, 0);
  assert.equal((await api("/api/browser-push", a)).status, 401);
  assert((await api("/auth/logout", b, "POST", {})).ok);
  console.log(
    "PASS Pages -> Worker, simulated HTTPS login, two isolated D1 accounts, private R2, device consent, logout and token rejection",
  );
} finally {
  globalThis.fetch = realFetch;
  await proxy.dispose();
}
