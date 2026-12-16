import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const base = JSON.parse(readFileSync(new URL("../wrangler.local.jsonc", import.meta.url), "utf8"));
const project = base.vars.FIREBASE_PROJECT_ID.slice(5);
const studio = project === "meraung-studio";
const clinic = project === "rr-clinic";
const validName = /^[a-z][a-z0-9-]{1,60}[a-z0-9]$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const https = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
function need(env, k, rule) {
  if (typeof env[k] !== "string" || !rule.test(env[k])) throw Error("Semak nilai " + k);
  return env[k];
}
export function prepare(env, check = false) {
  const scope = studio ? need(env, "APP_SCOPE", /^(studio|kinlo|topup)$/) : project;
  const id = need(env, "FIREBASE_PROJECT_ID", /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
  if (id.startsWith("demo-")) throw Error("Projek emulator tidak dibenarkan");
  const site = need(env, "SITE_URL", https);
  if (!check && /\.(invalid|local|localhost|test|example)$/.test(site)) throw Error("SITE_URL ujian");
  const mode = need({ PUSH_MODE: env.PUSH_MODE ?? "off" }, "PUSH_MODE", /^(off|validate|send)$/);
  const vars = {
    FIREBASE_PROJECT_ID: id,
    SITE_URL: site,
    FCM_ENABLED: String(mode !== "off"),
    FCM_VALIDATE_ONLY: String(mode !== "send"),
  };
  const config = {
    name: need(env, "WORKER_NAME", validName),
    main: "entry.mjs",
    workers_dev: false,
    preview_urls: false,
    compatibility_date: base.compatibility_date,
    compatibility_flags: base.compatibility_flags,
    vars,
    d1_databases: [
      {
        binding: "DB",
        database_name: need(env, "DB_NAME", validName),
        database_id: need(env, "DB_ID", uuid),
      },
    ],
    r2_buckets: [{ binding: "FILES", bucket_name: need(env, "FILES_BUCKET", validName) }],
  };
  if (studio) {
    vars.APP_SCOPE = scope;
    vars.WORKER_ORIGIN = env.WORKER_ORIGIN ? need(env, "WORKER_ORIGIN", https) : site;
    if (scope === "topup") {
      config.triggers = { crons: ["23 * * * *"] };
      const id = need(env, "TOPUP_DB_ID", uuid),
        name = need(env, "TOPUP_DB_NAME", validName);
      if (id === env.DB_ID || name === env.DB_NAME) throw Error("TOPUP_DB mesti berasingan");
      config.d1_databases.push({
        binding: "TOPUP_DB",
        database_name: name,
        database_id: id,
        migrations_dir: "../../projects/lets-topup/drizzle",
      });
    }
  }
  if (project === "neavora") vars.WEB_ORIGIN = env.WEB_ORIGIN ? need(env, "WEB_ORIGIN", https) : site;
  if (project === "meraung-2")
    Object.assign(vars, { MERAUNG_RUNTIME: "production", MERAUNG_DEMO_MODE: "false" });
  if (clinic || ["jarvis-site", "makeup-store"].includes(project)) vars.PAYMENTS_ENABLED = "false";
  if (clinic || project === "loghatku") {
    const origins = (env.ALLOWED_ORIGINS || site).split(",").map((s) => s.trim());
    if (origins.some((o) => !https.test(o))) throw Error("Semak ALLOWED_ORIGINS");
    vars.ALLOWED_ORIGINS = [...new Set(origins)].join(",");
  }
  config.ratelimits = [
    {
      name: "RATE_LIMIT",
      namespace_id: need(env, "LIMIT_NAMESPACE", /^[1-9][0-9]{0,8}$/),
      simple: { limit: 20, period: 60 },
    },
  ];
  if (base.assets) config.assets = { ...base.assets, directory: "./.site" };
  if (mode !== "off" && !clinic) {
    const queue = need(env, "PUSH_QUEUE_NAME", validName);
    config.queues = {
      producers: [{ binding: "PUSH_QUEUE", queue }],
      consumers: [{ queue, max_batch_size: 5, max_batch_timeout: 5, max_retries: 3 }],
    };
  }
  if (project === "neavora") config.triggers = { crons: ["0 * * * *"] };
  if (["jarvis-site", "makeup-store", "tujuan"].includes(project))
    config.triggers = { crons: [mode === "off" ? "0 * * * *" : "*/5 * * * *"] };
  return config;
}
// Reserved .invalid names are only used for local compilation. They never point at real resources.
export function fixture(scope) {
  const prefix = studio ? scope : project;
  return {
    APP_SCOPE: scope,
    FIREBASE_PROJECT_ID: prefix + "-check",
    SITE_URL: "https://" + prefix + ".invalid",
    WORKER_NAME: prefix + "-check",
    DB_NAME: prefix + "-test",
    DB_ID: "00000000-0000-4000-8000-000000000000",
    TOPUP_DB_NAME: "topup-test-b",
    TOPUP_DB_ID: "00000000-0000-4000-8000-000000000001",
    FILES_BUCKET: prefix + "-files",
    PUSH_MODE: "validate",
    PUSH_QUEUE_NAME: prefix + "-queue",
    LIMIT_NAMESPACE: "1001",
  };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const check = process.argv[2] === "--check";
  const env = check ? fixture(process.argv[3] || "studio") : process.env;
  const config = prepare(env, check);
  const path = check ? "wrangler.check.json" : "wrangler.generated.json";
  writeFileSync(new URL(path, import.meta.url), JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  console.log("Generated " + path + " locally");
}
