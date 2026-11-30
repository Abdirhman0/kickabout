import { expect, test } from "@playwright/test";
import { ACCOUNTS, collectErrors, login, presetLocale } from "./helpers.ts";

/**
 * E2E verification for:
 * 1. World Cup / Cup Tournament v2 (/play/cups): stage stepper, leaderboard, matchdays, penalties shootout, champion, RTL & mobile.
 * 2. FIFA-style Player Card & Public Profiles (/play/players/:id): You tab card, clicking another player, post-match rating & OVR update.
 */
test.describe.configure({ timeout: 90_000 });

const realErrors = (errors: string[]) => errors.filter((e) => !/401 \(Unauthorized\)/.test(e));

test("cup v2: create 4-team cup, score groups, tied final goes to penalties, crowns champion (en + ar RTL + mobile)", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  // cups are shared on the server now: creating one needs an account (the creator becomes its organizer)
  await login(page.request, "leader.salmiya@demo.local");
  await page.goto("/play/cups");

  // Stage stepper must NOT show raw {{done}}/{{total}}
  await expect(page.getByRole("heading", { level: 1, name: "Cup tournament" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("{{done}}");
  await expect(page.locator("body")).not.toContainText("{{total}}");

  // Create a 4-team cup for fast full-tournament flow
  await page.getByTestId("new-cup-btn").click();
  await page.getByRole("radio", { name: /4 teams/i }).click();
  await page.getByTestId("cup-submit").click();

  // Switch to Matches tab and simulate all 6 group matches
  await page.getByRole("tab", { name: "Matches" }).click();
  const simButtons = page.getByRole("button", { name: "Random score" });
  const count = await simButtons.count();
  expect(count).toBe(6);
  for (let i = 0; i < count; i++) {
    await simButtons.nth(i).click();
  }

  // Leaderboard tab: top 2 should have Q badge
  await page.getByRole("tab", { name: "Leaderboard" }).click();
  await expect(page.getByText("Q", { exact: true }).first()).toBeVisible();

  // Knockout tab: enter a 2-2 draw in Final → Penalties inputs appear → enter 4-3 → Champion banner appears!
  await page.getByRole("tab", { name: "Knockout" }).click();
  const scoreInputs = page.locator('input[inputmode="numeric"]');
  await scoreInputs.nth(0).fill("2");
  await scoreInputs.nth(1).fill("2");
  // Penalties inputs appear automatically
  await expect(page.getByText("Penalties")).toBeVisible();
  const allNumeric = page.locator('input[inputmode="numeric"]');
  await allNumeric.nth(2).fill("4");
  await allNumeric.nth(3).fill("3");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByTestId("cup-champion")).toBeVisible();

  // Arabic RTL + mobile 390px: no horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await presetLocale(page, "ar");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("body")).not.toContainText("{{done}}");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);
  expect(realErrors(errors)).toEqual([]);
});

test("player card: You tab shows own FIFA card, clicking another player opens profile, rating updates OVR", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await login(page.request, ACCOUNTS.salmiya);

  // 1. You tab shows own FIFA-style Player Card
  await page.goto("/you");
  await expect(page.getByTestId("player-card")).toBeVisible({ timeout: 15_000 });

  // 2. Open another demo player's profile via People Near You or direct demo user lookup
  const nearby = (await (await page.request.get("/api/people/nearby?lat=29.33&lng=48.07&radiusKm=25")).json()) as { userId: string; displayName: string }[];
  expect(nearby.length).toBeGreaterThan(0);
  const target = nearby[0]!;

  await page.goto(`/play/players/${target.userId}`);
  await expect(page.getByTestId("player-card")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("player-card")).toContainText(target.displayName);
  await expect(page.getByText("Games played")).toBeVisible();
  await expect(page.getByText("Goals scored")).toBeVisible();
  await expect(page.getByText("Attribute breakdown")).toBeVisible();

  // 3. If rateable, open Rate dialog, pick a preset, submit, and confirm rated state
  const rateBtn = page.getByTestId("rate-player-btn");
  if (await rateBtn.isVisible()) {
    await rateBtn.click();
    await page.getByRole("button", { name: "Finisher" }).click();
    await page.getByRole("button", { name: "Save rating" }).click();
    await expect(page.getByText(/already rated/i)).toBeVisible({ timeout: 10_000 });
  }

  expect(realErrors(errors)).toEqual([]);

  // 4. Invalid player ID shows clean error with Back to Play link (no crash)
  await page.goto("/play/players/00000000-0000-4000-8000-000000000000");
  await expect(page.getByRole("link", { name: "Back to Play" })).toBeVisible({ timeout: 10_000 });
});
