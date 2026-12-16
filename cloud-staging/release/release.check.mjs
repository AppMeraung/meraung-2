import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { prepare, fixture } from "./config.mjs";
import { messaging } from "./oauth.mjs";
import worker from "./entry.mjs";

const from = fixture("studio");
const ok = { ...from, SITE_URL: "https://app.example.org" };
test("Separate resources and origin. No demo, payment, push, or credential leaks by default", () => {
  const cfg = prepare({
    ...ok,
    PUSH_MODE: undefined,
    FCM_SERVICE_ACCOUNT: "sensitive-string",
    FIREBASE_WEB_API_KEY: "private-string",
  });
  assert.equal(cfg.vars.FCM_ENABLED, "false");
  assert.equal(cfg.vars.FCM_VALIDATE_ONLY, "true");
  assert.notEqual(cfg.vars.PAYMENTS_ENABLED, "true");
  assert.notEqual(cfg.vars.MERAUNG_DEMO_MODE, "true");
  assert.ok(!cfg.queues && !cfg.workers_dev && !cfg.preview_urls);
  assert.doesNotMatch(JSON.stringify(cfg), /sensitive-string|private-string|local-only/);
  assert.throws(() => prepare(from));
  for (const [key, val] of Object.entries({
    FIREBASE_PROJECT_ID: "demo-sample",
    SITE_URL: "http://127.0.0.1",
    DB_ID: "local-only",
    FILES_BUCKET: "",
    PUSH_MODE: "enabled",
  }))
    assert.throws(() => prepare({ ...ok, [key]: val }));
  const cfg2 = prepare(ok);
  if (cfg2.vars.APP_SCOPE) {
    const top = prepare({ ...ok, APP_SCOPE: "topup" });
    assert.equal(top.d1_databases.length, 2);
    assert.throws(() => prepare({ ...ok, APP_SCOPE: "topup", TOPUP_DB_ID: ok.DB_ID }));
    assert.throws(() => prepare({ ...ok, APP_SCOPE: "other" }));
  }
  if (cfg2.ratelimits) assert.throws(() => prepare({ ...ok, LIMIT_NAMESPACE: "0" }));
});
test("Release build refuses emulator and unexpected origins before accessing data", async () => {
  for (const [url, opts] of [
    ["https://elsewhere.invalid", {}],
    [ok.SITE_URL, { FIREBASE_PROJECT_ID: "demo-other" }],
    [ok.SITE_URL, { FIREBASE_WEB_API_KEY: "" }],
  ])
    assert.equal(
      (await worker.fetch(new Request(url), { ...ok, FIREBASE_WEB_API_KEY: "dummy", ...opts })).status,
      503,
    );
});
test("FCM never authenticates disabled or foreign projects", async () => {
  let requests = 0;
  const local = async () => {
    requests++;
    throw Error("unexpected");
  };
  for (const vars of [
    {},
    { FCM_ENABLED: "true", FIREBASE_PROJECT_ID: "demo-account" },
    { FCM_ENABLED: "true", FCM_SERVICE_ACCOUNT: "{}" },
  ])
    await assert.rejects(messaging({ ...ok, ...vars }, local).accessToken());
  await assert.rejects(messaging({ ...ok, FCM_ENABLED: "true" }, local).accessToken("other"));
  assert.equal(requests, 0);
});
test("Scoped OAuth signature, explicit validate-only delivery, no private payload forwarding", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const project = ok.FIREBASE_PROJECT_ID;
  const env = {
    ...ok,
    FCM_ENABLED: "true",
    FCM_SERVICE_ACCOUNT: JSON.stringify({
      type: "service_account",
      project_id: project,
      client_email: "synthetic@" + project + ".iam.gserviceaccount.com",
      private_key: privateKey.export({ format: "pem", type: "pkcs8" }),
    }),
  };
  const token = "synthetic-access-token";
  let calls = 0;
  const transport = messaging(env, async (url, opts) => {
    assert.equal(opts.redirect, "error");
    calls++;
    if (calls === 1) {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      const form = new URLSearchParams(opts.body);
      const [h, p, s] = form.get("assertion").split(".");
      assert(verify("sha256", Buffer.from(h + "." + p), publicKey, Buffer.from(s, "base64url")));
      const claims = JSON.parse(Buffer.from(p, "base64url"));
      assert.equal(claims.aud, url);
      assert.equal(claims.scope, "https://www.googleapis.com/auth/firebase.messaging");
      assert.equal(claims.exp - claims.iat, 900);
      return Response.json({ token_type: "Bearer", access_token: token });
    }
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/" + project + "/messages:send");
    const payload = JSON.parse(opts.body);
    assert.equal(payload.validate_only, true);
    assert.deepEqual(payload.message.data, { category: "message" });
    assert(!opts.body.includes("secret-content"));
    return Response.json({});
  });
  assert.equal(await transport.accessToken(project), token);
  const init = {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
    body: JSON.stringify({
      message: { token: "q".repeat(60), data: { category: "message", private: "secret-content" } },
    }),
  };
  await assert.rejects(transport.fetch("https://wrong.invalid", init));
  await transport.fetch("https://fcm.googleapis.com/v1/projects/" + project + "/messages:send", init);
  assert.equal(calls, 2);
});
