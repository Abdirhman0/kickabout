import { expect, test } from "@playwright/test";
import { ACCOUNTS, collectErrors, login, presetLocale, startReplay } from "./helpers.ts";

/**
 * §17 "palette fly-to" (DEMO_SCRIPT step 2): with a historical replay running, Ctrl K → a replay team → the
 * "Live now" group lists its fixture → Enter → the globe flies to the stadium and the match drawer opens.
 * Also: "gs" → Galatasaray first (synonyms), "p:" prefix → players only.
 */
type G = { __pwGlobe?: { dots: number; height: number } };

test.describe.configure({ timeout: 180_000 });

test("palette: replay team → Live now → Enter → fly-to + drawer; gs → Galatasaray; p: filter", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en", { "pw.live.view": "globe" });
  await login(page.request, ACCOUNTS.admin);
  const { fixtures } = await startReplay(page.request, 6);
  // a fixture whose home team name is distinctive enough to be the top live hit
  const fx = fixtures.find((f) => /Leverkusen|Newcastle|Tottenham|Liverpool/.test(f.home.name)) ?? fixtures[0]!;
  const query = fx.home.name.split(" ").sort((a, b) => b.length - a.length)[0]!.toLowerCase();

  // the search index follows ev:fixture asynchronously (DEMO_SCRIPT starts the replay ~2 min early); bounded wait
  const t0 = Date.now();
  await expect
    .poll(
      async () => {
        const r = (await (await page.request.get(`/api/search?q=${encodeURIComponent(query)}&limit=5`)).json()) as { groups: { group: string; hits: { id: string }[] }[] };
        return r.groups.find((g) => g.group === "live")?.hits.some((h) => h.id === fx.id) ?? false;
      },
      { timeout: 20_000, intervals: [250] },
    )
    .toBe(true);
  console.log(`replay fixture searchable ${Date.now() - t0} ms after it was in play`);

  await page.goto("/live?view=globe");
  await expect(page.getByTestId("globe")).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => ((window as unknown as G).__pwGlobe?.dots ?? 0) >= 5, null, { timeout: 60_000 });
  const startHeight = await page.evaluate(() => (window as unknown as G).__pwGlobe!.height);

  // ── replay team → Live now group → Enter ────────────────────────────────
  await page.keyboard.press("Control+k");
  const input = page.getByTestId("palette-input");
  await expect(input).toBeFocused();
  await input.fill(query);
  const liveGroup = page.getByTestId("palette-group-live");
  await expect(liveGroup).toBeVisible({ timeout: 10_000 });
  await expect(liveGroup).toContainText("Live now");
  await expect(liveGroup.getByTestId("palette-item").first()).toContainText(fx.home.name);
  // the first item (selected by default) is the live fixture
  await expect(page.getByTestId("palette-item").first()).toHaveAttribute("data-selected", "true");
  await input.press("Enter");
  await expect(input).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`fixture=${fx.id}`), { timeout: 10_000 });
  const drawer = page.getByTestId("match-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText(fx.home.name);
  await expect(drawer.getByTestId("replay-badge").first()).toBeVisible();
  // camera flew down to the stadium
  await page.waitForFunction((h0) => ((window as unknown as G).__pwGlobe?.height ?? 1e12) < Math.min(5_000, h0 / 10), startHeight, { timeout: 15_000 });

  // ── gs → Galatasaray first (synonym) ─────────────────────────────────────
  await page.keyboard.press("Control+k");
  await input.fill("gs");
  await expect(page.getByTestId("palette-group-teams")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("palette-item").first()).toContainText("Galatasaray");

  // ── p: prefix → only the players group ──────────────────────────────────
  await input.fill("p: icardi");
  await expect(page.getByTestId("palette-prefix")).toBeVisible();
  await expect(page.getByTestId("palette-group-players")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("palette-item").first()).toContainText("Icardi");
  await expect(page.locator('[data-testid^="palette-group-"]')).toHaveCount(1);
  // a player opens the v2 Discover profile
  await input.press("Enter");
  await expect(input).toBeHidden();
  await expect(page).toHaveURL(/\/discover\/player\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("player-profile")).toContainText("Icardi");

  expect(errors).toEqual([]);
});
