import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { recoverLocalCleanup } from "./firebase.mjs";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
if (process.argv[3] !== "--worker-stopped")
  throw new Error("Stop Wrangler dev, leave the same Auth Emulator running and pass --worker-stopped.");
const { getPlatformProxy } = createRequire(realpathSync(process.argv[2]))("wrangler");
const proxy = await getPlatformProxy({
  configPath: "wrangler.local.jsonc",
  remoteBindings: false,
  persist: true,
});
try {
  console.log(await recoverLocalCleanup(proxy.env));
} finally {
  await proxy.dispose();
}
