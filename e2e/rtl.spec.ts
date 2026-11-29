import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, collectErrors, login, presetLocale, reseed, startReplay, strings, type LiveFixture } from "./helpers.ts";

/**
 * §17 "RTL snapshot" — structural checks of the mirrored Arabic layout (plus full-page screenshots attached to the
 * report) for the Live match drawer and the Play dashboard. Pixel baselines are not used: live replay data, clocks
 * and map tiles change every run (DECISIONS I-table).
 */
test.describe.configure({ timeout: 180_000 });
test.beforeAll(() => reseed());

const W = 1440;

async function shot(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot({ fullPage: false }), contentType: "image/png" });
}

async function liveFixture(page: Page): Promise<LiveFixture> {
  const all = (await (await page.request.get("/api/fixtures/live")).json()) as LiveFixture[];
  const running = all.find((f) => ["1H", "2H", "HT"].includes(f.status));
  if (running) return running;
  return (await startReplay(page.request, 6)).fixtures[0]!;
}

test("RTL: Live match drawer docks at the inline end (left in Arabic) and mirrors its header", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "ar", { "pw.live.view": "list" });
  await login(page.request, ACCOUNTS.admin);
  const fx = await liveFixture(page);

  await page.goto(`/live?view=list&fixture=${fx.id}`);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const drawer = page.getByTestId("match-drawer");
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  await expect(drawer.getByTestId("tab-overview")).toBeVisible();
  const box = (await drawer.boundingBox())!;
  expect(box.x).toBeLessThan(2); // inline-end = left edge
  expect(box.x + box.width).toBeLessThan(W / 2);
  // tabs run right → left: Overview (first) is right of Stats (second)
  const ov = (await drawer.getByTestId("tab-overview").boundingBox())!;
  const st = (await drawer.getByTestId("tab-stats").boundingBox())!;
  expect(ov.x).toBeGreaterThan(st.x);
  // the close button sits at the inline end of the header (left)
  const close = (await drawer.getByTestId("drawer-close").boundingBox())!;
  expect(close.x).toBeLessThan(box.x + box.width / 2);
  // top bar: brand at the inline start (right), account menu at the inline end (left)
  const brand = (await page.getByRole("link", { name: "PitchWorld" }).boundingBox())!;
  const account = (await page.getByTestId("account-menu").boundingBox())!;
  expect(brand.x).toBeGreaterThan(W / 2);
  expect(account.x).toBeLessThan(W / 2);
  await shot(page, "live-drawer-ar");

  // switch the locale live: the same screen in English docks on the right
  await page.getByTestId("locale-switcher").click();
  await page.getByTestId("locale-en").click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  const boxEn = (await drawer.boundingBox())!;
  expect(boxEn.x + boxEn.width).toBeGreaterThan(W - 2);
  await shot(page, "live-drawer-en");

  expect(errors).toEqual([]);
});

test("RTL: Play dashboard (Arabic) — mirrored columns, Arabic labels, KWD with 3 decimals", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "ar");
  await login(page.request, ACCOUNTS.salmiya);
  const arPlay = strings("ar", "play") as { pages: Record<string, string>; dashboard: Record<string, string> };

  await page.goto("/play");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: arPlay.pages.PlayHomePage })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(arPlay.dashboard.upcoming!, { exact: true })).toBeVisible();
  const team = (await page.getByTestId("invite-code").boundingBox())!;
  const upcoming = (await page.getByTestId("new-challenge").boundingBox())!;
  // team panel is the first grid column ⇒ on the right in RTL; the upcoming-matches column is on the left
  expect(team.x).toBeGreaterThan(upcoming.x);
  expect(team.x).toBeGreaterThan(W / 2);
  // match card: home crest (first) is right of the away crest
  const card = page.getByTestId("match-card").first();
  await expect(card).toBeVisible();
  const meters = card.getByTestId("availability-meter");
  if ((await meters.count()) === 2) {
    const m1 = (await meters.nth(0).boundingBox())!;
    const m2 = (await meters.nth(1).boundingBox())!;
    expect(m1.x).toBeGreaterThan(m2.x);
  }
  // invite code stays LTR inside the RTL page
  await expect(page.getByTestId("invite-code")).toHaveAttribute("dir", "ltr");
  await shot(page, "play-dashboard-ar");

  // pitch sheet: KWD prices with the ISO exponent (3 decimals)
  const pitches = (await (await page.request.get("/api/pitches?lat=29.338&lng=48.052&radiusKm=25")).json()) as { id: string; name: string }[];
  const p = pitches.find((x) => x.name === "Night Turf Arena 3")!;
  await page.goto(`/play/pitches/${p.id}`);
  const grid = page.getByTestId("slot-grid");
  await expect(grid).toBeVisible({ timeout: 20_000 });
  const free = grid.locator('[data-status="free"]').first();
  const label = (await free.getAttribute("aria-label"))!;
  expect(label).toContain("KWD");
  const digits = label.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/٫/g, ".");
  expect(digits).toMatch(/\d+\.\d{3}\b/);
  await shot(page, "play-pitch-ar");

  expect(errors).toEqual([]);
});
