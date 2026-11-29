import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, collectErrors, login, presetLocale } from "./helpers.ts";

/**
 * §17 "graph focus" + "moment replay" (DEMO_SCRIPT steps 4–5).
 * Graph: Explore → palette → Galatasaray → focus (URL, side panel, dimming) → the season slider changes the
 * neighbourhood, and the side panel's count always matches the renderer's adjacency for the selected season.
 * Moments: Explore → Historic Moments → Load replay → player canvas + attribution line.
 * Reads the read-only `window.__pwGraph` hook (dev / e2e / showcase builds).
 */
type GraphHook = {
  __pwGraph?: {
    state: { focus: number | null; cur: Float32Array; dist: Uint8Array | null; adj: { offsets: Uint32Array } | null; hasSeason: boolean };
  };
};

test.describe.configure({ timeout: 180_000 });

/** Renderer state: focus index, its degree under the active season filter, focus/min opacity, direct neighbours. */
const graphState = (page: Page) =>
  page.evaluate(() => {
    const s = (window as unknown as GraphHook).__pwGraph?.state;
    if (!s || s.focus === null || !s.adj || !s.dist) return null;
    let d1 = 0;
    let min = 1;
    for (let i = 0; i < s.dist.length; i++) {
      if (s.dist[i] === 1) d1++;
      if (s.cur[i]! < min) min = s.cur[i]!;
    }
    return { focus: s.focus, degree: s.adj.offsets[s.focus + 1]! - s.adj.offsets[s.focus]!, d1, focusOpacity: s.cur[s.focus]!, minOpacity: min, hasSeason: s.hasSeason };
  });

const panelCount = async (page: Page) => {
  const txt = await page.getByTestId("side-panel").getByText(/direct connections/).innerText();
  return Number(/(\d[\d,]*)/.exec(txt)![1]!.replace(/,/g, ""));
};

test("graph: palette focus on Galatasaray → side panel; season slider changes the neighbourhood", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await login(page.request, ACCOUNTS.admin); // demo window D (an anonymous visitor would log the expected 401 from /api/me)
  await page.goto("/explore");
  await expect(page.getByTestId("graph-canvas")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("season-slider")).toBeVisible({ timeout: 90_000 });

  // palette → focus (in Explore the palette focuses the graph instead of navigating)
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("galatasaray");
  await expect(page.getByTestId("palette-item").first()).toContainText("Galatasaray", { timeout: 10_000 });
  await page.getByTestId("palette-input").press("Enter");
  await expect(page).toHaveURL(/\/explore\?.*focus=/);
  expect(page.url()).not.toContain("/team/");
  const panel = page.getByTestId("side-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Galatasaray", { timeout: 15_000 });
  await expect(panel.getByRole("link", { name: "Open page" })).toBeVisible();

  // focus/dimming applied by the renderer (§10.4: focus 1.0, unrelated 0.08)
  await expect.poll(async () => (await graphState(page))?.focusOpacity, { timeout: 15_000 }).toBe(1);
  const all = (await graphState(page))!;
  expect(all.minOpacity).toBeCloseTo(0.08, 2);
  expect(all.hasSeason).toBe(false);
  await expect.poll(() => panelCount(page)).toBe(all.degree);

  // season slider: enable, then step back to 2018 and to 2012
  await page.getByTestId("season-all").uncheck();
  const slider = page.getByTestId("season-slider");
  await expect(slider).toBeEnabled();
  const max = Number(await slider.getAttribute("max"));
  const counts = new Map<number, { degree: number; d1: number }>();
  for (const season of [2018, 2012]) {
    const cur = Number(await slider.inputValue());
    await slider.focus();
    for (let i = 0; i < cur - season; i++) await slider.press("ArrowLeft");
    await expect(page).toHaveURL(new RegExp(`season=${season}`));
    await expect(slider).toHaveValue(String(season));
    // the renderer rebuilt the season adjacency, and the side panel agrees with it (not one season behind)
    await expect.poll(async () => (await graphState(page))?.hasSeason, { timeout: 10_000 }).toBe(true);
    await expect
      .poll(async () => {
        const s = await graphState(page);
        return s ? (await panelCount(page)) === s.degree : false;
      }, { timeout: 10_000 })
      .toBe(true);
    const s = (await graphState(page))!;
    counts.set(season, { degree: s.degree, d1: s.d1 });
  }
  expect(max).toBeGreaterThan(2018);
  const a = counts.get(2018)!;
  const b = counts.get(2012)!;
  // a different squad ⇒ a different neighbourhood
  expect(a.degree).toBeGreaterThan(0);
  expect(b.degree).toBeGreaterThan(0);
  expect(a.d1 !== b.d1 || a.degree !== b.degree).toBeTruthy();
  expect(a.degree).not.toBe(all.degree);

  // back to all seasons
  await page.getByTestId("season-all").check();
  await expect(page).not.toHaveURL(/season=/);
  await expect.poll(() => panelCount(page)).toBe(all.degree);

  // ?focus= deep link restores the same focus after a reload
  await page.reload();
  await expect(page.getByTestId("side-panel")).toContainText("Galatasaray", { timeout: 90_000 });

  expect(errors).toEqual([]);
});

test("moments: Explore → Historic Moments → Load replay → player canvas with attribution", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await login(page.request, ACCOUNTS.admin); // demo window D (an anonymous visitor would log the expected 401 from /api/me)
  await page.goto("/explore");
  await page.getByTestId("explore-moments-link").click({ timeout: 90_000 });
  await expect(page).toHaveURL(/\/explore\/moments/);
  await expect(page.getByRole("heading", { name: "Historic Moments" })).toBeVisible();

  // a Metrica goal (full 2D tracking, not a freeze frame)
  await page.getByRole("radio", { name: "Metrica Sports", exact: true }).click();
  await page.getByRole("radio", { name: "Goal", exact: true }).click();
  const card = page.getByTestId("moment-card").first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByTestId("load-replay").click();

  const dialog = page.getByRole("dialog");
  const player = dialog.getByTestId("replay");
  await expect(player).toBeVisible({ timeout: 120_000 });
  await expect(player.locator("canvas").first()).toBeVisible();
  const attribution = player.getByTestId("attribution");
  await expect(attribution).toBeVisible();
  await expect(attribution).toContainText(/Metrica/i);
  // the canvas actually drew something (not a blank surface)
  const painted = await player.locator("canvas").first().evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext("2d");
    if (!ctx || !c.width || !c.height) return false;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4 * 97) if (d[i]! > 0) return true;
    return false;
  });
  expect(painted).toBeTruthy();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // second open of the same clip is served from cache
  await card.getByTestId("load-replay").click();
  await expect(page.getByRole("dialog").getByTestId("replay")).toBeVisible({ timeout: 10_000 });

  expect(errors).toEqual([]);
});
