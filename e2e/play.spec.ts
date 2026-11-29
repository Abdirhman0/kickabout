import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { ACCOUNTS, latinDigits, reseed, strings, userContext, wsLog } from "./helpers.ts";

/**
 * §17 "challenge → confirm realtime" (DEMO_SCRIPT step 7) with four browser contexts against the real WebSocket path
 * (Caddy → 2× realtime → user rooms):
 *   A = leader.salmiya (Arabic, mirrored UI) · B = leader.hawalli · C = owner.kuwait · D = leader.jabriya
 * A toggles availability → B's going/needed meter updates live; A challenges Hawalli Harbour at Night Turf Arena 3 on a
 * free slot (KWD, 3 decimals); B sees it live and accepts → both show *Awaiting pitch*; D, holding a stale view of the
 * same slot, gets SLOT_TAKEN; C sees the request without reload and confirms → A's and B's match pages flip to
 * *Confirmed* without reload, each having received the `play.changed` frame over its socket.
 */
test.describe.configure({ timeout: 240_000, mode: "serial" });

const PITCH = "Night Turf Arena 3";
type Slot = { startAt: string; localTime: string; localDate: string; status: string; priceMinor: number; currency: string };
type Avail = { fields: { field: { id: string; name: string }; days: { date: string; slots: Slot[] }[] }[] };

test.beforeAll(() => reseed());

/** Until the next `play.changed` frame after `since` reaches this page's own socket. */
async function waitPlayChanged(page: Page, since: number, timeout = 10_000) {
  await expect
    .poll(async () => (await wsLog(page)).some((m) => m.op === "event" && m.type === "play.changed" && m.at >= since), { timeout, intervals: [100] })
    .toBe(true);
}

async function nightTurf(req: APIRequestContext) {
  const r = await req.get("/api/pitches?lat=29.338&lng=48.052&radiusKm=25");
  expect(r.ok()).toBeTruthy();
  const p = ((await r.json()) as { id: string; name: string }[]).find((x) => x.name === PITCH);
  expect(p, PITCH).toBeTruthy();
  return p!.id;
}

/** Text of a meter for one side, e.g. "SLF 3/5" → { going: 3, needed: 5 }. */
async function meter(card: Locator, code: string) {
  const m = card.getByTestId("availability-meter").filter({ hasText: code });
  const txt = latinDigits(await m.locator(".font-mono").first().innerText());
  const [going, needed] = txt.split("/").map(Number) as [number, number];
  return { going, needed };
}

test("challenge → accept → owner confirm, live in every window (WebSocket); availability; SLOT_TAKEN; KWD; RTL", async ({ browser }) => {
  const arPlay = strings("ar", "play") as { errors: Record<string, string>; pages: Record<string, string> };
  const arCommon = strings("ar", "common") as { actions: Record<string, string> };
  const enPlay = strings("en", "play") as { errors: Record<string, string> };

  const A = await userContext(browser, ACCOUNTS.salmiya, "ar");
  const B = await userContext(browser, ACCOUNTS.hawalli, "en");
  const C = await userContext(browser, ACCOUNTS.ownerKw, "en");
  const D = await userContext(browser, ACCOUNTS.jabriya, "en");
  try {
    const pitchId = await nightTurf(A.ctx.request);

    // ── dashboards open (A in Arabic, mirrored) ─────────────────────────────
    await A.page.goto("/play");
    await B.page.goto("/play");
    await expect(A.page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(A.page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(A.page.getByRole("heading", { name: arPlay.pages.PlayHomePage })).toBeVisible();
    await expect(A.page.getByTestId("new-challenge")).toBeVisible({ timeout: 20_000 });
    await expect(B.page.getByTestId("new-challenge")).toBeVisible({ timeout: 20_000 });

    // ── availability toggle in A → B's meter updates live ──────────────────
    const cardOf = (p: Page) => p.getByTestId("match-card").filter({ hasText: "Salmiya Lights FC" }).filter({ hasText: "Hawalli Harbour" }).filter({ has: p.getByTestId("im-in") });
    await expect(cardOf(A.page)).toHaveCount(1, { timeout: 15_000 });
    await expect(cardOf(B.page)).toHaveCount(1);
    const before = await meter(cardOf(B.page), "SLF");
    const goingNow = await A.ctx.request
      .get(`/api/am/me`)
      .then((r) => r.json() as Promise<{ matches: { id: string; myStatus: string | null; home: { shortCode: string }; away: { shortCode: string }; status: string }[] }>)
      .then((d) => d.matches.find((m) => m.home.shortCode === "SLF" && m.away.shortCode === "HWH" && m.status === "confirmed")?.myStatus === "going");
    const tAvail = Date.now();
    await cardOf(A.page).getByTestId(goingNow ? "not-going" : "im-in").click();
    const expected = before.going + (goingNow ? -1 : 1);
    await expect.poll(async () => (await meter(cardOf(B.page), "SLF")).going, { timeout: 8_000, intervals: [100] }).toBe(expected);
    await waitPlayChanged(B.page, tAvail);
    await expect.poll(async () => (await meter(cardOf(A.page), "SLF")).going, { timeout: 8_000, intervals: [100] }).toBe(expected);

    // ── pick a free slot (first field, 2–5 days ahead, randomised so re-runs don't collide) ──
    const av = (await (await A.ctx.request.get(`/api/pitches/${pitchId}/availability?days=7`)).json()) as Avail;
    const field = av.fields[0]!;
    const free = field.days.slice(2, 6).flatMap((d) => d.slots.filter((s) => s.status === "free"));
    expect(free.length).toBeGreaterThan(0);
    const slot = free[Math.floor(Math.random() * free.length)]!;
    expect(slot.currency).toBe("KWD");

    // ── C: owner inbox open before anything happens ────────────────────────
    await C.page.goto(`/owner/pitches/${pitchId}/requests`);
    await expect(C.page.getByTestId("requests-inbox")).toBeAttached({ timeout: 20_000 });
    const reqRow = C.page.getByTestId("request-row").filter({ hasText: slot.localTime }).filter({ hasText: /Salmiya Lights FC|Hawalli Harbour/ });
    await expect(reqRow).toHaveCount(0);

    // ── D: stale view of the same slot (selected before it is taken) ───────
    await D.page.goto(`/play/pitches/${pitchId}`);
    await D.page.locator(`[data-testid="slot-grid"] [data-start="${slot.startAt}"]`).click({ timeout: 20_000 });
    await expect(D.page.getByTestId("request-reservation")).toBeVisible();

    // ── A: Nearby teams → Challenge Hawalli Harbour → pitch → slot → send ─
    await A.page.goto("/play/teams/nearby");
    const hawalli = A.page.getByTestId("nearby-list").locator("li").filter({ hasText: "Hawalli Harbour" });
    await hawalli.getByTestId("challenge-button").click({ timeout: 20_000 });
    const composer = A.page.getByRole("dialog");
    await composer.getByRole("button").filter({ hasText: PITCH }).click({ timeout: 15_000 });
    const slotBtn = composer.locator(`[data-testid="slot-grid"] [data-start="${slot.startAt}"]`);
    await expect(slotBtn).toBeEnabled({ timeout: 15_000 });
    // KWD has 3 decimals (ISO 4217 exponent), in Arabic-Indic or Latin digits
    expect(latinDigits(await slotBtn.innerText())).toMatch(/\d+\.\d{3}\b/);
    await slotBtn.click();
    await composer.getByRole("button", { name: arCommon.actions.next, exact: true }).click();
    const summary = latinDigits(await composer.innerText());
    expect(summary).toMatch(/\d+\.\d{3}/);
    expect(summary).toContain(PITCH);
    const tSend = Date.now();
    await composer.getByTestId("send-challenge").click();
    await expect(composer).toBeHidden();
    await expect(A.page).toHaveURL(/\/play$/);
    await expect(A.page.getByTestId("outgoing-challenge").filter({ hasText: "Hawalli Harbour" }).filter({ hasText: slot.localTime })).toBeVisible();

    // ── B: incoming challenge arrives without reload → Accept ──────────────
    const incoming = B.page.getByTestId("incoming-challenge").filter({ hasText: "Salmiya Lights FC" }).filter({ hasText: slot.localTime });
    await expect(incoming).toBeVisible({ timeout: 10_000 });
    await waitPlayChanged(B.page, tSend);
    const tAccept = Date.now();
    await incoming.getByTestId("accept-challenge").click();
    const awaiting = (p: Page) => p.getByTestId("match-card").and(p.locator('[data-status="awaiting_pitch"]')).filter({ hasText: PITCH }).filter({ hasText: slot.localTime });
    await expect(awaiting(B.page)).toHaveCount(1, { timeout: 10_000 });
    await expect(awaiting(A.page)).toHaveCount(1, { timeout: 10_000 });
    await waitPlayChanged(A.page, tAccept);

    // ── C: the request appears in the owner inbox without reload ───────────
    await expect(reqRow).toHaveCount(1, { timeout: 10_000 });
    await waitPlayChanged(C.page, tAccept);
    expect(latinDigits(await reqRow.innerText())).toMatch(/KWD|د\.ك|\d+\.\d{3}/);
    expect(latinDigits(await reqRow.innerText())).toMatch(/\d+\.\d{3}/);

    // ── D: double booking of the now-requested slot → SLOT_TAKEN ───────────
    await D.page.getByTestId("request-reservation").click();
    await expect(D.page.getByTestId("toast").filter({ hasText: enPlay.errors.SLOT_TAKEN! })).toBeVisible({ timeout: 10_000 });

    // ── A and B open the match page (client-side navigation) ───────────────
    for (const p of [A.page, B.page]) {
      await awaiting(p).locator('a[href*="/play/matches/"]').click();
      await expect(p.getByTestId("match-status")).toHaveAttribute("data-status", "awaiting_pitch");
    }
    const urlA = A.page.url();
    expect(B.page.url()).toBe(urlA);
    // Arabic match page is mirrored: home team (first in DOM) sits to the right of the away team
    const sides = A.page.getByTestId("match-status").locator(":scope > div");
    const homeBox = (await sides.first().boundingBox())!;
    const awayBox = (await sides.last().boundingBox())!;
    expect(homeBox.x).toBeGreaterThan(awayBox.x);

    // ── C confirms → A and B flip to Confirmed without reload ──────────────
    const navCount = { A: 0, B: 0 };
    A.page.on("framenavigated", (f) => f === A.page.mainFrame() && navCount.A++);
    B.page.on("framenavigated", (f) => f === B.page.mainFrame() && navCount.B++);
    const tConfirm = Date.now();
    await reqRow.getByTestId("confirm-request").click();
    const flipped: Record<string, number> = {};
    await Promise.all(
      (["A", "B"] as const).map(async (k) => {
        const p = k === "A" ? A.page : B.page;
        await expect(p.getByTestId("match-status")).toHaveAttribute("data-status", "confirmed", { timeout: 8_000 });
        flipped[k] = Date.now() - tConfirm;
        await waitPlayChanged(p, tConfirm, 2_000);
      }),
    );
    console.log(`confirm → Confirmed: A +${flipped.A} ms, B +${flipped.B} ms (polling interval is 20 s)`);
    // well inside the 20 s polling interval for both windows ⇒ delivered by the WebSocket push
    expect(Math.max(flipped.A!, flipped.B!)).toBeLessThan(5_000);
    expect(navCount).toEqual({ A: 0, B: 0 });
    expect(A.page.url()).toBe(urlA);
    await expect(reqRow).toHaveCount(0, { timeout: 10_000 }); // left the "requested" tab
    await expect(A.page.getByText(arPlay.errors.SLOT_TAKEN!)).toHaveCount(0);

    for (const [k, w] of Object.entries({ A, B, C })) expect(w.errors, `console errors in ${k}`).toEqual([]);
    // D's only console entry is the network log of the deliberately provoked 409 SLOT_TAKEN
    expect(D.errors.filter((e) => !/status of 409 \(Conflict\)/.test(e)), "console errors in D").toEqual([]);
    expect(D.errors.length).toBeLessThanOrEqual(1);
  } finally {
    await Promise.all([A.ctx.close(), B.ctx.close(), C.ctx.close(), D.ctx.close()]);
  }
});
