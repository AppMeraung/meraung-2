// CLI only. A new, disposable Auth emulator account is bound to explicitly
// chosen registry IDs. These functions are intentionally outside the Worker.
import { createRequire } from "node:module";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { saasProjects } from "../data/saas-projects.mjs";
import { sampleSnapshot } from "../api/_lib/metrics.mjs";
import { normalizeDemo } from "./portfolio.mjs";

const projectId = "demo-meraung-2";
const host = "http://127.0.0.1:9118/identitytoolkit.googleapis.com/v1/accounts:";
export async function emulatorUser() {
  const email = "local-" + crypto.randomUUID() + "@example.invalid",
    password = crypto.randomUUID();
  const response = await fetch(host + "signUp?key=demo-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    redirect: "error",
    body: JSON.stringify({ email, password, emailVerified: true, targetProjectId: projectId }),
  });
  if (!response.ok) throw Error("Failed to create temporary Auth fixture");
  const { localId: uid } = await response.json();
  if (!uid) throw Error("Missing fixture UID");
  return { uid, email, password };
}
export async function cleanupEmulatorUser({ uid }) {
  const response = await fetch(host + "delete?key=demo-key", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer owner" },
    redirect: "error",
    body: JSON.stringify({ localId: uid, targetProjectId: projectId }),
  });
  if (!response.ok) throw Error("Auth fixture cleanup failed");
}

export async function withDb(wrangler, persist, fn) {
  const { getPlatformProxy } = createRequire(realpathSync(wrangler))("wrangler");
  const proxy = await getPlatformProxy({
    configPath: fileURLToPath(new URL("wrangler.local.jsonc", import.meta.url)),
    persist: persist ? { path: fileURLToPath(new URL(".wrangler/state/v3", import.meta.url)) } : false,
    remoteBindings: false,
  });
  try {
    if (proxy.env.FIREBASE_PROJECT_ID !== projectId) throw Error("Expected demo project only");
    const db = proxy.env.DB;
    for (const stmt of readFileSync(new URL("accounts.sql", import.meta.url), "utf8")
      .split(";")
      .filter((x) => x.trim()))
      await db.prepare(stmt).run();
    return await fn(db);
  } finally {
    await proxy.dispose();
  }
}
export function fixtures(projects = saasProjects, now = new Date()) {
  return projects.map((project) => ({
    id: project.id,
    snapshots: ["7d", "30d", "90d", "ytd"].map((range) => ({
      schemaVersion: 2,
      ...sampleSnapshot(project, range, now),
    })),
  }));
}
export async function importDemo(db, { uid, email }, entries) {
  if (
    typeof uid !== "string" ||
    !uid.trim() ||
    !/^local-[a-f0-9-]{36}@example\.invalid$/.test(email) ||
    !entries.length
  )
    throw Error("Missing demo owner");
  const batch = [
    db
      .prepare(
        "INSERT INTO app_users(uid,email) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET email=CASE WHEN email=excluded.email AND deleting=0 THEN email ELSE NULL END",
      )
      .bind(uid, email),
  ];
  const ids = new Set();
  for (const { id, snapshots } of entries) {
    const project = saasProjects.find((x) => x.id === id);
    if (!project || ids.has(id)) throw Error("Unknown or duplicate project");
    ids.add(id);
    batch.push(
      db.prepare("INSERT INTO portfolio(owner,project) VALUES(?,?) ON CONFLICT DO NOTHING").bind(uid, id),
    );
    const windows = new Set();
    for (const row of snapshots) {
      if (windows.has(row.range)) throw Error("Duplicate range");
      windows.add(row.range);
      const saved = { schemaVersion: 2, ...normalizeDemo(project, row.range, row) };
      // Exact replay is safe. A change in the same batch aborts all inserts.
      batch.push(
        db
          .prepare(
            "INSERT INTO snapshots(owner,project,window,payload) VALUES(?,?,?,?) ON CONFLICT(owner,project,window) DO UPDATE SET payload=CASE WHEN payload=excluded.payload THEN payload ELSE NULL END",
          )
          .bind(uid, id, row.range, JSON.stringify(saved)),
      );
    }
  }
  await db.batch(batch);
}
export async function seedOwner(db, projects) {
  const owner = await emulatorUser();
  try {
    await importDemo(db, owner, fixtures(projects));
    return owner;
  } catch (error) {
    await cleanupEmulatorUser(owner);
    throw error;
  }
}
