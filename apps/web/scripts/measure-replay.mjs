// Measures Historic Moments → Load replay → player timings and renderer frame rate in a real browser.
// Usage: node apps/web/scripts/measure-replay.mjs [baseUrl] [kind]   (needs api + sim-worker + vite running)
// Uses the locally installed Google Chrome channel (PW_CHANNEL=msedge for Edge), so no browser download is required.
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:5380";
const kind = process.argv[3] ?? "goal";
const channel = process.env.PW_CHANNEL ?? "chrome";
const browser = await chromium.launch({ channel, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`${base}/explore/moments`);
await page.getByRole("radio", { name: kind === "goal" ? "Goal" : "Freeze frame" }).click();
// WARM=1 opens an already-built clip ("Open replay"), otherwise builds a new one ("Load replay").
const buttons = page.getByRole("button", { name: process.env.WARM ? "Open replay" : "Load replay" });
await buttons.first().waitFor();
const n = Number(process.env.PICK ?? 0);
const t0 = Date.now();
await buttons.nth(n).click();
await page.getByTestId("replay").waitFor({ timeout: 60_000 });
const openMs = Date.now() - t0;
const loadMs = await page.locator("[data-load-ms]").getAttribute("data-load-ms");
await page.waitForTimeout(3500);
const fps = await page.locator("[data-testid=replay] canvas").getAttribute("data-fps");
const raf = await page.evaluate(
  () =>
    new Promise((r) => {
      let k = 0;
      const t = performance.now();
      const f = () => (
        ++k,
        performance.now() - t < 2000
          ? requestAnimationFrame(f)
          : r(Math.round(k / ((performance.now() - t) / 1000)))
      );
      requestAnimationFrame(f);
    }),
);
const attribution = await page.getByTestId("attribution").textContent();
await page.screenshot({ path: process.env.SHOT ?? "replay.png" });
console.log(
  JSON.stringify({ openMs, loadMs: Number(loadMs), rendererFps: Number(fps), rafHz: raf, attribution }),
);
await browser.close();
