import assert from "node:assert/strict";
import { saasProjects } from "../data/saas-projects.mjs";
import { dashboard } from "./portfolio.mjs";
import { fixtures, importDemo, withDb } from "./fixtures.mjs";
await withDb(process.argv[2], false, async (db) => {
  const owner = { uid: "local-a", email: "local-" + crypto.randomUUID() + "@example.invalid" };
  const second = { uid: "local-b", email: "local-" + crypto.randomUUID() + "@example.invalid" };
  const rows = fixtures(saasProjects.slice(0, 2));
  rows[1].snapshots[1].customerPayments = null;
  await importDemo(db, owner, rows);
  await importDemo(db, owner, rows);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM snapshots").first()).n, 8);
  const result = await dashboard(db, owner.uid, "30d");
  assert.equal(result.aggregate.customerPayments.coverage.available, 1);
  assert.equal(result.aggregate.subscriptions.coverage.available, 2);
  assert.equal(
    result.aggregate.customerPayments.netVolumeMinor,
    rows[0].snapshots[1].customerPayments.netVolumeMinor,
  );
  assert.equal(
    result.aggregate.subscriptions.netReceiptsMinor,
    rows.reduce((sum, p) => sum + p.snapshots[1].subscriptions.netReceiptsMinor, 0),
  );
  assert.equal((await dashboard(db, second.uid, "30d")).projects.length, 0);
  console.log("PASS replay, separate streams, partial coverage, owner isolation");
  const altered = structuredClone(rows);
  altered[0].snapshots[0].subscriptions.active++;
  await assert.rejects(importDemo(db, owner, [...fixtures(saasProjects.slice(2, 3)), ...altered]));
  assert.equal((await dashboard(db, owner.uid, "7d")).projects.length, 2);
  await assert.rejects(importDemo(db, { ...owner, email: second.email }, rows));
  await assert.rejects(importDemo(db, { ...second, email: owner.email }, rows));
  for (const [field, value] of [
    ["projectId", "bogus"],
    ["schemaVersion", 1],
    ["currency", "USD"],
    ["status", "connected"],
    ["range", "daily"],
  ]) {
    const malformed = structuredClone(rows);
    malformed[1].snapshots[0][field] = value;
    await assert.rejects(importDemo(db, second, malformed));
  }
  assert.equal((await dashboard(db, second.uid, "30d")).projects.length, 0);
  console.log(
    "PASS conflicting import rollback, identity remap, project mismatch, schema, source, currency and range rejection",
  );
});
