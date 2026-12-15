import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dispatch } from "../cloud-staging/fcm.mjs";
import { validDevice } from "../cloud-staging/device.mjs";
const event = { uid: "one", category: "subscription" };
const demo = JSON.parse(readFileSync(new URL("../cloud-staging/wrangler.local.jsonc", import.meta.url))).vars;
function setup(t) {
  const d = new DatabaseSync(":memory:");
  t.after(() => d.close());
  d.exec(readFileSync(new URL("../cloud-staging/accounts.sql", import.meta.url), "utf8"));
  const calls = [];
  const env = {
    FIREBASE_PROJECT_ID: "qa-cloud",
    SITE_URL: "https://app.test",
    FCM_ENABLED: "true",
    FCM_CREDENTIALS: {
      async accessToken(project) {
        assert.equal(project, "qa-cloud");
        return "local-access-credential";
      },
    },
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return { all: async () => ({ results: d.prepare(sql).all(...args) }) };
          },
        };
      },
    },
  };
  for (const id of ["one", "two"]) {
    d.prepare("INSERT INTO app_users VALUES(?,?,0)").run(id, id + "@example.invalid");
    d.prepare("INSERT INTO notification_settings VALUES (?,?)").run(
      id,
      JSON.stringify({ pushEnabled: true, [event.category]: true }),
    );
    d.prepare("INSERT INTO fcm_devices VALUES (?,?,?,?)").run(id, id, id.repeat(20), "web");
  }
  const mock = async (url, opts) => {
    assert.equal(url, "https://fcm.googleapis.com/v1/projects/qa-cloud/messages:send");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.headers.Authorization, "Bearer local-access-credential");
    calls.push(JSON.parse(opts.body));
    return Response.json({ name: "test" });
  };
  return { env, d, calls, mock };
}
test("Firebase demo or disabled FCM cannot contact the gateway", async (t) => {
  const { env, d, calls, mock } = setup(t);
  assert.equal((await dispatch({ ...env, FCM_ENABLED: "false" }, event, mock)).dryRun, true);
  d.prepare("UPDATE fcm_devices SET token=? WHERE uid='one'").run("test_" + "a".repeat(36));
  const testEnv = { ...env, ...demo };
  assert.deepEqual(await dispatch(testEnv, event, mock), { eligible: 1, sent: 0, dryRun: true });
  assert.equal(validDevice(env, "test_" + "a".repeat(36)), false);
  assert.equal(validDevice(testEnv, "one".repeat(20)), false);
  assert.equal(calls.length, 0);
});
test("only owner devices receive minimal payload through mock FCM", async (t) => {
  const { env, d, mock, calls } = setup(t);
  await dispatch(env, { ...event, token: "two".repeat(20), text: "private" }, mock);
  assert.deepEqual(calls, [{ message: { token: "one".repeat(20), data: { category: event.category } } }]);
  d.prepare("UPDATE notification_settings SET prefs=? WHERE uid=?").run(
    JSON.stringify({ pushEnabled: true, [event.category]: false }),
    "one",
  );
  assert.equal((await dispatch(env, event, mock)).eligible, 0);
  await assert.rejects(dispatch(env, { ...event, category: "unknown" }, mock));
  assert.equal(calls.length, 1);
});
test("logout of device or account deletion during authorization cancels dispatch", async (t) => {
  const { env, d, mock, calls } = setup(t);
  env.FCM_CREDENTIALS.accessToken = async () => {
    d.exec("UPDATE app_users SET deleting=1 WHERE uid='one'");
    return "mock-only-credential";
  };
  assert.equal((await dispatch(env, event, mock)).sent, 0);
  assert.equal(calls.length, 0);
});
