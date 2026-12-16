import { validDevice } from "./device.mjs";
import { body, json, reject } from "./firebase.mjs";

const formats = {
  "image/jpeg": [255, 216, 255],
  "image/png": [137, 80, 78, 71, 13, 10, 26, 10],
};
export const defaults = {
  subscription: true,
  payments: true,
  pushEnabled: false,
};
const bad = () => reject(400, "BAD_INPUT", "Maklumat tidak sah.");
const missing = () => reject(404, "NOT_FOUND", "Rekod tidak ditemui.");
async function preferences(db, uid) {
  const value = await db.prepare("SELECT prefs FROM notification_settings WHERE uid=?").bind(uid).first();
  return value ? JSON.parse(value.prefs) : defaults;
}
async function storeFile(req, env, uid) {
  const type = req.headers.get("Content-Type")?.split(";")[0].trim();
  const limit = 5 * 1024 * 1024;
  if (!Object.hasOwn(formats, type)) reject(415, "FILE_TYPE", "Jenis fail tidak disokong.");
  if (!req.body || Number(req.headers.get("Content-Length")) > limit) bad();
  const reader = req.body.getReader(),
    pieces = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      reject(413, "TOO_LARGE", "Had fail ialah 5 MB.");
    }
    pieces.push(value);
  }
  const bytes = new Uint8Array(await new Blob(pieces).arrayBuffer());
  if (!formats[type].every((byte, i) => bytes[i] === byte)) bad();
  const id = crypto.randomUUID(),
    key = "private/" + id;
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: type } });
  try {
    const result = await env.DB.prepare(
      "INSERT INTO private_files(id,owner,type,size) SELECT ?,uid,?,? FROM app_users WHERE uid=? AND deleting=0",
    )
      .bind(id, type, size, uid)
      .run();
    if (result.meta.changes !== 1) reject(401);
  } catch (error) {
    await env.FILES.delete(key);
    throw error;
  }
  return json({ id, type, size }, 201);
}
export async function services(req, env, path, uid) {
  const { method } = req,
    db = env.DB;
  if (path === "/notification-preferences") {
    if (method === "GET") return json(await preferences(db, uid));
    if (method === "PUT") {
      const prefs = await body(req);
      if (
        Object.keys(prefs).length !== Object.keys(defaults).length ||
        Object.keys(defaults).some((key) => typeof prefs[key] !== "boolean")
      )
        bad();
      const statements = [
        db
          .prepare(
            "INSERT INTO notification_settings(uid,prefs) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET prefs=excluded.prefs",
          )
          .bind(uid, JSON.stringify(prefs)),
      ];
      if (!prefs.pushEnabled)
        statements.push(
          db.prepare("DELETE FROM fcm_devices WHERE uid=?").bind(uid),
          db
            .prepare(
              "DELETE FROM browser_devices WHERE session_id IN (SELECT access_hash FROM auth_sessions WHERE uid=?)",
            )
            .bind(uid),
        );
      await db.batch(statements);
      return json(prefs);
    }
  }
  if (path === "/notification-devices" && method === "POST") {
    const { platform, provider, pushToken } = await body(req);
    if (provider !== "fcm" || !["web"].includes(platform) || !validDevice(env, pushToken)) bad();
    const device = await db
      .prepare(
        `INSERT INTO fcm_devices(id,uid,token,platform)
      SELECT ?,uid,?,? FROM notification_settings WHERE uid=? AND json_extract(prefs,'$.pushEnabled')=1
      ON CONFLICT(token) DO UPDATE SET platform=excluded.platform WHERE uid=excluded.uid RETURNING id`,
      )
      .bind(crypto.randomUUID(), pushToken, platform, uid)
      .first();
    if (!device) reject(409, "NOT_REGISTERED", "Pendaftaran peranti ditolak.");
    return json(device);
  }
  const device = /^\/notification-devices\/([0-9a-f-]{36})$/.exec(path);
  if (device && method === "DELETE") {
    const result = await db
      .prepare("DELETE FROM fcm_devices WHERE uid=? AND id=?")
      .bind(uid, device[1])
      .run();
    if (!result.meta.changes) missing();
    return json({ ok: true });
  }
  if (path === "/files") {
    if (method === "POST") return storeFile(req, env, uid);
    if (method === "GET")
      return json(
        (await db.prepare("SELECT id,type,size FROM private_files WHERE owner=?").bind(uid).all()).results,
      );
  }
  const match = /^\/files\/([0-9a-f-]{36})$/.exec(path);
  if (match) {
    const file = await db
      .prepare("SELECT id,type FROM private_files WHERE owner=? AND id=?")
      .bind(uid, match[1])
      .first();
    if (!file) missing();
    const key = "private/" + file.id;
    if (method === "GET") {
      const object = await env.FILES.get(key);
      if (!object) missing();
      return new Response(object.body, {
        headers: { "Content-Type": file.type, "Content-Disposition": "attachment" },
      });
    }
    if (method === "DELETE") {
      await env.FILES.delete(key);
      await db.prepare("DELETE FROM private_files WHERE id=? AND owner=?").bind(file.id, uid).run();
      return json({ ok: true });
    }
  }
  return null;
}

// Build previews only. Do not call FCM or include personal data in the payload.
export async function previewFCM(db, uid, category) {
  if (!Object.hasOwn(defaults, category) || category === "pushEnabled") bad();
  const { results } = await db
    .prepare(
      `SELECT d.token FROM (
      SELECT uid,token FROM fcm_devices
      UNION SELECT s.uid,b.token FROM browser_devices b JOIN auth_sessions s ON b.session_id=s.access_hash
      WHERE s.expires>unixepoch()
    ) d
    JOIN notification_settings p USING(uid) JOIN app_users a USING(uid)
    WHERE uid=? AND a.deleting=0 AND json_extract(p.prefs,'$.pushEnabled')=1 AND json_extract(p.prefs,?)=1`,
    )
    .bind(uid, "$." + category)
    .all();
  return results.map(({ token }) => ({
    validate_only: true,
    message: { token, data: { category } },
  }));
}
