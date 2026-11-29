import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, PASSWORD, collectErrors, latinDigits, presetLocale, recordSocket, reseed, userContext, wsLog } from "./helpers.ts";

/**
 * Full DEMO_SCRIPT.md rehearsal (PLAN §16 Phase 11 acceptance) with zero live matches: the historical replay runs at
 * 6×, four windows (D admin on Live, A/B/C Play + Owner). Every step is a `test.step`; checks are soft so one broken
 * step does not hide the others. Console errors of every window and the budget ledger are recorded.
 *
 * Slow (≈ 10–15 min, waits for real replay goals) — opt-in:  E2E_DEMO=1 npx playwright test e2e/demo-rehearsal.spec.ts
 */
test.skip(process.env.E2E_DEMO !== "1", "demo rehearsal is opt-in (E2E_DEMO=1)");
test.describe.configure({ timeout: 30 * 60_000 });

type Budget = Record<string, unknown>;
const shot = async (page: Page, name: string) =>
  test.info().attach(name, { body: await page.screenshot(), contentType: "image/png" });

test("DEMO_SCRIPT run-through (historical replay, zero live matches)", async ({ browser }) => {
  const summary: string[] = [];
  const done = (s: string) => summary.push(`ok   ${s}`);

  // ── Pre-demo checklist ────────────────────────────────────────────────────
  // 1. stack healthy
  const D_ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await presetLocale(D_ctx, "en", { "pw.live.view": "globe" });
  await recordSocket(D_ctx);
  const D = await D_ctx.newPage();
  const errD = collectErrors(D);
  await test.step("checklist 1: /api/readyz ok", async () => {
    const r = await D.request.get("/api/readyz");
    expect.soft(r.ok()).toBeTruthy();
    expect.soft(((await r.json()) as { ok: boolean }).ok).toBe(true);
    done("checklist 1 readyz");
  });
  // 2. fresh demo world
  await test.step("checklist 2: pnpm db:seed", async () => {
    reseed();
    done("checklist 2 seed");
  });
  // 4. admin logs in through the UI, Dev Panel → historical 2016-02-06 at 6× → Start
  let budgetBefore: Budget = {};
  await test.step("checklist 3–4: admin login, Dev Panel budget + replay 6×", async () => {
    await D.goto("/auth/login");
    const form = D.getByTestId("login-form");
    await form.locator('input[type="email"]').fill(ACCOUNTS.admin);
    await form.locator('input[type="password"]').fill(PASSWORD);
    await form.locator('button[type="submit"]').click();
    await expect(D.getByTestId("account-menu")).toContainText("Admin", { timeout: 15_000 });
    errD.length = 0; // the logged-out /api/me probe before login (401) is expected; demo windows are logged in
    budgetBefore = (await (await D.request.get("/api/dev/budget")).json()) as Budget;
    await D.goto("/live?view=globe");
    await D.getByTestId("account-menu").click();
    await D.getByTestId("menu-dev").click();
    await expect(D.getByTestId("dev-panel")).toBeVisible();
    await expect.soft(D.getByTestId("dev-budget")).toBeVisible();
    await expect.soft(D.getByTestId("dev-nokey")).toBeVisible(); // "No provider key configured"
    await D.getByTestId("dev-speed-6").click();
    await D.getByTestId("dev-replay-start").click();
    await expect(D.getByTestId("dev-replay-running")).toBeVisible({ timeout: 15_000 });
    await shot(D, "dev-panel");
    await D.keyboard.press("Escape");
    done("checklist 3–4 budget panel + replay started (6×)");
  });
  // 5. warm caches
  await test.step("checklist 5: warm caches (graph, 3 clips, search)", async () => {
    await D.goto("/explore");
    await expect(D.getByTestId("season-slider")).toBeVisible({ timeout: 90_000 });
    await D.getByTestId("explore-moments-link").click();
    const cards = D.getByTestId("moment-card");
    await expect(cards.first()).toBeVisible({ timeout: 15_000 });
    for (let i = 0; i < 3; i++) {
      await cards.nth(i).getByTestId("load-replay").click();
      await expect.soft(D.getByRole("dialog").getByTestId("replay")).toBeVisible({ timeout: 120_000 });
      await D.keyboard.press("Escape");
    }
    // second open < 100 ms (cached)
    await cards.nth(0).getByTestId("load-replay").click();
    const ms = Number(await D.getByRole("dialog").getAttribute("data-load-ms"));
    console.log(`clip second open: ${ms} ms`);
    expect.soft(ms).toBeLessThan(100);
    await D.keyboard.press("Escape");
    const s = (await (await D.request.get("/api/search?q=galatasaray&limit=5")).json()) as { groups: { hits: { name: string }[] }[] };
    expect.soft(s.groups[0]!.hits[0]!.name).toContain("Galatasaray");
    done(`checklist 5 caches warm (clip re-open ${ms} ms)`);
  });
  // 6. windows A/B/C
  const A = await userContext(browser, ACCOUNTS.salmiya, "ar");
  const B = await userContext(browser, ACCOUNTS.hawalli, "ar");
  const C = await userContext(browser, ACCOUNTS.ownerKw, "ar");
  done("checklist 6 windows A (ar) / B / C / D");

  // ── 1. Live → Globe ───────────────────────────────────────────────────────
  await test.step("1: globe, borders/labels, replay dots, goal glow + toast, zoom, Kuwait jump", async () => {
    await D.evaluate(() => {
      const w = window as unknown as { __toasts: string[] };
      w.__toasts = [];
      new MutationObserver((m) => {
        for (const r of m) for (const n of r.addedNodes) if (n instanceof HTMLElement && n.matches?.('[data-testid="toast"]')) w.__toasts.push(n.innerText);
      }).observe(document.body, { childList: true, subtree: true });
    });
    await D.goto("/live?view=globe");
    await expect(D.getByTestId("globe")).toBeVisible({ timeout: 60_000 });
    await expect.soft(D.getByTestId("globe-replay-badge")).toBeVisible({ timeout: 20_000 });
    await D.waitForFunction(() => (window.__pwGlobe?.dots ?? 0) >= 5, null, { timeout: 60_000 });
    await shot(D, "1-globe");
    // a goal: glow + toast (6× — first goals can take a few minutes)
    await D.waitForFunction(() => (window.__pwGlobe?.glowsStarted ?? 0) > 0, null, { timeout: 8 * 60_000, polling: 500 });
    await expect.soft(D.getByTestId("toast").first()).toBeVisible({ timeout: 5_000 });
    await shot(D, "1-goal");
    // zoom in on a dot → mini scorebug → card → stadium model
    const fx = (await D.evaluate(() => window.__pwGlobe!.lastGlow!.fixtureId)) as string;
    await D.evaluate((id) => window.__pwGlobe!.flyToFixture(id), fx);
    await expect.soft(D.getByTestId("match-drawer")).toBeVisible({ timeout: 10_000 });
    await D.getByTestId("drawer-close").click();
    await D.waitForFunction(() => (window.__pwGlobe?.height ?? 1e9) < 5_000, null, { timeout: 15_000 });
    await expect.soft(D.getByTestId("globe-card").first()).toBeVisible({ timeout: 10_000 });
    await D.waitForFunction(() => (window.__pwGlobe?.stadiumModels ?? 0) >= 1, null, { timeout: 20_000 }).catch(() => expect.soft(false, "stadium model").toBe(true));
    await shot(D, "1-stadium");
    await D.getByTestId("jump-kuwaitCity").click();
    await expect.soft(D.getByTestId("globe-country")).toContainText("Kuwait");
    done("1 globe + goal glow/toast + stadium + Kuwait jump");
  });

  // ── 2. Ctrl K ─────────────────────────────────────────────────────────────
  let fixtureId = "";
  await test.step("2: palette gs → Galatasaray; replay team → Live now → fly-to + drawer", async () => {
    await D.keyboard.press("Control+k");
    const input = D.getByTestId("palette-input");
    await input.fill("gs");
    await expect.soft(D.getByTestId("palette-item").first()).toContainText("Galatasaray", { timeout: 10_000 });
    await input.fill("galatasray"); // typo tolerance
    await expect.soft(D.getByTestId("palette-item").first()).toContainText("Galatasaray", { timeout: 10_000 });
    const live = (await (await D.request.get("/api/fixtures/live")).json()) as { id: string; status: string; home: { name: string } }[];
    const f = live.find((x) => ["1H", "2H", "HT"].includes(x.status))!;
    const word = f.home.name.split(" ").sort((a, b) => b.length - a.length)[0]!;
    await input.fill(word);
    await expect(D.getByTestId("palette-group-live")).toBeVisible({ timeout: 10_000 });
    await shot(D, "2-palette");
    await input.press("Enter");
    await expect.soft(D.getByTestId("match-drawer")).toBeVisible({ timeout: 10_000 });
    fixtureId = new URL(D.url()).searchParams.get("fixture") ?? f.id;
    done("2 palette synonyms/typo + Live now fly-to");
  });

  // ── 3. Drawer ─────────────────────────────────────────────────────────────
  await test.step("3: drawer Overview / Stats / Lineups / Pulse (Approximate); List view", async () => {
    const dr = D.getByTestId("match-drawer");
    await expect(dr).toBeVisible();
    expect.soft(D.url()).toContain(fixtureId);
    await expect.soft(dr.getByTestId("timeline").or(dr.getByText("No events yet"))).toBeVisible();
    await dr.getByTestId("tab-stats").click();
    await expect.soft(dr.getByTestId("stats").or(dr.getByText("No statistics yet"))).toBeVisible();
    await dr.getByTestId("tab-lineups").click();
    await expect.soft(dr.getByTestId("lineups")).toBeVisible();
    await dr.getByTestId("tab-pulse").click();
    await expect.soft(dr.getByTestId("pulse-approx")).toHaveText("Approximate");
    await shot(D, "3-pulse");
    await dr.getByTestId("drawer-close").click();
    await D.getByTestId("view-list").click();
    await expect.soft(D.getByTestId("live-list")).toBeVisible();
    await expect.soft(D.getByTestId("live-row").first()).toBeVisible();
    await shot(D, "3-list");
    await D.getByTestId("view-globe").click();
    done("3 drawer tabs + list view");
  });

  // ── 4. Historic Moments ───────────────────────────────────────────────────
  await test.step("4: Metrica goal replay (scrub, 0.5×/2×, names, attribution); StatsBomb freeze frame", async () => {
    await D.goto("/explore/moments");
    await D.getByRole("radio", { name: "Metrica Sports", exact: true }).click();
    await D.getByRole("radio", { name: "Goal", exact: true }).click();
    await D.getByTestId("moment-card").first().getByTestId("load-replay").click();
    const pl = D.getByRole("dialog").getByTestId("replay");
    await expect(pl).toBeVisible({ timeout: 120_000 });
    await pl.getByRole("radio", { name: "0.5×" }).click();
    await pl.getByRole("radio", { name: "2×" }).click();
    await pl.getByRole("slider").fill("100").catch(async () => {
      await pl.getByRole("slider").focus();
      await D.keyboard.press("End");
    });
    await pl.getByRole("button", { name: /names/i }).first().click();
    await expect.soft(pl.getByTestId("attribution")).toContainText(/Metrica/i);
    await shot(D, "4-metrica");
    await D.keyboard.press("Escape");
    await D.getByRole("radio", { name: "StatsBomb 360", exact: true }).click();
    await D.getByRole("radio", { name: "All", exact: true }).nth(1).click();
    await D.getByTestId("moment-card").first().getByTestId("load-replay").click();
    await expect.soft(D.getByRole("dialog").getByTestId("freeze-label")).toBeVisible({ timeout: 120_000 });
    await expect.soft(D.getByRole("dialog").getByTestId("attribution")).toContainText(/StatsBomb/i);
    await shot(D, "4-statsbomb");
    await D.keyboard.press("Escape");
    done("4 moments (Metrica tracking + StatsBomb freeze frame)");
  });

  // ── 5. Explore graph ──────────────────────────────────────────────────────
  await test.step("5: graph focus Galatasaray, season slider, Open team page", async () => {
    await D.goto("/explore");
    await expect(D.getByTestId("season-slider")).toBeVisible({ timeout: 90_000 });
    await D.keyboard.press("Control+k");
    await D.getByTestId("palette-input").fill("galatasaray");
    await expect(D.getByTestId("palette-item").first()).toContainText("Galatasaray", { timeout: 10_000 });
    await D.getByTestId("palette-input").press("Enter");
    await expect.soft(D.getByTestId("side-panel")).toContainText("Galatasaray", { timeout: 15_000 });
    const c0 = await D.getByTestId("side-panel").getByText(/direct connections/).innerText();
    await D.getByTestId("season-all").uncheck();
    await D.getByTestId("season-slider").focus();
    for (let i = 0; i < 8; i++) await D.keyboard.press("ArrowLeft");
    await expect.soft(D).toHaveURL(/season=/);
    const c1 = await D.getByTestId("side-panel").getByText(/direct connections/).innerText();
    expect.soft(c1).not.toBe(c0);
    await shot(D, "5-graph");
    await D.getByTestId("side-panel").getByRole("link", { name: "Open page" }).click();
    await expect.soft(D.getByTestId("squad")).toBeVisible({ timeout: 20_000 });
    await shot(D, "5-team-page");
    done(`5 graph focus (${c0} → ${c1}) + team page`);
  });

  // ── 6. Following ──────────────────────────────────────────────────────────
  await test.step("6: follow replay teams; a goal arrives as an in-app toast on Following", async () => {
    const live = (await (await D.request.get("/api/fixtures/live")).json()) as { id: string; status: string; home: { id: string }; away: { id: string } }[];
    for (const f of live.filter((x) => ["1H", "2H", "HT"].includes(x.status)).slice(0, 10))
      for (const t of [f.home.id, f.away.id]) await D.request.post("/api/follows", { data: { entityType: "team", entityId: t } });
    const since = Date.now();
    await D.goto("/following");
    await expect.soft(D.getByTestId("following-matches")).toBeVisible({ timeout: 20_000 });
    await expect(D.getByTestId("toast").first()).toBeVisible({ timeout: 10 * 60_000 });
    const goals = (await wsLog(D)).filter((m) => m.type === "goal.scored" && m.at >= since).length;
    await shot(D, "6-following");
    done(`6 following + goal toast (${goals} goal frames)`);
  });

  // ── 7. Play (A/B/C) ───────────────────────────────────────────────────────
  await test.step("7: Play — availability live, challenge, accept, owner confirm → Confirmed live", async () => {
    await A.page.goto("/play");
    await B.page.goto("/play");
    await expect(A.page.locator("html")).toHaveAttribute("dir", "rtl");
    const cardOf = (p: Page) => p.getByTestId("match-card").filter({ hasText: "Salmiya Lights FC" }).filter({ hasText: "Hawalli Harbour" }).filter({ has: p.getByTestId("im-in") });
    await expect(cardOf(B.page)).toHaveCount(1, { timeout: 20_000 });
    const meterTxt = async () => latinDigits(await cardOf(B.page).getByTestId("availability-meter").first().locator(".font-mono").innerText());
    const m0 = await meterTxt();
    await cardOf(A.page).getByTestId("not-going").click();
    await expect.poll(meterTxt, { timeout: 8_000 }).not.toBe(m0);
    await cardOf(A.page).getByTestId("im-in").click();
    await expect.poll(meterTxt, { timeout: 8_000 }).toBe(m0);
    await A.page.goto("/play/teams/nearby");
    await expect.soft(A.page.getByTestId("play-map")).toBeVisible({ timeout: 20_000 });
    await shot(A.page, "7-nearby-ar");
    await A.page.getByTestId("nearby-list").locator("li").filter({ hasText: "Hawalli Harbour" }).getByTestId("challenge-button").click();
    const comp = A.page.getByRole("dialog");
    await comp.getByRole("button").filter({ hasText: "Night Turf Arena 3" }).click();
    const freeSlot = comp.locator('[data-testid="slot-grid"] [data-status="free"]').nth(12);
    await expect(freeSlot).toBeVisible({ timeout: 15_000 });
    expect.soft(latinDigits(await freeSlot.innerText())).toMatch(/\d+\.\d{3}/);
    await freeSlot.click();
    await comp.getByRole("button", { name: "التالي" }).click();
    await shot(A.page, "7-composer-ar");
    await comp.getByTestId("send-challenge").click();
    await expect(comp).toBeHidden();
    await expect(B.page.getByTestId("toast").first()).toBeVisible({ timeout: 10_000 });
    const pitches = (await (await C.ctx.request.get("/api/owner/pitches")).json()) as { id: string; name: string }[];
    const pid = pitches.find((p) => p.name === "Night Turf Arena 3")!.id;
    await C.page.goto(`/owner/pitches/${pid}/requests`);
    await expect(C.page.getByTestId("requests-inbox")).toBeAttached({ timeout: 20_000 });
    const before = await C.page.getByTestId("request-row").count();
    await B.page.getByTestId("incoming-challenge").filter({ hasText: "Salmiya Lights FC" }).first().getByTestId("accept-challenge").click();
    const awaitingA = A.page.getByTestId("match-card").and(A.page.locator('[data-status="awaiting_pitch"]')).filter({ hasText: "Night Turf Arena 3" });
    await A.page.goto("/play");
    await expect(awaitingA.first()).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => C.page.getByTestId("request-row").count(), { timeout: 10_000 }).toBe(before + 1);
    await awaitingA.first().locator('a[href*="/play/matches/"]').click();
    await B.page.goto(A.page.url());
    const row = C.page.getByTestId("request-row").filter({ hasText: /Salmiya|سالمية|Hawalli/ });
    await row.first().getByTestId("confirm-request").click();
    await expect.soft(A.page.getByTestId("match-status")).toHaveAttribute("data-status", "confirmed", { timeout: 8_000 });
    await expect.soft(B.page.getByTestId("match-status")).toHaveAttribute("data-status", "confirmed", { timeout: 8_000 });
    await shot(A.page, "7-confirmed-ar");
    done("7 play flow live in A/B/C");
  });

  // ── 8. Owner Console ──────────────────────────────────────────────────────
  await test.step("8: owner calendar drag → phone booking, deals, analytics", async () => {
    const pitches = (await (await C.ctx.request.get("/api/owner/pitches")).json()) as { id: string; name: string }[];
    const pid = pitches.find((p) => p.name === "Night Turf Arena 3")!.id;
    await C.page.goto(`/owner/pitches/${pid}/calendar`);
    const cal = C.page.getByTestId("owner-calendar");
    await expect(cal).toBeVisible({ timeout: 20_000 });
    for (const k of ["requested", "confirmed", "block"]) expect.soft(await cal.locator(`[data-kind="${k}"]`).count(), `calendar shows ${k}`).toBeGreaterThan(0);
    // the weekly booking (Tuesday league) is on Cage B
    await C.page.getByRole("tab").filter({ hasText: "Cage B" }).click();
    await expect.soft(cal.locator(`[data-kind="recurring"]`).first()).toBeVisible({ timeout: 10_000 });
    await C.page.getByRole("tab").filter({ hasText: "Cage A" }).click();
    const free = cal.locator('[role="gridcell"][data-kind="free"]:not([data-past])').last();
    const s = (await free.getAttribute("data-start"))!;
    await free.hover();
    await C.page.mouse.down();
    await C.page.mouse.up();
    await C.page.getByRole("dialog").getByTestId("create-block").click();
    await expect.soft(cal.locator(`[data-start="${s}"]`)).toHaveAttribute("data-kind", "block", { timeout: 10_000 });
    await shot(C.page, "8-calendar-ar");
    await C.page.goto(`/owner/pitches/${pid}/deals`);
    await expect.soft(C.page.locator("main")).toContainText(/%/, { timeout: 15_000 });
    await C.page.goto(`/owner/pitches/${pid}/analytics`);
    const an = C.page.getByTestId("owner-analytics");
    await expect(an).toBeVisible({ timeout: 20_000 });
    await expect.soft(an.getByTestId("heatmap")).toBeVisible();
    expect.soft(latinDigits(await an.innerText())).toMatch(/\d+\.\d{3}/); // KWD revenue, 3 decimals
    await shot(C.page, "8-analytics-ar");
    done("8 owner calendar + deals + analytics");
  });

  // ── 9. Wrap: locales ──────────────────────────────────────────────────────
  await test.step("9: switch locale live en → tr → ar", async () => {
    await D.goto("/live?view=list");
    for (const l of ["tr", "ar", "en"] as const) {
      await D.getByTestId("locale-switcher").click();
      await D.getByTestId(`locale-${l}`).click();
      await expect.soft(D.locator("html")).toHaveAttribute("lang", l);
      await expect.soft(D.locator("html")).toHaveAttribute("dir", l === "ar" ? "rtl" : "ltr");
    }
    done("9 locales en/tr/ar");
  });

  // ── budget + console errors ───────────────────────────────────────────────
  const budgetAfter = (await (await D.request.get("/api/dev/budget")).json()) as Budget;
  console.log("budget before", JSON.stringify(budgetBefore));
  console.log("budget after ", JSON.stringify(budgetAfter));
  const errors = { D: errD, A: A.errors, B: B.errors, C: C.errors };
  const count = Object.values(errors).reduce((n, e) => n + e.length, 0);
  console.log(`console errors: ${count}`, JSON.stringify(errors, null, 1));
  console.log(summary.join("\n"));
  expect.soft(count).toBe(0);
  await Promise.all([A.ctx.close(), B.ctx.close(), C.ctx.close(), D_ctx.close()]);
});
