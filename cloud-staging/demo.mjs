// The prompt is terminal-only. Never log a cookie, UID or password to CI.
import { withDb, seedOwner } from "./fixtures.mjs";
import { remove } from "./client.mjs";
import { uiOrigin } from "./firebase.mjs";
import { isProductionRuntime } from "../api/_lib/runtime.mjs";
import { once } from "node:events";

if (!process.stdout.isTTY || !process.stdin.isTTY || isProductionRuntime())
  throw Error("Use a local interactive development terminal");
const test = await fetch(uiOrigin + "/api/auth/session", { redirect: "error" });
if (!test.ok) throw Error("Start the local Worker and UI first");
const owner = await withDb(process.argv[2], true, (db) => seedOwner(db));
try {
  console.log("Disposable local demo only", uiOrigin + "/command-center/");
  console.log(owner.email, owner.password);
  console.log("Press Enter before shutting down the services to remove this disposable account.");
  process.stdin.resume();
  await Promise.race([once(process.stdin, "data"), once(process, "SIGINT"), once(process, "SIGTERM")]);
} finally {
  process.stdin.pause();
  await remove(owner);
}
