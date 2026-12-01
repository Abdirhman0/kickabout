import { expect, test, type Page } from "@playwright/test";
import { collectErrors, presetLocale, strings } from "./helpers.ts";

/**
 * v2 Phase D — Discover: search-first home, player and club profiles, "How are they connected?", Historic Moments,
 * palette → profile, old Explore links. Runs against any stack with the full Wikidata graph (e.g. the Vite dev server
 * on :5182 proxying an api on :3620): `E2E_BASE_URL=http://localhost:5182 pnpm test:e2e v2-discover`.
 */
test.describe.configure({ timeout: 120_000 });

/** Anonymous visitors log the expected 401 from /api/me; everything else counts. */
const realErrors = (errors: string[]) => errors.filter((e) => !/401 \(Unauthorized\)/.test(e));

async function searchAndOpen(page: Page, testId: string, text: string, expectName: RegExp, type?: "player" | "team") {
  if (testId === "discover-search") return findAndOpen(page, text, expectName, type);
  const input = page.getByTestId(`${testId}-input`);
  await input.fill(text);
  const sel = type ? `[data-testid="entity-option"][data-type="${type}"]` : '[data-testid="entity-option"]';
  const opt = page.getByTestId(testId).locator(sel).filter({ hasText: expectName }).first();
  await expect(opt).toBeVisible({ timeout: 15_000 });
  await opt.click();
}

/** Discover feed → search pill → full-screen search (People / Clubs tab) → open a result. */
async function findAndOpen(page: Page, text: string, expectName: RegExp, type?: "player" | "team") {
  if (!/\/discover\/search/.test(page.url())) {
    await page.getByTestId("discover-search-pill").click();
    await expect(page).toHaveURL(/\/discover\/search/);
  }
  if (type === "team") await page.getByTestId("search-tab-clubs").click();
  await page.getByTestId("discover-search-input").fill(text);
  const opt = page.getByTestId("search-result").filter({ hasText: expectName }).first();
  await expect(opt).toBeVisible({ timeout: 15_000 });
  await opt.click();
}

test("home → search Salah → profile with career timeline → connect with Arda Güler", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/discover");
  await expect(page.getByRole("heading", { level: 1, name: "Discover" })).toBeVisible();
  // the feed: league highlights strip, Team of the Round, top players this month
  await expect(page.getByTestId("league-highlight").first()).toBeVisible();
  await expect(page.getByTestId("totr-player")).toHaveCount(7);
  await expect(page.getByTestId("top-player").first()).toBeVisible();

  await searchAndOpen(page, "discover-search", "mohamed salah", /Mohamed Salah/);
  await expect(page).toHaveURL(/\/discover\/player\/[0-9a-f-]{36}$/);
  const profile = page.getByTestId("player-profile");
  await expect(profile.getByRole("heading", { level: 1 })).toHaveText("Mohamed Salah");
  await expect(page.getByTestId("career-stint").first()).toBeVisible();
  expect(await page.getByTestId("career-stint").count()).toBeGreaterThanOrEqual(4);
  await expect(page.getByTestId("career")).toContainText("Chelsea");

  // recent search is remembered on the home page
  await page.getByTestId("connect-with").click();
  await expect(page).toHaveURL(/\/discover\/connect\?from=/);
  await expect(page.getByTestId("connect-slot-from")).toContainText("Mohamed Salah");
  await searchAndOpen(page, "connect-to", "güler", /Arda Güler/);
  await expect(page).toHaveURL(/to=6dff8e76/);
  const chain = page.getByTestId("chain").first();
  await expect(chain).toBeVisible({ timeout: 30_000 });
  const nodes = chain.getByTestId("chain-node");
  expect(await nodes.count()).toBeGreaterThanOrEqual(3);
  await expect(nodes.first()).toContainText("Mohamed Salah");
  await expect(nodes.last()).toContainText("Arda Güler");
  await expect(page.getByTestId("connect-hops")).toHaveText(/^[1-6]$/);

  // recent search is shown in the full-screen search before typing; Back closes it
  await page.goto("/discover");
  await page.getByTestId("discover-search-pill").click();
  await expect(page.getByTestId("search-recent")).toContainText("Mohamed Salah");
  await page.getByTestId("discover-search-back").click();
  await expect(page).toHaveURL(/\/discover$/);
  expect(realErrors(errors)).toEqual([]);
});

test("Messi ↔ Ronaldo: famous pair, alternatives as tabs, swap, Arabic chain mirrors", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/discover/connect");
  const pair = page.getByTestId("connect-pair").filter({ hasText: "Lionel Messi" }).filter({ hasText: "Cristiano Ronaldo" });
  await expect(pair).toBeVisible({ timeout: 30_000 });
  await pair.click();
  const chain = page.getByTestId("chain").first();
  await expect(chain).toBeVisible({ timeout: 30_000 });
  await expect(chain.getByTestId("chain-node").first()).toContainText("Lionel Messi");
  await expect(chain.getByTestId("chain-node").last()).toContainText("Cristiano Ronaldo");
  // alternatives
  await expect(page.getByTestId("connect-tab-1")).toBeVisible();
  await page.getByTestId("connect-tab-1").click();
  await expect(page.getByRole("tabpanel").getByTestId("chain")).toBeVisible();
  // swap
  await page.getByTestId("connect-swap").click();
  await expect(page.getByTestId("connect-slot-from")).toContainText("Cristiano Ronaldo");
  await expect(page.getByTestId("chain").first().getByTestId("chain-node").first()).toContainText("Cristiano Ronaldo", { timeout: 30_000 });

  // Arabic: the first node sits on the right (chain reads right-to-left)
  const ar = strings("ar", "discover") as { connect: { title: string } };
  await presetLocale(page, "ar");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ar.connect.title);
  const nodes = page.getByTestId("chain").first().getByTestId("chain-node");
  await expect(nodes.first()).toBeVisible({ timeout: 30_000 });
  const first = (await nodes.first().boundingBox())!;
  const last = (await nodes.last().boundingBox())!;
  expect(first.x).toBeGreaterThan(last.x);
  expect(realErrors(errors)).toEqual([]);
});

test("phone layout: the chain is vertical", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  await presetLocale(ctx, "en");
  const page = await ctx.newPage();
  const errors = collectErrors(page);
  const feat = await (await page.request.get("/api/discover/featured")).json();
  const p = (feat as { pairs: { from: { id: string }; to: { id: string } }[] }).pairs[0]!;
  await page.goto(`/discover/connect?from=${p.from.id}&to=${p.to.id}`);
  const nodes = page.getByTestId("chain").first().getByTestId("chain-node");
  await expect(nodes.first()).toBeVisible({ timeout: 30_000 });
  const a = (await nodes.first().boundingBox())!;
  const b = (await nodes.last().boundingBox())!;
  expect(b.y).toBeGreaterThan(a.y + 100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(realErrors(errors)).toEqual([]);
  await ctx.close();
});

test("no connection state and an unknown id", async ({ page }) => {
  await presetLocale(page, "en");
  // a player from the Kuwait list with a famous player and only 1 step allowed → nothing found
  const feat = (await (await page.request.get("/api/discover/featured")).json()) as { pairs: { from: { id: string; name: string }; to: { id: string } }[] };
  const p = feat.pairs.find((x) => /Mutawa/.test(x.from.name)) ?? feat.pairs[0]!;
  await page.goto(`/discover/connect?from=${p.from.id}&to=${p.to.id}&hops=1`);
  await expect(page.getByTestId("connect-none")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("connect-more")).toBeVisible();
  await page.goto("/discover/player/00000000-0000-4000-8000-000000000000");
  await expect(page.getByText("We couldn't find that page")).toBeVisible({ timeout: 15_000 });
});

test("club profile: squad by position, season selector, coaches", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/discover");
  await searchAndOpen(page, "discover-search", "galatasaray", /Galatasaray/, "team");
  await expect(page).toHaveURL(/\/discover\/team\//);
  await expect(page.getByTestId("club-profile").getByRole("heading", { level: 1 })).toContainText("Galatasaray");
  await expect(page.getByTestId("squad")).toBeVisible();
  await expect(page.getByTestId("squad-GK")).toBeVisible();
  const before = await page.getByTestId("season-select").inputValue();
  await page.getByTestId("season-older").click();
  await expect(page).toHaveURL(/season=\d{4}/);
  await expect(page.getByTestId("season-select")).not.toHaveValue(before);
  await expect(page.getByTestId("coaches")).toBeVisible();
  expect(realErrors(errors)).toEqual([]);
});

test("palette: a player opens the new profile; old Explore links land on Discover", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/discover");
  await page.keyboard.press("Control+k");
  await page.getByTestId("palette-input").fill("p: icardi");
  await expect(page.getByTestId("palette-item").first()).toContainText("Icardi", { timeout: 15_000 });
  await page.getByTestId("palette-input").press("Enter");
  await expect(page).toHaveURL(/\/discover\/player\//);
  await expect(page.getByTestId("player-profile")).toContainText("Icardi");

  await page.goto("/explore?focus=00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/\/discover$/);
  await page.goto("/discover/graph");
  await expect(page).toHaveURL(/\/discover$/);
  await page.goto("/explore/moments");
  await expect(page).toHaveURL(/\/discover\/moments$/);
  expect(realErrors(errors)).toEqual([]);
});

test("moments: filter, open a ready replay, the canvas paints", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/discover");
  await page.getByTestId("tool-moments").click();
  await expect(page).toHaveURL(/\/discover\/moments/);
  await expect(page.getByRole("heading", { level: 1, name: "Historic Moments" })).toBeVisible();
  await page.getByRole("button", { name: "Goal", exact: true }).click();
  await expect(page.getByRole("button", { name: "Goal", exact: true })).toHaveAttribute("aria-pressed", "true");
  const ready = page.getByTestId("load-replay").filter({ hasText: "Open replay" }).first();
  await expect(ready).toBeVisible({ timeout: 15_000 });
  await ready.click();
  const player = page.getByRole("dialog").getByTestId("replay");
  await expect(player).toBeVisible({ timeout: 60_000 });
  await expect(player.getByTestId("attribution")).toBeVisible();
  const painted = await player.locator("canvas").first().evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext("2d");
    if (!ctx || !c.width) return false;
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4 * 97) if (d[i]! > 0) return true;
    return false;
  });
  expect(painted).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(realErrors(errors)).toEqual([]);
});
