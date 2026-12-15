import { cpSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const dest = ".local-site/";
rmSync(dest, { force: true, recursive: true });
mkdirSync(dest);
for (const asset of [
  "styles.css",
  "site.js",
  "favicon.ico",
  "brand",
  "shots",
  "command-center/app.js",
  "command-center/dashboard.css",
]) {
  cpSync("../" + asset, dest + asset, { recursive: true });
}
for (const section of ["", "products/", "services/", "work/", "pricing/", "command-center/"]) {
  mkdirSync(dest + section, { recursive: true });
  const file = section + "index.html";
  const html = readFileSync("../" + file, "utf8").replace(/<link[^>]+https:\/\/fonts[^>]+>/g, "");
  writeFileSync(dest + file, html);
}
