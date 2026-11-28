import { expect, test } from "@playwright/test";

test("shell renders and Arabic mirrors the layout", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page).toHaveURL(/\/live/);
  await expect(page.getByRole("banner")).toBeVisible();
  await page.getByTestId("locale-switcher").click();
  await page.getByTestId("locale-ar").click();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await page.getByTestId("locale-switcher").click();
  await page.getByTestId("locale-en").click();
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  expect(errors).toEqual([]);
});
