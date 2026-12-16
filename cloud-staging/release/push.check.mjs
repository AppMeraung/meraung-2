import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { browserDevice } from "../browser.mjs";
import { defaults, previewFCM } from "../services.mjs";
import { services } from "../services.mjs";
import worker from "./entry.mjs";

const category = Object.keys(defaults)[0];
const token = "browser".repeat(10);
function setup(t) {
  const d = new DatabaseSync(":memory:");
  t.after(() => d.close());
  d.exec("PRAGMA foreign_keys=ON");
  const schema = readFileSync(new URL("../accounts.sql", import.meta.url), "utf8");
  d.exec(schema);
  d.exec(schema);
  const active = category === "subscription";
  for (const uid of ["a", "b"]) {
    if (category === "report") d.prepare("INSERT INTO app_users(uid) VALUES(?)").run(uid);
    else d.prepare("INSERT INTO app_users VALUES(?,?,0)").run(uid, uid + "@example.invalid");
    if (active) d.prepare("INSERT INTO auth_sessions VALUES(?,?,0,unixepoch()+600)").run(uid, uid);
    else
      d.prepare("INSERT INTO auth_sessions VALUES(?,?,?,0,unixepoch()+600,unixepoch()+600)").run(
        uid,
        uid + "R",
        uid,
      );
  }
  const env = {
    FIREBASE_PROJECT_ID: "sample-fixture",
    FCM_ENABLED: "true",
    FCM_VALIDATE_ONLY: "false",
    DB: {
      prepare(sql) {
        const query = d.prepare(sql);
        const bind = (...a) => ({
          bind,
          run: async () => ({ meta: query.run(...a) }),
          first: async () => query.get(...a),
          all: async () => ({ results: query.all(...a) }),
        });
        return bind();
      },
      async batch(qs) {
        d.exec("BEGIN");
        try {
          const rs = await Promise.all(qs.map((q) => q.run()));
          d.exec("COMMIT");
          return rs;
        } catch (e) {
          d.exec("ROLLBACK");
          throw e;
        }
      },
    },
  };
  const change = (uid, method = "POST", access = uid) =>
    browserDevice(
      new Request("https://app.invalid/api/browser-push", {
        method,
        headers: { "content-type": "application/json" },
        body: method === "POST" ? JSON.stringify({ token, uid: "other" }) : undefined,
      }),
      env,
      { uid, access },
      defaults,
    );
  const count = async (uid) => (await previewFCM(env.DB, uid, category)).length;
  return { d, change, count, env };
}
test("Web opt-in refuses disabled delivery and binds the device to a single authenticated session", async (t) => {
  const { d, change, count, env } = setup(t);
  env.FCM_VALIDATE_ONLY = "true";
  await assert.rejects(change("a"), (e) => e.status === 403);
  env.FCM_VALIDATE_ONLY = "false";
  assert.equal((await change("a")).status, 200);
  await assert.rejects(change("b"), (e) => e.status === 409);
  assert.equal(await count("b"), 0);
  assert.equal(await count("a"), 1);
  await change("b", "DELETE");
  assert.equal(await count("a"), 1);
  d.exec("UPDATE auth_sessions SET access_hash='aa' WHERE uid='a'");
  assert.equal(await count("a"), 1);
  await change("a", "DELETE", "aa");
  assert.equal(await count("a"), 0);
});
test("Logout, expiry and global opt-out remove web delivery", async (t) => {
  const { d, change, count, env } = setup(t);
  await change("a");
  d.exec("UPDATE auth_sessions SET expires=0 WHERE uid='a'");
  assert.equal(await count("a"), 0);
  d.exec("DELETE FROM auth_sessions WHERE uid='a'");
  assert.equal(d.prepare("SELECT count(*) AS n FROM browser_devices").get().n, 0);
  await change("b");
  await services(
    new Request("https://app.invalid/notification-preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(defaults),
    }),
    env,
    "/notification-preferences",
    "b",
  );
  assert.equal(await count("b"), 0);
  assert.equal(d.prepare("SELECT count(*) AS n FROM browser_devices").get().n, 0);
});
if (category !== "subscription")
  test("Exactly one event on a new owner action, failed batch can resume without sending personal data", async (t) => {
    const { d, change, env } = setup(t);
    await change("a");
    if (category === "report") {
      d.exec("INSERT INTO reports(owner,jenis,lat,lng,masa) VALUES('a','🚗',1,2,3),('b','🚗',1,2,3)");
    } else {
      d.exec(
        "INSERT INTO orders(id,owner,request_id,amount_cents,details) VALUES('x','a','t',1,'{}'),('y','b','t',1,'{}');UPDATE orders SET status='paid'; UPDATE orders SET status='paid';",
      );
    }
    const pending = () => d.prepare("SELECT count(*) AS n FROM push_outbox").get().n;
    assert.equal(pending(), 1);
    env.PUSH_QUEUE = {
      sendBatch: async () => {
        throw Error("offline");
      },
    };
    await assert.rejects(worker.scheduled({}, env), /offline/);
    assert.equal(pending(), 1);
    const sent = [];
    env.PUSH_QUEUE.sendBatch = async (events) => sent.push(...events);
    await worker.scheduled({}, env);
    assert.equal(sent.length, 0);
    d.exec("UPDATE push_outbox SET retry_at=0");
    await worker.scheduled({}, env);
    assert.deepEqual(sent, [{ body: { uid: "a", category } }]);
    assert.equal(pending(), 0);
  });

test("Returning browser can re-register its token. No takeover from another active user", async (t) => {
  const { d, change, count } = setup(t);
  await change("a");
  if (category === "subscription") d.exec("INSERT INTO auth_sessions VALUES('new','a',0,unixepoch()+600)");
  else d.exec("INSERT INTO auth_sessions VALUES('new','fresh','a',0,unixepoch()+600,unixepoch()+900)");
  await change("a", "POST", "new");
  assert.equal(await count("a"), 1);
  assert.equal((await (await change("a", "GET")).json()).enabled, false);
  await assert.rejects(change("b"), (e) => e.status === 409);
  assert.equal(await count("b"), 0);
  d.exec("UPDATE auth_sessions SET expires=0 WHERE access_hash='new'");
  await change("b");
  assert.equal(await count("a"), 0);
  assert.equal(await count("b"), 1);
});
