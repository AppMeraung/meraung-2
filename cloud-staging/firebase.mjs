// The local configuration uses an isolated emulator. A separate auth emulator, D1 database and bucket per app.
// Never decode an arbitrary bearer as identity. Bind tokens to a login that the
// Worker obtained from Firebase and recheck that account on every private request.
const demo = "demo-meraung-2";
export const uiOrigin = "http://127.0.0.1:5208";
const emulator = "http://127.0.0.1:9118/";
export const json = (body, status = 200) => Response.json(body, { status });
export function reject(status, code = "AUTH_REQUIRED", error = "Sila log masuk semula.") {
  throw json({ code, error }, status);
}
const unavailable = () => reject(503, "UNAVAILABLE", "Perkhidmatan ujian tidak tersedia.");
const now = () => Math.floor(Date.now() / 1000);
export async function body(req) {
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
    reject(415, "JSON_REQUIRED", "Gunakan JSON.");
  if (!req.body) reject(400, "INVALID_INPUT", "Data kosong.");
  const bytes = [];
  let size = 0;
  for await (const part of req.body) {
    size += part.byteLength;
    if (size > 16384) reject(413, "TOO_LARGE", "Data terlalu besar.");
    bytes.push(part);
  }
  const raw = await new Blob(bytes).text();
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    /* invalid JSON */
  }
  reject(400, "INVALID_INPUT", "Semak maklumat yang dimasukkan.");
}
export async function hash(token) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
export const isLocal = (env) => env.FIREBASE_PROJECT_ID === demo;
export function requireOrigin(request, env) {
  const url = new URL(request.url);
  const allowed = isLocal(env) ? uiOrigin : env.SITE_URL;
  if (allowed !== url.origin || (request.headers.has("Origin") && request.headers.get("Origin") !== allowed))
    reject(403);
  if (
    !isLocal(env) &&
    (!env.FIREBASE_WEB_API_KEY ||
      !env.FIREBASE_PROJECT_ID ||
      env.FIREBASE_PROJECT_ID.startsWith("demo-") ||
      url.protocol !== "https:" ||
      env.MERAUNG_RUNTIME !== "production" ||
      env.MERAUNG_DEMO_MODE === "true")
  )
    reject(403);
}
async function firebase(env, method, params) {
  const path = "identitytoolkit.googleapis.com/v1/accounts:" + method;
  const url =
    (isLocal(env) ? emulator : "https://") +
    path +
    "?key=" +
    (isLocal(env) ? "demo-key" : encodeURIComponent(env.FIREBASE_WEB_API_KEY));
  const res = await fetch(url, {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(6500),
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
  });

  if (res.status === 400 || res.status === 401) reject(401);
  if (!res.ok) unavailable();
  return res.json();
}
async function lookup(env, token, uid) {
  const result = await firebase(env, "lookup", { idToken: token });
  const account = result.users?.[0];
  if (
    !account ||
    account.localId !== uid ||
    account.disabled ||
    !account.emailVerified ||
    !account.email ||
    (isLocal(env) && !account.email.endsWith("@example.invalid"))
  )
    reject(401);
  const since = Number(account.validSince);
  if (!Number.isSafeInteger(since) || since < 0) unavailable();
  return { id: uid, email: account.email, since };
}
// A random envelope makes two sign-ins within a second independent, even if
// the provider returns exactly the same token. Only hashes are kept in D1.
function unwrap(value) {
  if (typeof value !== "string" || value.length > 12000 || !/^[0-9a-f-]{36}:[^\s]+$/.test(value)) reject(401);
  return value.slice(37);
}
async function credentials(env, email, password) {
  if (
    typeof email !== "string" ||
    email.length > 254 ||
    !(isLocal(env) ? /^[A-Za-z0-9._+-]{1,64}@example[.]invalid$/ : /^[^\s@]+@[^\s@]+\.[^\s@]+$/).test(
      email,
    ) ||
    typeof password !== "string" ||
    !password.length ||
    password.length > 256
  )
    reject(401);
  return firebase(env, "signInWithPassword", {
    email: email.trim(),
    password,
    returnSecureToken: true,
  });
}
// There is deliberately no HTTP registration, admin provisioning or refresh route.
// Only a UID and email pair pinned by the D1 administrator can open a session.
export async function issue(env, input) {
  const { idToken, localId: uid, expiresIn } = await credentials(env, input.email, input.password);
  const ttl = Number(expiresIn);
  if (!uid || !idToken || !Number.isInteger(ttl) || ttl < 1 || ttl > 3600) unavailable();
  // Only inspect a token returned directly by Firebase's sign-in API.
  // A token from a different emulator project must never mint a session.
  let claims;
  try {
    const payload = idToken.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
    claims = JSON.parse(atob(payload));
  } catch {
    reject(401);
  }
  if (
    claims.aud !== env.FIREBASE_PROJECT_ID ||
    claims.sub !== uid ||
    claims.iss !== "https://securetoken.google.com/" + env.FIREBASE_PROJECT_ID ||
    !Number.isSafeInteger(claims.auth_time) ||
    claims.auth_time > now() + 30
  )
    reject(401);
  const user = await lookup(env, idToken, uid);
  const authTime = claims.auth_time;
  if (user.since > authTime) reject(401);
  const token = crypto.randomUUID() + ":" + idToken;
  const result = await env.DB.prepare(
    "INSERT INTO auth_sessions(access_hash,expires,uid,authenticated) SELECT ?,?,uid,? FROM app_users WHERE uid=? AND email=? AND deleting=0",
  )
    .bind(await hash(token), now() + ttl, authTime, uid, user.email)
    .run();
  if (result.meta.changes !== 1) reject(401);
  return { token, ttl, email: user.email };
}
export function cookie(key = "", ttl = 0) {
  return "meraung_local=" + key + "; Path=/api; HttpOnly; SameSite=Strict; Max-Age=" + ttl;
}
function sessionKey(req) {
  return /(?:^|; *)meraung_local=([^;]+)/.exec(req.headers.get("cookie") || "")?.[1];
}
export async function session(req, env) {
  const key = sessionKey(req);
  const token = unwrap(key);
  const row = await env.DB.prepare(
    "SELECT s.*,u.email,u.deleting FROM auth_sessions s JOIN app_users u ON u.uid=s.uid WHERE s.access_hash=? AND s.expires>?",
  )
    .bind(await hash(key), now())
    .first();
  if (!row || row.deleting) reject(401);
  const user = await lookup(env, token, row.uid);
  if (user.email !== row.email || row.authenticated < user.since) reject(401);
  return {
    uid: row.uid,
    email: user.email,
    authenticated: row.authenticated,
    access: row.access_hash,
    token,
  };
}
export async function logout(req, env) {
  const key = sessionKey(req);
  unwrap(key);
  await env.DB.prepare("DELETE FROM auth_sessions WHERE access_hash=?")
    .bind(await hash(key))
    .run();
  return json({ ok: true });
}
// Deletion exercises only disposable emulator accounts. Live project removal
// needs its own approved migration and provider revocation flow.
export async function removeTestUser(env, auth) {
  if (env.FIREBASE_PROJECT_ID !== demo) reject(403, "LOCAL_ONLY", "Akaun ujian setempat sahaja.");
  if (now() - auth.authenticated > 300) reject(403, "RECENT_LOGIN_REQUIRED", "Sila log masuk semula.");
  const uid = auth.uid;
  const marked = await env.DB.prepare("UPDATE app_users SET deleting=1 WHERE uid=? AND deleting=0")
    .bind(uid)
    .run();
  if (marked.meta.changes !== 1) reject(401);
  // A failed or ambiguous Auth call must leave every photo intact. Keep the
  // lock until the emulator confirms the outcome, even if the Worker exits.
  await firebase(env, "delete", { idToken: auth.token });
  await purgeLocalFiles(env, uid);
  return json({ ok: true });
}

async function purgeLocalFiles(env, uid) {
  // D1 holds the complete list until the last idempotent R2 delete succeeds.
  const { results } = await env.DB.prepare("SELECT id FROM private_files WHERE owner=?").bind(uid).all();
  for (const { id } of results) await env.FILES.delete("private/" + id);
  await env.DB.prepare("DELETE FROM app_users WHERE uid=? AND deleting=1").bind(uid).run();
}

// CLI only, with the Worker stopped. Never call this from an HTTP endpoint.
// Look up only UIDs for which a signed-in user already requested deletion.
export async function recoverLocalCleanup(env) {
  if (env.FIREBASE_PROJECT_ID !== demo) unavailable();
  const { results } = await env.DB.prepare("SELECT uid FROM app_users WHERE deleting=1").all();
  let purged = 0,
    restored = 0;
  for (const { uid } of results) {
    const res = await fetch(
      emulator + "identitytoolkit.googleapis.com/v1/projects/" + demo + "/accounts:lookup",
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(6500),
        headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
        body: JSON.stringify({ localId: [uid] }),
      },
    );
    if (!res.ok) unavailable();
    const lookup = await res.json();
    if (lookup.kind !== "identitytoolkit#GetAccountInfoResponse") unavailable();
    const users = lookup.users === undefined ? [] : lookup.users;
    if (!Array.isArray(users) || users.length > 1) unavailable();
    if (users.length) {
      if (users[0]?.localId !== uid || !users[0]?.email?.endsWith("@example.invalid")) unavailable();
      // Authentication still exists, so file deletion never began.
      await env.DB.prepare("UPDATE app_users SET deleting=0 WHERE uid=? AND deleting=1").bind(uid).run();
      restored++;
    } else {
      await purgeLocalFiles(env, uid);
      purged++;
    }
  }
  return { purged, restored };
}
