import { mkdirSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ACCOUNTS, collectErrors, login, presetLocale } from "./helpers.ts";

/**
 * v2 Phase C/F — Matches screens: list first (by competition), timeline, my matches, globe secondary; primary/secondary
 * preference persists; match page tabs; mobile sheet; Arabic RTL; replay goal toast.
 * Env: E2E_BASE_URL (web), E2E_SHOTS=<dir> to save review screenshots (en/ar × light/dark × 1440/390 × views).
 */
test.describe.configure({ timeout: 180_000 });
const SHOTS = process.env.E2E_SHOTS;

async function shot(page: Page, name: string) {
  const body = await page.screenshot({ fullPage: false });
  await test.info().attach(name, { body, contentType: "image/png" });
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
}

const ignorable = (e: string) => /Failed to load resource|ERR_|espncdn|401|net::/.test(e);

type Live = { id: string; status: string; replayRunId: string | null; source: string };
async function ensureReplay(req: APIRequestContext): Promise<Live[]> {
  const running = async () => ((await (await req.get("/api/fixtures/live?replay=1")).json()) as Live[]).filter((f) => f.source === "replay" && ["1H", "2H", "HT"].includes(f.status));
  if ((await running()).length >= 3) return running();
  const r = await req.post("/api/dev/replay/historical", { data: { date: "2016-02-06", speed: 60 } });
  expect(r.ok(), await r.text()).toBeTruthy();
  let live: Live[] = [];
  await expect.poll(async () => (live = await running()).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(3);
  return live;
}

test("by competition: real matches grouped with crests; filters; date strip", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/matches");
  await expect(page.getByTestId("matches-page")).toHaveAttribute("data-view", "competition");
  const groups = page.getByTestId("competition-group");
  await expect(groups.first()).toBeVisible({ timeout: 30_000 });
  const cards = page.getByTestId("match-card");
  const n = await cards.count();
  expect(n).toBeGreaterThan(0);
  console.log(`today: ${n} matches in ${await groups.count()} competitions`);
  // every row has two crests (real logo or generated SVG)
  const crests = await cards.first().locator("img, svg[role=img]").count();
  expect(crests).toBeGreaterThanOrEqual(2);
  // collapse / expand a competition
  await groups.first().getByTestId("competition-toggle").click();
  await expect(groups.first().getByTestId("competition-toggle")).toHaveAttribute("aria-expanded", "false");
  await groups.first().getByTestId("competition-toggle").click();
  // live only
  await page.getByText("Live only").click();
  await expect.poll(async () => (await cards.evaluateAll((els) => els.filter((e) => e.getAttribute("data-state") !== "live").length))).toBe(0);
  await page.getByText("Live only").click();
  // tomorrow
  await page.getByTestId("date-tomorrow").click();
  await expect(page).toHaveURL(/date=\d{4}-\d{2}-\d{2}/);
  await expect(page.getByTestId("competition-group").first().or(page.getByText("No matches on this day yet."))).toBeVisible({ timeout: 30_000 });
  expect(errors.filter((e) => !ignorable(e))).toEqual([]);
});

test("primary / secondary views persist; secondary is one tap away; globe secondary works", async ({ page }) => {
  await presetLocale(page, "en");
  await page.goto("/matches");
  await expect(page.getByTestId("view-competition")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("view-globe")).toBeVisible();
  await page.getByTestId("view-settings").click();
  await page.getByTestId("vp-primary-timeline").click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("matches-page")).toHaveAttribute("data-view", "timeline", { timeout: 30_000 });
  await expect(page.getByTestId("timeline-slot").first()).toBeVisible({ timeout: 30_000 });
  // secondary (globe) one tap away
  await page.getByTestId("view-globe").click();
  await expect(page.getByTestId("globe")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("jump-kuwaitCity")).toBeVisible();
  await page.getByTestId("jump-kuwaitCity").click();
  await expect(page.getByTestId("globe-country")).toContainText("Kuwait");
  // choosing the secondary view as primary swaps them
  await page.getByTestId("view-settings").click();
  await page.getByTestId("vp-primary-globe").click();
  await page.keyboard.press("Escape");
  const stored = await page.evaluate(() => [localStorage.getItem("pw.matches.primary"), localStorage.getItem("pw.matches.secondary")]);
  expect(stored).toEqual(["globe", "timeline"]);
  // You → Settings shows the same pickers
  await page.goto("/you");
  await expect(page.getByTestId("settings-views-primary-globe")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("settings-views-primary-competition").click();
  await page.goto("/matches");
  await expect(page.getByTestId("matches-page")).toHaveAttribute("data-view", "competition");
});

test("match page (desktop) tabs; mobile opens a bottom sheet", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await page.goto("/matches");
  const card = page.locator('[data-testid="match-card"][data-state="finished"], [data-testid="match-card"][data-state="live"]').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.click();
  await expect(page).toHaveURL(/\/matches\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("score-block")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("tab-overview").click();
  await expect(page.getByTestId("timeline").or(page.getByText("No events yet"))).toBeVisible();
  await page.getByTestId("tab-lineups").click();
  await expect(page.getByTestId("lineups").or(page.getByText("Lineups not announced yet"))).toBeVisible();
  await page.getByTestId("tab-stats").click();
  await expect(page.getByTestId("stats").or(page.getByText("No statistics yet"))).toBeVisible();
  await page.getByTestId("tab-pulse").click();
  await expect(page.getByTestId("pulse").or(page.getByText("Pulse starts with the first match event"))).toBeVisible();
  if (await page.getByTestId("tab-h2h").count()) {
    await page.getByTestId("tab-h2h").click();
    await expect(page.getByTestId("h2h")).toBeVisible();
  }
  await shot(page, "match-page-en-1440");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/matches");
  await page.getByTestId("match-card").first().click();
  const sheet = page.getByTestId("match-drawer");
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/fixture=/);
  await shot(page, "match-sheet-en-390");
  expect(errors.filter((e) => !ignorable(e))).toEqual([]);
});

test("my matches: guests get a login prompt; members see followed teams and push opt-in", async ({ page }) => {
  await presetLocale(page, "en");
  await page.goto("/matches?view=mine");
  await expect(page.getByTestId("following-login")).toBeVisible({ timeout: 30_000 });
  await page.goto("/following");
  await expect(page).toHaveURL(/view=mine/);
  await login(page.request, ACCOUNTS.admin);
  await page.goto("/matches?view=mine");
  await expect(page.getByTestId("following-panel")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("enable-push")).toBeVisible();
});

test("Arabic: RTL layout, Latin score digits, Arabic labels", async ({ page }) => {
  await presetLocale(page, "ar");
  await page.goto("/matches");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: "المباريات" })).toBeVisible({ timeout: 30_000 });
  const card = page.getByTestId("match-card").first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const clock = await card.locator(".mx-st span[dir=ltr]").first().innerText();
  expect(clock).not.toMatch(/[٠-٩]/);
  // inline start is on the right: the status column sits right of the home team
  const st = (await card.locator(".mx-st").boundingBox())!;
  const home = (await card.locator(".mx-home").boundingBox())!;
  expect(st.x).toBeGreaterThan(home.x);
});

test("replay goal → toast + score tick in the list", async ({ page }) => {
  test.setTimeout(240_000);
  await presetLocale(page, "en");
  await login(page.request, ACCOUNTS.admin);
  await ensureReplay(page.request);
  await page.goto("/matches");
  await expect(page.locator('[data-testid="replay-badge"]:visible').first()).toBeVisible({ timeout: 60_000 });
  const toast = page.locator('[data-testid="toast"]').filter({ hasText: "GOAL" }).first();
  await expect(toast).toBeVisible({ timeout: 150_000 });
  console.log("toast:", (await toast.innerText()).replace(/\s+/g, " "));
  await expect(page.locator(".mx-goal").first()).toBeVisible({ timeout: 5_000 });
  await shot(page, "goal-toast-en-1440");
});

test("review screenshots: en/ar × light/dark × 1440/390 × views", async ({ page }) => {
  test.skip(!SHOTS, "set E2E_SHOTS=<dir>");
  for (const lang of ["en", "ar"] as const)
    for (const theme of ["light", "dark"] as const)
      for (const [w, h] of [[1440, 900], [390, 844]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await presetLocale(page, lang, { "pw.theme": theme, "pw.matches.primary": "competition", "pw.matches.secondary": "globe" });
        for (const view of ["competition", "timeline", "mine", "globe"] as const) {
          await page.goto(`/matches?view=${view}`);
          await expect(page.getByTestId("matches-page")).toBeVisible({ timeout: 30_000 });
          await page.waitForTimeout(view === "globe" ? 6_000 : 1_500);
          await shot(page, `${view}-${lang}-${theme}-${w}`);
        }
      }
});
