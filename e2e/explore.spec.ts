import { expect, test } from "@playwright/test";
import { ACCOUNTS, collectErrors, login, presetLocale } from "./helpers.ts";

/**
 * v1 "Explore" demo steps after the v2 redesign: the world graph is gone (PLAN_V2 §4), old links land on Discover,
 * and Historic Moments live under Discover → Load replay → player canvas + attribution line.
 */
test.describe.configure({ timeout: 180_000 });

test("old Explore links land on Discover", async ({ page }) => {
  await presetLocale(page, "en");
  await page.goto("/explore");
  await expect(page).toHaveURL(/\/discover$/);
  await page.goto("/explore?focus=00000000-0000-4000-8000-000000000000&season=2018");
  await expect(page).toHaveURL(/\/discover$/);
  await page.goto("/explore/moments");
  await expect(page).toHaveURL(/\/discover\/moments$/);
});

test("moments: Discover → Historic Moments → Load replay → player canvas with attribution", async ({ page }) => {
  const errors = collectErrors(page);
  await presetLocale(page, "en");
  await login(page.request, ACCOUNTS.admin); // an anonymous visitor would log the expected 401 from /api/me
  await page.goto("/discover");
  await page.getByTestId("tool-moments").click();
  await expect(page).toHaveURL(/\/discover\/moments/);
  await expect(page.getByRole("heading", { name: "Historic Moments" })).toBeVisible();

  // a Metrica goal (full 2D tracking, not a freeze frame)
  await page.getByRole("button", { name: "Metrica Sports", exact: true }).click();
  await page.getByRole("button", { name: "Goal", exact: true }).click();
  const card = page.getByTestId("moment-card").first();
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByTestId("load-replay").click();

  const dialog = page.getByRole("dialog");
  const player = dialog.getByTestId("replay");
  await expect(player).toBeVisible({ timeout: 120_000 });
  await expect(player.locator("canvas").first()).toBeVisible();
  await expect(player.getByTestId("attribution")).toContainText(/Metrica/i);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // second open of the same clip is served from cache
  await card.getByTestId("load-replay").click();
  await expect(page.getByRole("dialog").getByTestId("replay")).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
});
