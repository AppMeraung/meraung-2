// Always local. Do not pass through an externally supplied project, secret or network binding.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { delimiter, join } from "node:path";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CI: "1",
  WRANGLER_SEND_METRICS: "false",
  WRANGLER_HIDE_BANNER: "true",
};
const bin = env.PATH.split(delimiter)
  .map((dir) => join(dir, "wrangler"))
  .find((f) => existsSync(f));
if (!bin) throw Error("Wrangler CLI diperlukan");
const run = (...args) => execFileSync(process.execPath, args, { env, stdio: "inherit" });
const cfg = JSON.parse(readFileSync("../wrangler.local.jsonc", "utf8"));
if (
  !cfg.vars.FIREBASE_PROJECT_ID.startsWith("demo-") ||
  [...cfg.d1_databases, ...cfg.r2_buckets].some((x) => x.remote !== false)
)
  throw Error("Local configuration required");
run(
  "--test",
  ...readdirSync(".")
    .filter((p) => p.endsWith(".check.mjs"))
    .sort(),
);
const scopes = cfg.vars.FIREBASE_PROJECT_ID === "demo-meraung-studio" ? ["studio", "kinlo", "topup"] : [""];
for (const scope of scopes) {
  run("config.mjs", "--check", scope);
  const check = JSON.parse(readFileSync("wrangler.check.json", "utf8"));
  assert(check.vars.SITE_URL.endsWith(".invalid") && check.vars.FCM_VALIDATE_ONLY === "true");
  if (cfg.assets) {
    run("web/build.mjs", "--check");
    run("verify-web.mjs", bin);
    assert(existsSync(".pages/_worker.js") && !existsSync(".pages/payment.html"));
  }
  execFileSync(bin, ["deploy", "--dry-run", "--config", "wrangler.check.json", "--outdir", ".build"], {
    env,
    stdio: "inherit",
  });
  console.log("PASS local dry run", scope || check.name);
}
