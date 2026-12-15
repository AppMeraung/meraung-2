import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { saasProjects } from "../data/saas-projects.mjs";
import { emulatorUser, cleanupEmulatorUser, withDb, seedOwner } from "./fixtures.mjs";
import { call, login, remove } from "./client.mjs";

const outsider = await emulatorUser();
try {
  await call("/auth/register", { method: "POST", data: outsider, status: 404 });
  await call("/auth/login", { method: "POST", data: { ...outsider, role: "owner" }, status: 401 });
  await call("/command-center?demo=1", { status: 401 });
  await call("/auth/login", {
    method: "POST",
    data: outsider,
    status: 403,
    origin: "http://localhost:8080",
  });
  console.log("PASS unpinned Firebase user, self-registration, demo bypass, wrong Origin rejected");
} finally {
  await cleanupEmulatorUser(outsider);
}
const owners = new Set();
try {
  const [first, second] = await withDb(process.argv[2], true, async (db) => {
    for (const entries of [saasProjects, saasProjects.slice(1, 2)])
      owners.add(await seedOwner(db, entries));
    return Array.from(owners);
  });
  const a = await login(first),
    b = await login(second);
  const from = async (cookie, path) => (await call(path, { cookie })).json();
  assert.equal((await from(a, "/auth/session")).user.email, first.email);
  const full = await from(a, "/command-center?range=ytd");
  assert.equal(full.projects.length, saasProjects.length);
  assert.equal(full.range, "ytd");
  assert.equal(full.mode, "sample");
  assert.ok(full.projects.every((p) => p.metrics.status === "sample" && !p.metricsKey && !p.links.length));
  assert.deepEqual(
    (await from(b, "/command-center?owner=" + first.uid)).projects.map((p) => p.id),
    [saasProjects[1].id],
  );
  await call("/command-center", { cookie: a, method: "POST", data: {}, status: 404 });
  console.log(
    "PASS two pinned UID scopes, nine-project registry, no client overrides, no credentials in response",
  );
  const png = readFileSync(new URL("../brand/meraung-navy.png", import.meta.url));
  const file = await (
    await call("/files", { method: "POST", data: png, type: "image/png", cookie: a, status: 201 })
  ).json();
  assert.deepEqual(await from(b, "/files"), []);
  await call("/files/" + file.id, { cookie: b, status: 404 });
  await call("/files/" + file.id, { cookie: b, method: "DELETE", status: 404 });
  const bytes = await (await call("/files/" + file.id, { cookie: a })).arrayBuffer();
  assert.ok(png.equals(Buffer.from(bytes)));
  const device = { provider: "fcm", platform: "web", pushToken: "test_" + crypto.randomUUID() };
  const opt = async (cookie, on) =>
    call("/notification-preferences", {
      method: "PUT",
      cookie,
      data: { subscription: true, payments: false, pushEnabled: on },
    });
  const enroll = async (cookie, status) =>
    call("/notification-devices", { method: "POST", cookie, data: device, status });
  const preview = async (cookie, category) =>
    (await call("/notification-preview", { method: "POST", cookie, data: { category } })).json();
  await enroll(a, 409);
  await opt(a, true);
  await enroll(a, 200);
  await opt(b, true);
  await enroll(b, 409);
  assert.deepEqual(await preview(a, "subscription"), {
    category: "subscription",
    eligible: 1,
    dispatched: false,
  });
  assert.equal((await preview(a, "payments")).eligible, 0);
  assert.equal((await preview(b, "subscription")).eligible, 0);
  await opt(a, false);
  assert.equal((await preview(a, "subscription")).eligible, 0);
  console.log(
    "PASS R2 upload, private read and isolation, web FCM consent, category filtering, no dispatch",
  );
  await call("/auth/logout", { method: "POST", cookie: a });
  await call("/command-center", { cookie: a, status: 401 });
  await remove(first);
  owners.delete(first);
  await call("/auth/login", { method: "POST", data: first, status: 401 });
  assert.equal((await from(b, "/command-center")).projects.length, 1);
  console.log("PASS logout revocation, account removal and surviving owner");
} finally {
  for (const account of owners) await remove(account);
}
