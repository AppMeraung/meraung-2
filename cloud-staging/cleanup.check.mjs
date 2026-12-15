import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import * as adapter from "./firebase.mjs";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(readFileSync(new URL("accounts.sql", import.meta.url), "utf8"));
  db.exec("INSERT INTO app_users(uid,email) VALUES ('a','a@example.invalid'),('b','b@example.invalid')");
  db.exec(
    "INSERT INTO private_files(id,owner,type,size) VALUES ('file1','a','image/png',100),('file2','a','image/png',120),('other','b','image/png',130)",
  );
  const objects = new Set(["private/file1", "private/file2", "private/other"]);
  const state = { exists: true, breakFile: false, authDown: false };
  const env = {
    FIREBASE_PROJECT_ID: "demo-meraung-2",
    DB: {
      prepare(sql) {
        const q = db.prepare(sql);
        const bind = (...params) => ({
          bind,
          run: async () => ({ meta: q.run(...params) }),
          first: async () => q.get(...params),
          all: async () => ({ results: q.all(...params) }),
        });
        return bind();
      },
    },
    FILES: {
      async delete(key) {
        if (state.breakFile && key === "private/file2") throw Error("simulated R2 failure");
        objects.delete(key);
      },
    },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const u = new URL(url);
    assert.equal(u.origin, "http://127.0.0.1:9118");
    if (state.authDown) throw Error("offline");
    if (u.pathname.endsWith(":delete")) {
      assert.deepEqual(JSON.parse(options.body), { idToken: "fixture" });
      state.exists = false;
      return Response.json({});
    }
    assert(u.pathname.endsWith(":lookup"));
    assert.deepEqual(JSON.parse(options.body), { localId: ["a"] });
    return Response.json({
      kind: "identitytoolkit#GetAccountInfoResponse",
      users: state.exists ? [{ localId: "a", email: "a@example.invalid" }] : undefined,
    });
  });
  const remove = () =>
    adapter.removeTestUser(env, { uid: "a", token: "fixture", authenticated: Math.floor(Date.now() / 1000) });
  const locked = () => db.prepare("SELECT deleting FROM app_users WHERE uid='a'").get()?.deleting;
  return { env, db, state, remove, locked, objects };
}
test("Auth failure leaves both files intact and recovery waits for confirmation", async (t) => {
  const { env, state, remove, locked, objects } = fixture(t);
  state.authDown = true;
  await assert.rejects(remove());
  assert.equal(objects.size, 3);
  assert.equal(locked(), 1);
  await assert.rejects(adapter.recoverLocalCleanup(env));
  assert.equal(locked(), 1);
  state.authDown = false;
  await adapter.recoverLocalCleanup(env);
  assert.equal(locked(), 0);
  assert.equal(objects.size, 3);
  assert.equal((await remove()).status, 200);
  assert.equal(locked(), undefined);
});
test("interrupted R2 purge resumes for only the pending UID and repeated recovery is safe", async (t) => {
  const { env, db, state, remove, locked, objects } = fixture(t);
  state.breakFile = true;
  await assert.rejects(remove());
  assert.equal(locked(), 1);
  assert.equal(state.exists, false);
  state.breakFile = false;
  await adapter.recoverLocalCleanup(env);
  await adapter.recoverLocalCleanup(env);
  assert.equal(locked(), undefined);
  assert.deepEqual([...objects], ["private/other"]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM private_files").get().n, 1);
  assert.equal(db.prepare("SELECT deleting FROM app_users WHERE uid='b'").get().deleting, 0);
});
