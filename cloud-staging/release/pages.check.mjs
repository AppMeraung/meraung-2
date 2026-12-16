import { test } from "node:test";
import assert from "node:assert/strict";
import pages from "./web/pages.mjs";
test("Pages separates API and files, keeps the session private, rejects preview origins", async () => {
  const calls = [];
  const env = {
    SITE_URL: "https://app.invalid",
    ASSETS: {
      async fetch(r) {
        calls.push("assets");
        assert(!r.headers.has("Authorization"));
        assert(!r.headers.has("Cookie"));
        return new Response("static");
      },
    },
    API: {
      async fetch(r) {
        calls.push("api");
        assert.equal(r.headers.get("Authorization"), "Bearer example");
        return new Response("ok");
      },
    },
  };
  const use = async (p) =>
    pages.fetch(
      new Request(new URL(p, env.SITE_URL), {
        headers: { Cookie: "session=fixture", Authorization: "Bearer example" },
      }),
      env,
    );
  assert.equal((await use("https://other.invalid/account.html")).status, 403);
  assert.equal((await use("/payment.html")).status, 404);
  assert.equal(await (await use("/api/browser-push")).text(), "ok");
  assert.equal(await (await use("/auth/login")).text(), "ok");
  assert.equal(await (await use("/files/1")).text(), "ok");
  assert.equal(await (await use("/account.html")).text(), "static");
  assert.deepEqual(calls, ["api", "api", "api", "assets"]);
});
