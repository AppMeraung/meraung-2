import { body, json, reject } from "./firebase.mjs";
import { validDevice } from "./device.mjs";

// A web permission lasts only for this signed-in session. D1 follows a refresh
// through the session key and deletes the registration on logout.
export async function browserDevice(req, env, auth, defaults) {
  const db = env.DB;
  const found = async () =>
    db.prepare("SELECT 1 FROM browser_devices WHERE session_id=?").bind(auth.access).first();
  if (req.method === "DELETE") {
    await db.prepare("DELETE FROM browser_devices WHERE session_id=?").bind(auth.access).run();
    return json({ enabled: false });
  }
  const enabled =
    env.FCM_ENABLED === "true" &&
    env.FCM_VALIDATE_ONLY === "false" &&
    !env.FIREBASE_PROJECT_ID?.startsWith("demo-");
  if (req.method === "GET") return json({ available: enabled, enabled: enabled && !!(await found()) });
  if (req.method !== "POST" || !enabled) reject(403, "UNAVAILABLE", "Notifikasi belum tersedia.");
  const { token } = await body(req);
  if (!auth.access || !validDevice(env, token)) reject(400, "INVALID_DEVICE", "Peranti tidak sah.");
  try {
    const results = await db.batch([
      // The Firebase installation token survives a closed tab. Rebind only
      // to another session of this owner, or after the old session expires.
      db
        .prepare(
          `DELETE FROM browser_devices WHERE token=?1 AND session_id<>?2
          AND session_id IN (SELECT access_hash FROM auth_sessions WHERE uid=?3 OR expires<=unixepoch())
          AND EXISTS (SELECT 1 FROM auth_sessions WHERE access_hash=?2 AND uid=?3 AND expires>unixepoch())`,
        )
        .bind(token, auth.access, auth.uid),
      db
        .prepare(
          "INSERT INTO browser_devices(session_id,token) SELECT access_hash,? FROM auth_sessions WHERE uid=? AND access_hash=? AND expires>unixepoch() ON CONFLICT(session_id) DO UPDATE SET token=excluded.token",
        )
        .bind(token, auth.uid, auth.access),
      db
        .prepare(
          "INSERT INTO notification_settings(uid,prefs) SELECT ?,? WHERE EXISTS (SELECT 1 FROM browser_devices WHERE session_id=? AND token=?) ON CONFLICT(uid) DO UPDATE SET prefs=json_set(prefs,'$.pushEnabled',json('true'))",
        )
        .bind(auth.uid, JSON.stringify({ ...defaults, pushEnabled: true }), auth.access, token),
    ]);
    if (results[1].meta.changes === 1 && results[2].meta.changes === 1) return json({ enabled: true });
  } catch (e) {
    if (!String(e?.message).includes("UNIQUE constraint")) throw e;
  }
  reject(409, "NOT_REGISTERED", "Sesi atau peranti ini tidak tersedia.");
}
