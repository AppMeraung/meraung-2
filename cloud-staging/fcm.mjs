// Trusted queue events only. Derive recipients from D1, never from an HTTP caller.
// A scoped credential binding must be provisioned separately for an HTTPS project.
import { previewFCM } from "./services.mjs";
import { isLocal } from "./firebase.mjs";

import { validDevice } from "./device.mjs";
export async function dispatch(env, event, fetcher = fetch) {
  const { uid, category } = event ?? {};
  if (typeof uid !== "string" || !uid || uid.length > 128 || typeof category !== "string")
    throw Error("invalid_event");
  const project = env.FIREBASE_PROJECT_ID;
  const dryRun = isLocal(env) || env.FCM_ENABLED !== "true";
  if (
    !dryRun &&
    (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ||
      project.startsWith("demo-") ||
      !/^https:\/\/[^/]+$/.test(env.SITE_URL) ||
      !env.FCM_CREDENTIALS)
  )
    throw Error("configuration_required");
  const eligible = async () =>
    (await previewFCM(env.DB, uid, category))
      .map((entry) => entry.message.token)
      .filter((token) => validDevice(env, token));
  const devices = await eligible();
  if (dryRun || devices.length === 0) return { eligible: devices.length, sent: 0, dryRun };
  // Private Worker RPC. No authorization tokens in D1, device payloads or logs.
  const authorization = await env.FCM_CREDENTIALS.accessToken(project);
  if (typeof authorization !== "string" || !/^[^\s]{16,4096}$/.test(authorization))
    throw Error("credential_required");
  let sent = 0;
  for (const token of devices) {
    // Respect revocation or account deletion during credential acquisition.
    if (!(await eligible()).includes(token)) continue;
    const result = await fetcher("https://fcm.googleapis.com/v1/projects/" + project + "/messages:send", {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + authorization },
      body: JSON.stringify({ message: { token, data: { category } } }),
    });
    if (!result.ok) throw Error("fcm_unavailable");
    sent++;
  }
  return { eligible: devices.length, sent, dryRun: false };
}

export async function queue(batch, env) {
  for (const message of batch.messages) {
    const result = await dispatch(env, message.body);
    if (result.dryRun) throw Error("dispatch_disabled");
    message.ack();
  }
}
