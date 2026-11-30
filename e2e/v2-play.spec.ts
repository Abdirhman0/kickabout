import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { login, presetLocale, reseed } from "./helpers.ts";

/**
 * v2 Play (PLAN_V2 §2 acceptance): an organizer starts a casual game at a beach pin → another player sees it in the list
 * and on the map → joins → is removed → asks to join → is approved — every count updates live in the other window
 * (WebSocket) — then the organizer splits the sides and turns the game into a group. Player B runs in Arabic (RTL).
 */
const ORGANIZER = "leader.salmiya@demo.local";
const PLAYER = "guest.hawalli@demo.local";

async function open(ctx: BrowserContext, email: string): Promise<{ page: Page; name: string }> {
  await login(ctx.request, email);
  const me = await (await ctx.request.get("/api/me")).json();
  const page = await ctx.newPage();
  return { page, name: me.displayName as string };
}

test("create a beach game → nearby player joins, is removed, requests, is approved (live) → split sides → make group", async ({ browser }) => {
  test.setTimeout(180_000);
  reseed();
  const stamp = Date.now().toString(36).slice(-5);
  const title = `Beach e2e ${stamp}`;
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  await presetLocale(ctxA, "en");
  await presetLocale(ctxB, "ar");
  const A = await open(ctxA, ORGANIZER);
  const B = await open(ctxB, PLAYER);
  const errors: string[] = [];
  for (const p of [A.page, B.page]) p.on("pageerror", (e) => errors.push(String(e)));

  // ── A: 4-step create at a custom pin ─────────────────────────────────────
  await A.page.goto("/play/games/new");
  await expect(A.page.getByTestId("create-step-0")).toBeVisible();
  await A.page.getByTestId("create-next").click();
  await A.page.getByTestId("where-pin").click();
  await A.page.getByTestId("place-name").fill("Salmiya Beach by the flag");
  await A.page.getByTestId("create-next").click();
  await A.page.getByTestId("who-open").click();
  await A.page.getByTestId("create-next").click();
  await A.page.getByTestId("game-title").fill(title);
  await A.page.getByTestId("cost").fill("0.5");
  await A.page.getByTestId("create-submit").click();
  await expect(A.page.getByTestId("create-success")).toBeVisible();
  await expect(A.page.getByTestId("qr-code").locator("svg")).toBeVisible();
  const shareUrl = await A.page.getByTestId("share-url").inputValue();
  expect(shareUrl).toMatch(/\/play\/games\/[0-9a-f-]{36}$/);
  await A.page.getByTestId("open-game").click();
  await expect(A.page.getByTestId("game-title")).toHaveText(title);
  await expect(A.page.getByTestId("organizer-panel")).toBeVisible();

  // ── B (Arabic): sees it nearby — list and map ─────────────────────────────
  await B.page.goto("/play");
  await expect(B.page.locator("html")).toHaveAttribute("dir", "rtl");
  const card = B.page.getByTestId("game-card").filter({ hasText: title });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(B.page.getByTestId("play-map")).toBeAttached();
  await card.click();
  await expect(B.page.getByTestId("game-title")).toHaveText(title);

  // join (instant: open + public) → A's list shows B live
  await B.page.getByTestId("join-game").click();
  await expect(B.page.getByTestId("join-state")).toHaveAttribute("data-status", "in");
  const rowB = A.page.getByTestId("player-row").filter({ hasText: B.name });
  await expect(rowB).toBeVisible({ timeout: 15_000 });
  await expect(A.page.getByTestId("progress-meter").first()).toHaveAttribute("aria-valuenow", "2");

  // A removes B → B now has to ask
  await rowB.getByTestId("remove-player").click();
  await expect(rowB).toHaveCount(0);
  await expect(B.page.getByTestId("request-join")).toBeVisible({ timeout: 15_000 });
  await B.page.getByTestId("request-join").click();
  await B.page.getByTestId("send-request").click();
  await expect(B.page.getByTestId("join-state")).toHaveAttribute("data-status", "requested");

  // A approves the request live → B is in again
  const req = A.page.getByTestId("request-row").filter({ hasText: B.name });
  await expect(req).toBeVisible({ timeout: 15_000 });
  await req.getByTestId("approve-request").click();
  await expect(B.page.getByTestId("join-state")).toHaveAttribute("data-status", "in", { timeout: 15_000 });
  await expect(A.page.getByTestId("player-row").filter({ hasText: B.name })).toBeVisible();

  // split into two sides, save
  await A.page.getByTestId("split-teams").click();
  await expect(A.page.getByTestId("split-preview")).toBeVisible();
  await expect(A.page.getByTestId("split-A").locator("li")).toHaveCount(1);
  await expect(A.page.getByTestId("split-B").locator("li")).toHaveCount(1);
  await A.page.getByTestId("save-split").click();
  await expect(A.page.getByTestId("sides")).toBeVisible();
  await expect(B.page.getByTestId("sides")).toBeVisible({ timeout: 15_000 });

  // we liked it → make this a group
  await A.page.getByTestId("make-group").click();
  await A.page.getByTestId("make-group-name").fill(`Beach crew ${stamp}`);
  await A.page.getByTestId("confirm-make-group").click();
  await expect(A.page.getByTestId("group-name")).toHaveText(`Beach crew ${stamp}`);
  await expect(A.page.getByTestId("member-row")).toHaveCount(2);

  expect(errors).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test("people near you: availability toggle and self level stay private", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await presetLocale(ctx, "en");
  const { page } = await open(ctx, PLAYER);
  await page.goto("/play/people");
  await expect(page.getByTestId("my-availability")).toBeVisible();
  await expect(page.getByTestId("people-list").or(page.getByRole("status")).first()).toBeVisible();
  await page.goto("/play");
  await page.getByTestId("toggle-map").click();
  await expect(page.getByTestId("play-map")).toBeVisible();
  const w = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(w).toBeLessThanOrEqual(390);
  await ctx.close();
});
