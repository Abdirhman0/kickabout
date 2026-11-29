import { expect, test } from "@playwright/test";
import { strings } from "./helpers.ts";

test("first visit: welcome flow, then Play with the 4-tab shell; Arabic mirrors the layout", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.clear();
        localStorage.setItem("pw.locale", "en");
        sessionStorage.setItem("seeded", "1");
      }
    } catch {
      /* ignore */
    }
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome/);
  await page.getByTestId("welcome-next").click(); // language
  await page.getByTestId("welcome-next").click(); // area (optional)
  await page.getByTestId("intent-both").click();
  await page.getByTestId("welcome-next").click();
  await expect(page).toHaveURL(/\/play/);

  const banner = page.getByRole("banner");
  await expect(banner).toBeVisible();
  for (const tab of ["play", "matches", "discover", "you"]) await expect(page.getByTestId(`tab-${tab}`)).toBeVisible();
  // coach marks run once
  await expect(page.getByTestId("coachmark")).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByTestId("coachmark-dismiss").click();
  await expect(page.getByTestId("coachmark")).toHaveCount(0);

  // old paths redirect
  await page.goto("/live");
  await expect(page).toHaveURL(/\/matches/);
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/you/);
  await page.goto("/explore");
  await expect(page).toHaveURL(/\/discover$/);

  await page.getByTestId("locale-switcher").click();
  await page.getByTestId("locale-ar").click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  const ar = strings("ar", "common") as { nav: Record<string, string> };
  await expect(page.getByTestId("tab-discover")).toHaveText(ar.nav.discover!);
  const brand = (await page.getByTestId("brand").boundingBox())!;
  expect(brand.x).toBeGreaterThan(700); // inline start = right
  await page.getByTestId("locale-switcher").click();
  await page.getByTestId("locale-en").click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  expect(errors).toEqual([]);
});

test("phone: bottom tab bar replaces the top tabs", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => {
    localStorage.setItem("pw.onboarded", "1");
    localStorage.setItem("pw.coach.nav", "1");
  });
  const page = await ctx.newPage();
  await page.goto("/discover");
  await expect(page.getByTestId("tab-bar")).toBeVisible();
  await expect(page.getByTestId("tab-discover")).toBeHidden();
  await page.getByTestId("tabbar-you").click();
  await expect(page).toHaveURL(/\/you/);
  await ctx.close();
});
