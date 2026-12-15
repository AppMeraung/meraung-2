import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { uiOrigin } from "./firebase.mjs";
import { withDb, seedOwner } from "./fixtures.mjs";
import { remove } from "./client.mjs";
import { saasProjects } from "../data/saas-projects.mjs";
const { webkit, chromium } = createRequire(import.meta.url)(process.env.MERAUNG_PLAYWRIGHT || "playwright");
await mkdir(".qa.local", { recursive: true });
for (const [name, engine, options, viewport] of [
  ["webkit", webkit, {}, { width: 375, height: 812 }],
  ["chrome", chromium, { channel: "chrome" }, { width: 1280, height: 800 }],
]) {
  const owner = await withDb(process.argv[2], true, (db) => seedOwner(db));
  let browser;
  try {
    browser = await engine.launch(options);
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push("console error");
    });
    await page.route("**/*", (route) => {
      if (new URL(route.request().url()).origin === uiOrigin) return route.continue();
      errors.push("external");
      return route.abort();
    });
    await page.goto(uiOrigin + "/command-center/");
    await page.fill("#login-form [name=email]", owner.email);
    await page.fill("#login-form [name=password]", owner.password);
    await page.click("#login-form button");
    const rows = page.locator("#project-rows tr");
    await rows.first().waitFor();
    assert.equal(await rows.count(), saasProjects.length);
    assert.match(await page.innerText("#data-banner"), /^SAMPLE PREVIEW/);
    assert.equal(await page.locator("#project-rows a").count(), 0);
    // Playwright screenshot capture injects a style on WebKit, blocked by our strict CSP.
    if (name === "chrome") await page.screenshot({ path: ".qa.local/chrome-sample.png", caret: "initial" });
    const net = await page.innerText("#net-revenue");
    assert.deepEqual(errors, []);
    for (const range of ["7d", "90d", "ytd"]) {
      const response = page.waitForResponse((r) => r.url().includes("/api/command-center?range=" + range));
      await page.locator('[data-range="' + range + '"]').click();
      assert.equal((await (await response).json()).range, range);
      await page.locator('.ranges[aria-busy="true"]').waitFor({ state: "hidden" });
      assert.notEqual(await page.innerText("#net-revenue"), net);
    }
    await page.reload();
    await rows.first().waitFor();
    assert.ok((await page.textContent("#owner-email")) === owner.email);
    assert.equal(await page.evaluate(() => document.cookie.includes("meraung_local")), false);
    await page.click("#logout");
    await page.locator("#login").waitFor();
    await page.reload();
    await page.locator("#login").waitFor();
    assert.equal(await rows.count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      name,
      "PASS Command Center login, sample banner, four ranges, nine projects, session reload and logout; zero external requests or page errors",
    );
  } finally {
    await browser?.close();
    await remove(owner);
  }
}
