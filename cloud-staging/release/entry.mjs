import app from "../../worker.mjs";
import { messaging } from "./oauth.mjs";
import { dispatch } from "../fcm.mjs";
function context(env) {
  // The signing key is available only to the small transport adapter.
  const { FCM_SERVICE_ACCOUNT, ...safe } = env;
  safe.FCM_CREDENTIALS = messaging(env);
  return safe;
}
export default {
  ...app,
  async fetch(req, env, ctx) {
    if (
      new URL(req.url).origin !== env.SITE_URL ||
      !/^https:\/\//.test(env.SITE_URL) ||
      !env.FIREBASE_PROJECT_ID ||
      env.FIREBASE_PROJECT_ID.startsWith("demo-") ||
      !env.FIREBASE_WEB_API_KEY
    )
      return new Response(null, { status: 503 });
    if (
      req.method === "POST" &&
      /\/auth\/(?:login|register|recover|reset)$/.test(new URL(req.url).pathname)
    ) {
      if (!env.RATE_LIMIT?.limit) return new Response(null, { status: 503 });
      const hit = await env.RATE_LIMIT.limit({
        key: "auth:" + (req.headers.get("CF-Connecting-IP") || "unknown"),
      });
      if (!hit.success) return new Response(null, { status: 429 });
    }
    return app.fetch(req, context(env), ctx);
  },
  async queue(batch, env) {
    if (env.FCM_ENABLED !== "true") throw Error("dispatch_disabled");
    const safe = context(env);
    for (const message of batch.messages) {
      // One failed send must not cause replay of already acknowledged events.
      try {
        const result = await dispatch(safe, message.body, safe.FCM_CREDENTIALS.fetch);
        if (result.dryRun) throw Error("dispatch_disabled");
        message.ack();
      } catch {
        message.retry({ delaySeconds: 60 });
      }
    }
  },
};
