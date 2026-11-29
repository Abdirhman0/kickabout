import { expect, test } from "@playwright/test";

/**
 * Globe FPS measurement (PLAN §16 Phase 7: ≥ 50 fps with 200 markers, "manual check recorded").
 * Adds synthetic markers through the dev/test hook until ~200 are on the globe, slowly rotates the camera and counts
 * requestAnimationFrame callbacks for 5 s. Run headed for a GPU-backed number:
 *   E2E_BASE_URL=http://localhost:5180 E2E_CHANNEL=chrome E2E_FPS=1 pnpm exec playwright test e2e/globe-fps.spec.ts --headed
 * Skipped unless E2E_FPS=1 (software-GL headless runs are not representative).
 */
declare global {
  interface Window {
    __pwGlobe?: {
      points: number;
      dots: number;
      frames: number;
      addSynthetic: (n: number) => number;
      setView: (lat: number, lng: number, h: number) => void;
    };
  }
}

test.skip(!process.env.E2E_FPS, "set E2E_FPS=1 to measure");

test("globe renders ≥ 50 fps with ~200 markers", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    try {
      localStorage.setItem("pw.live.view", "globe");
    } catch {
      /* ignore */
    }
  });
  await page.goto("/live?view=globe");
  await page.waitForFunction(() => !!window.__pwGlobe && window.__pwGlobe.points > 0, null, {
    timeout: 60_000,
  });
  const points = await page.evaluate(() => {
    const g = window.__pwGlobe!;
    const n = g.addSynthetic(Math.max(0, 200 - g.points));
    g.setView(30, 0, 7_000_000);
    return n;
  });
  await page.waitForTimeout(3_000); // tiles + workers settle
  const fps = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        // the camera moves every animation frame, so the globe must re-render every frame; count rendered frames
        const f0 = window.__pwGlobe!.frames;
        const start = performance.now();
        let lng = -20;
        const tick = () => {
          lng += 0.1;
          window.__pwGlobe!.setView(30, lng, 7_000_000);
          if (performance.now() - start < 5_000) requestAnimationFrame(tick);
          else resolve(((window.__pwGlobe!.frames - f0) * 1000) / (performance.now() - start));
        };
        requestAnimationFrame(tick);
      }),
  );
  console.log(
    `globe fps: ${fps.toFixed(1)} with ${points} markers (${await page.evaluate(() => window.__pwGlobe!.dots)} fixture dots visible)`,
  );
  expect(points).toBeGreaterThanOrEqual(200);
  expect(fps).toBeGreaterThanOrEqual(50);
});
