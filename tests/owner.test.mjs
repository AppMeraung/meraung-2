import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker.mjs";

function setup(t) {
  const d = new DatabaseSync(":memory:");
  t.after(() => d.close());
  d.exec(readFileSync(new URL("../cloud-staging/accounts.sql", import.meta.url), "utf8"));
  const email = "owner@example.invalid",
    uid = "demo-owner",
    site = "https://portfolio.test";
  const project = "portfolio-checks";
  const env = {
    FIREBASE_PROJECT_ID: project,
    FIREBASE_WEB_API_KEY: "testing",
    MERAUNG_RUNTIME: "production",
    SITE_URL: site,
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            const stmt = d.prepare(sql);
            return {
              first: async () => stmt.get(...args) ?? null,
              run: async () => ({ meta: stmt.run(...args) }),
              all: async () => ({ results: stmt.all(...args) }),
            };
          },
        };
      },
    },
  };
  const second = Math.floor(Date.now() / 1000);
  const claims = {
    sub: uid,
    aud: project,
    iss: "https://securetoken.google.com/" + project,
    auth_time: second,
  };
  const account = { email, localId: uid, validSince: String(second - 1), emailVerified: true };
  d.prepare("INSERT INTO app_users(uid,email) VALUES(?,?)").run(uid, email);
  d.prepare("INSERT INTO portfolio(owner,project) VALUES(?,?)").run(uid, "moto");
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(new URL(url).origin, "https://identitytoolkit.googleapis.com");
    if (url.includes(":lookup?")) return Response.json({ users: [account] });
    assert.match(url, /:signInWithPassword/);
    const data = JSON.parse(opts.body);
    if (data.password !== "test-password") return new Response(null, { status: 400 });
    return Response.json({
      localId: uid,
      idToken: "opaque." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".mock",
      expiresIn: 600,
    });
  });
  const request = (path, cookie = "", body = null) =>
    worker.fetch(
      new Request(site + "/api/" + path, {
        method: body ? "POST" : "GET",
        headers: { cookie, origin: site, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env,
    );
  const login = (password = "test-password") => request("auth/login", "", { email, password });
  return { d, account, claims, login, request };
}
test("HTTPS owner access requires provider sign-in, verified email, project and D1 identity", async (t) => {
  const { account, claims, login } = setup(t);
  assert.equal((await login("wrong")).status, 401);
  account.emailVerified = false;
  assert.equal((await login()).status, 401);
  account.emailVerified = true;
  account.email = "other@example.invalid";
  assert.equal((await login()).status, 401);
  account.email = "owner@example.invalid";
  claims.aud = "other-project";
  assert.equal((await login()).status, 401);
});
test("HTTPS dashboard uses only pinned portfolio, no demo fallback, no replay on expiry or logout", async (t) => {
  const { d, login, request } = setup(t);
  const response = await login();
  assert.equal(response.status, 200);
  const set = response.headers.get("set-cookie");
  assert.match(set, /Secure/);
  assert.match(set, /HttpOnly/);
  const cookie = set.split(";")[0];
  const route = "command-center?demo=1&range=30d";
  const data = await (await request(route, cookie)).json();
  assert.equal(data.mode, "live");
  assert.deepEqual(
    data.projects.map((p) => p.id),
    ["moto"],
  );
  assert.equal(data.projects[0].metrics.status, "unavailable");
  assert.equal((await request(route, cookie + "x")).status, 401);
  assert.equal((await request("auth/logout", cookie, {})).status, 200);
  assert.equal((await request(route, cookie)).status, 401);
  const fresh = (await login()).headers.get("set-cookie").split(";")[0];
  d.exec("UPDATE auth_sessions SET expires=1");
  assert.equal((await request(route, fresh)).status, 401);
});
