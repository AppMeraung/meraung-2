import { build } from "esbuild";
import {
  readFileSync,
  writeFileSync,
  cpSync,
  mkdirSync,
  existsSync,
  renameSync,
  mkdtempSync,
  rmSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const cfg = JSON.parse(
  readFileSync(process.argv[2] === "--check" ? "wrangler.check.json" : "wrangler.generated.json", "utf8"),
);
const check = cfg.vars.SITE_URL.endsWith(".invalid");
const owner = "MERAUNG_RUNTIME" in cfg.vars;
const enabled = cfg.vars.FCM_ENABLED === "true";
const options = check
  ? {
      projectId: cfg.vars.FIREBASE_PROJECT_ID,
      apiKey: "public-example-only",
      appId: "1:123456789:web:000000000",
      messagingSenderId: "123456789",
    }
  : {
      projectId: cfg.vars.FIREBASE_PROJECT_ID,
      apiKey: process.env.PUBLIC_FIREBASE_API_KEY,
      appId: process.env.PUBLIC_FIREBASE_APP_ID,
      messagingSenderId: process.env.PUBLIC_FIREBASE_SENDER_ID,
    };
const vapid = check ? "B" + "x".repeat(86) : process.env.PUBLIC_VAPID_KEY;
if (
  enabled &&
  (!/^[A-Za-z0-9_-]{87}$/.test(vapid || "") ||
    !options.apiKey ||
    !options.appId ||
    !/^\d+$/.test(options.messagingSenderId || "") ||
    !options.appId.startsWith("1:" + options.messagingSenderId + ":web:"))
)
  throw Error("Semak konfigurasi awam web Firebase");
execFileSync("npm", ["run", "build"], { cwd: "../..", stdio: "inherit" });
const site = mkdtempSync("./.site-");
try {
  cpSync("../.local-site", site, { recursive: true, filter: (p) => !p.endsWith("/payment.html") });
  if (enabled) {
    for (const [src, out] of [
      ["app", "notifications.js"],
      ["sw", "firebase-messaging-sw.js"],
    ]) {
      await build({
        entryPoints: ["web/" + src + ".mjs"],
        outfile: join(site, out),
        bundle: true,
        format: "iife",
        platform: "browser",
        minify: true,
        define: {
          __FIREBASE_CONFIG__: JSON.stringify(options),
          __OWNER__: JSON.stringify(owner),
          __VAPID__: JSON.stringify(vapid),
        },
      });
    }
    const path = join(site, owner ? "command-center/index.html" : "account.html");
    const html = readFileSync(path, "utf8");
    const marker = /<div id="data-banner"/;
    if (!marker.test(html)) throw Error("Missing account controls");
    writeFileSync(
      path,
      html
        .replace(
          marker,
          '<button type="button" class="quiet" hidden id="browser-notifications"></button> <span id="browser-notice" role="status"></span> $&',
        )
        .replace("</body>", '<script defer src="/notifications.js"></script></body>'),
    );
  }
  if (existsSync(".site")) rmSync(".site", { recursive: true, force: true });
  renameSync(site, ".site");
} finally {
  rmSync(site, { recursive: true, force: true });
}

// Pages has its own asset bundle. Keep the Worker-only bundle free of Pages source.
const pagesName = check ? cfg.name + "-pages" : process.env.PAGES_PROJECT;
if (pagesName) {
  if (!/^[a-z][a-z0-9-]{1,55}[a-z0-9]$/.test(pagesName)) throw Error("Semak PAGES_PROJECT");
  if (existsSync(".pages")) rmSync(".pages", { recursive: true, force: true });
  cpSync(".site", ".pages", { recursive: true });
  cpSync("web/pages.mjs", ".pages/_worker.js");
  const config = {
    name: pagesName,
    pages_build_output_dir: ".pages",
    compatibility_date: cfg.compatibility_date,
    vars: { SITE_URL: cfg.vars.SITE_URL },
    services: [{ binding: "API", service: cfg.name }],
  };
  writeFileSync(
    check ? "wrangler.pages-check.json" : "wrangler.pages.json",
    JSON.stringify(config, null, 2) + "\n",
  );
}
