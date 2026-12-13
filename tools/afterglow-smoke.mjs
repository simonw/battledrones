// Usage: node tools/afterglow-smoke.mjs [--shots] [Vite dev URL]
// Boots Vite if no URL is supplied. The dev-only __afterglow hook skips the
// wait between real inputs. Nothing here writes to the sim or its controls.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";

const url = process.argv.slice(2).find(arg => !arg.startsWith("--"));
const shots = process.argv.includes("--shots");
const shotDir = process.env.SMOKE_SHOT_DIR ?? "/tmp";
const exe = ["/opt/pw-browsers/chromium-1194/chrome-linux/chrome"].find(p => existsSync(p));
const server = url ? null : await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)),
  server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  logLevel: "error"
});

const ff = (page, n) => page.evaluate(ticks => window.__afterglow.step(ticks), n);
const state = page => page.evaluate(() => {
  const r = window.__afterglow.run;
  return {
    tick: r.tick, seed: r.seed, x: r.pilot.x, nova: r.pilot.nova, dashes: r.dashCount,
    level: r.pilot.level, score: r.score, result: r.result,
    options: r.choices.map(c => c.id), picks: r.upgrades.map(c => c.id)
  };
});
async function shot(page, label) {
  if (shots) await page.screenshot({ path: join(shotDir, `afterglow-${label}.png`), animations: "disabled" });
}

async function keyboard(page) {
  // One lap round the starting pack usually picks up enough shards. Key
  // events, frame timing and the seed can vary, so allow a few more laps.
  const before = await state(page);
  let run = before;
  for (let i = 0; i < 16 && !run.options.length; i++) {
    const key = ["d", "s", "a", "w"][i % 4];
    await page.keyboard.down(key);
    await ff(page, 45);
    await page.keyboard.up(key);
    run = await state(page);
    if (!i) assert.ok(run.x > before.x + 1, "D did not move the pilot east");
  }
  assert.equal(new Set(run.options).size, 3, "expected three different upgrades");
  await page.locator(".ag-option").first().waitFor();
  assert.equal(await page.locator(".ag-option").count(), 3);
  await shot(page, "upgrades");
  await ff(page, 30);
  assert.equal((await state(page)).tick, run.tick, "clock ran during the upgrade draft");
  await page.locator(".ag-option").first().click();
  await ff(page, 2);
  const picked = await state(page);
  assert.deepEqual(picked.picks, [run.options[0]], "wrong upgrade applied");
  assert.ok(picked.tick > run.tick, "upgrade did not return to battle");

  await page.keyboard.press("p");
  await page.locator(".ag-resume").waitFor();
  const paused = await state(page);
  await ff(page, 30);
  assert.deepEqual(await state(page), paused, "pause did not freeze the run");
  await page.locator(".ag-resume").click();
  await page.waitForFunction(tick => window.__afterglow.run.tick > tick, paused.tick);
  await page.locator(".ag-pause").click();
  await page.locator(".ag-restart").click();
  await page.waitForFunction(() => window.__afterglow.run.tick > 0 && !window.__afterglow.run.upgrades.length);
  const fresh = await state(page);
  assert.equal(fresh.level, 1, "restart kept the old level");
  assert.ok(fresh.tick < paused.tick, "restart kept the old clock");
  await shot(page, "desktop");

  // No steering on this run. Check the result and its persisted high score.
  let final = fresh;
  for (let i = 0; i < 45 && !final.result; i++) {
    if (final.options.length) await page.keyboard.press("1");
    await ff(page, 180);
    final = await state(page);
  }
  assert.ok(final.result && final.score > 0, "idle run did not reach a result");
  assert.equal(await page.locator(".ag-total").textContent(), final.score.toLocaleString("en-US"));
  assert.equal(await page.evaluate(() => Number(localStorage.getItem("battledrones.afterglow.best"))), final.score);
  await shot(page, "result");

  // Follow a challenge through a fresh page, including its one-shot hash.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async text => { window.testLink = text; } }
  }));
  await page.locator(".ag-copy").click();
  await page.waitForFunction(() => document.querySelector(".ag-copy")?.textContent === "Link copied");
  const link = await page.evaluate(() => window.testLink);
  assert.equal(new URL(link).hash, "#afterglow=" + final.seed + "." + final.score);
  const other = await page.context().newPage();
  await other.goto(link);
  await other.locator(".ag-start").waitFor();
  assert.equal(new URL(other.url()).hash, "");
  assert.ok((await other.locator(".ag-target").textContent()).includes(final.score.toLocaleString("en-US")));
  await other.locator(".ag-start").click();
  assert.equal((await state(other)).seed, final.seed);
  await other.close();
}

async function touch(page) {
  // Playwright's touchscreen.tap cannot hold a finger down. Ask Chromium
  // for a real touch sequence so hit testing and pointer capture both run.
  const session = await page.context().newCDPSession(page);
  const box = await page.locator("#game canvas").first().boundingBox();
  assert.ok(box, "arena canvas is missing");
  const finger = (type, x) => session.send("Input.dispatchTouchEvent", {
    type, touchPoints: type === "touchEnd" ? [] : [{ x: box.x + x, y: box.y + box.height * 0.55, id: 1 }]
  });
  const start = await state(page);
  await finger("touchStart", 65);
  await finger("touchMove", 145);
  // CDP can acknowledge touchMove before Chromium delivers pointermove.
  await page.waitForFunction(() => document.querySelector(".ag-stick i").style.transform);
  await ff(page, 12);
  await finger("touchEnd");
  await page.locator(".ag-stick").waitFor({ state: "hidden" });
  const end = await state(page);
  assert.ok(end.x > start.x + 0.5, "drag did not move the pilot east");
  await ff(page, 8);
  assert.equal((await state(page)).x, end.x, "joystick stuck after release");
  await page.locator(".ag-nova").tap();
  await ff(page, 2);
  assert.ok((await state(page)).nova < 1, "nova tap did not spend charge");

  await page.locator(".ag-dash").tap();
  await ff(page, 12);
  assert.equal((await state(page)).dashes, 1, "dash tap did not trigger a single dash");

  await shot(page, "phone");
  if ((await state(page)).options.length) await page.locator(".ag-option").first().tap();
  await page.locator(".ag-pause").tap();
  await page.locator(".ag-menu").tap();
  await page.locator("#afterglow").waitFor();
}

async function play(browser, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: mobile, isMobile: mobile
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", err => errors.push(String(err)));
  try {
    await page.goto(url ?? server.resolvedUrls.local[0]);
    const press = selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
    await press("#afterglow");
    await page.locator(".ag-start").waitFor();
    await shot(page, mobile ? "phone-briefing" : "desktop-briefing");
    await press(".ag-start");
    await page.waitForFunction(() => window.__afterglow?.run.tick > 0);
    if (mobile) await touch(page);
    else await keyboard(page);
    assert.deepEqual(errors, [], "browser errors");
  } catch (err) {
    if (errors.length) console.error(errors);
    throw err;
  } finally {
    await context.close();
  }
}

let browser;
try {
  await server?.listen();
  browser = await chromium.launch({
    executablePath: exe,
    args: ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"]
  });
  await play(browser, false);
  await play(browser, true);
  console.log("AFTERGLOW SMOKE OK (keyboard + touch)");
} finally {
  await browser?.close();
  await server?.close();
}
