import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 7 acceptance (PLAN §16): admin starts a historical replay from the Dev Panel → globe shows ≥ 5 dots →
 * a goal triggers the glow and a toast within 2 s of the event → a fixture opens from the list → drawer tabs.
 * Palette fly-to: the palette's fixture results depend on the search index (graph workstream), so the registered
 * `flyToFixture` handler is exercised directly through the dev/test hook `window.__pwGlobe`.
 *
 * Needs the live stack (api, realtime, ingest, notify) + web with VITE_DEV_TOOLS=true and a dev/test build.
 * Env: E2E_BASE_URL, E2E_ADMIN_EMAIL (default admin@demo.local), E2E_ADMIN_PASSWORD (default $DEMO_PASSWORD).
 */
const ADMIN = process.env.E2E_ADMIN_EMAIL ?? "admin@demo.local";
const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? process.env.DEMO_PASSWORD ?? "demo-pass-2026";

declare global {
  interface Window {
    __pwGlobe?: {
      dots: number;
      height: number;
      glowsStarted: number;
      lastGlow: { fixtureId: string; at: number } | null;
      glowLog: { fixtureId: string; at: number }[];
      flyToFixture: (id: string) => void;
    };
  }
}

type GoalSeen = { fixtureId: string; occurredAt: number; receivedAt: number; label: string };

async function login(page: Page) {
  const r = await page.request.post("/api/auth/login", { data: { email: ADMIN, password: PASSWORD } });
  expect(r.ok(), `login ${ADMIN}`).toBeTruthy();
}

test.describe.configure({ timeout: 240_000 });

test("live: replay → globe dots → goal glow + toast → drawer tabs → fly-to", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    try {
      localStorage.setItem("pw.locale", "en");
      localStorage.setItem("pw.live.view", "globe");
    } catch {
      /* ignore */
    }
    // record when toasts appear (MutationObserver) for the latency check
    const w = window as unknown as { __e2eToasts: { at: number; text: string }[] };
    w.__e2eToasts = [];
    new MutationObserver((muts) => {
      for (const m of muts)
        for (const n of m.addedNodes)
          if (n instanceof HTMLElement) {
            const els = n.matches('[data-testid="toast"]')
              ? [n]
              : [...n.querySelectorAll<HTMLElement>('[data-testid="toast"]')];
            for (const el of els) w.__e2eToasts.push({ at: Date.now(), text: el.innerText });
          }
    }).observe(document, { childList: true, subtree: true });
  });
  await login(page);
  await page.goto("/live?view=globe");
  await expect(page.getByTestId("globe")).toBeVisible({ timeout: 60_000 });

  // ── an independent socket records goal events (event time = envelope.occurredAt); opened before the replay starts ──
  await page.evaluate(() => {
    const w = window as unknown as { __e2eGoals: GoalSeen[]; __e2eWs: Record<string, number> };
    w.__e2eGoals = [];
    w.__e2eWs = {};
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ op: "sub", room: "live" }));
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data)) as {
        op: string;
        envelope?: { type: string; occurredAt: string; payload: Record<string, unknown> };
      };
      const k = m.envelope?.type ?? m.op;
      w.__e2eWs[k] = (w.__e2eWs[k] ?? 0) + 1;
      if (m.op !== "event" || m.envelope?.type !== "goal.scored") return;
      const p = m.envelope.payload;
      w.__e2eGoals.push({
        fixtureId: String(p.fixtureId),
        occurredAt: Date.parse(m.envelope.occurredAt),
        receivedAt: Date.now(),
        label: `${String(p.homeShort)} ${String(p.homeGoals)}–${String(p.awayGoals)} ${String(p.awayShort)}`,
      });
    };
  });

  // ── start a historical replay at 60× from the Dev Panel ───────────────────
  await page.getByTestId("account-menu").click();
  await page.getByTestId("menu-dev").click();
  await expect(page.getByTestId("dev-panel")).toBeVisible();
  await expect(page.getByTestId("dev-budget")).toBeVisible();
  await page.getByTestId("dev-speed-60").click();
  await page.getByTestId("dev-replay-start").click();
  await expect(page.getByTestId("dev-replay-running")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  // REPLAY badge is always visible on the globe while replay fixtures are shown
  await expect(page.getByTestId("globe-replay-badge")).toBeVisible({ timeout: 15_000 });

  // ── globe shows ≥ 5 dots ──────────────────────────────────────────────────
  await page.waitForFunction(() => (window.__pwGlobe?.dots ?? 0) >= 5, null, { timeout: 60_000 });
  const dots = await page.evaluate(() => window.__pwGlobe!.dots);
  expect(dots).toBeGreaterThanOrEqual(5);

  const goal = await page
    .waitForFunction(() => (window as unknown as { __e2eGoals: GoalSeen[] }).__e2eGoals[0] ?? null, null, {
      timeout: 120_000,
      polling: 100,
    })
    .then((h) => h.jsonValue() as Promise<GoalSeen>)
    .catch(async (e: unknown) => {
      console.log(
        "socket messages",
        await page.evaluate(() => (window as unknown as { __e2eWs: unknown }).__e2eWs),
      );
      throw e;
    });

  // glow for that fixture
  const glowAt = await page
    .waitForFunction(
      (g) =>
        window.__pwGlobe?.glowLog.find((l) => l.fixtureId === g.fixtureId && l.at >= g.occurredAt - 50)?.at ??
        null,
      goal,
      { timeout: 5_000, polling: 50 },
    )
    .then((h) => h.jsonValue() as Promise<number>);
  // toast for the same score
  await page.waitForFunction(
    (label) =>
      (window as unknown as { __e2eToasts: { text: string }[] }).__e2eToasts.some((t) =>
        t.text.includes(label),
      ),
    goal.label,
    { timeout: 5_000, polling: 50 },
  );
  const toastAt = await page.evaluate(
    (label) =>
      (window as unknown as { __e2eToasts: { at: number; text: string }[] }).__e2eToasts.find((t) =>
        t.text.includes(label),
      )!.at,
    goal.label,
  );
  const glowLatency = glowAt - goal.occurredAt;
  const toastLatency = toastAt - goal.occurredAt;
  console.log(
    `goal ${goal.label}: glow +${glowLatency} ms, toast +${toastLatency} ms after occurredAt (socket +${goal.receivedAt - goal.occurredAt} ms)`,
  );
  expect(toastLatency).toBeLessThan(2_000);
  expect(glowLatency).toBeLessThan(2_000);

  // ── open a fixture from the list → drawer tabs ────────────────────────────
  await page.getByTestId("view-list").click();
  const row = page.getByTestId("live-row").first();
  await expect(row).toBeVisible();
  await row.click();
  const drawer = page.getByTestId("match-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId("replay-badge").first()).toBeVisible();
  await expect(drawer.getByTestId("tab-overview")).toBeVisible();
  await expect(drawer.getByTestId("timeline").or(drawer.getByText("No events yet"))).toBeVisible();
  await drawer.getByTestId("tab-stats").click();
  await expect(drawer.getByTestId("stats").or(drawer.getByText("No statistics yet"))).toBeVisible();
  await drawer.getByTestId("tab-lineups").click();
  await expect(drawer.getByTestId("lineups")).toBeVisible();
  await drawer.getByTestId("tab-pulse").click();
  await expect(drawer.getByTestId("pulse")).toBeVisible();
  await expect(drawer.getByTestId("pulse-approx")).toHaveText("Approximate");
  await drawer.getByTestId("drawer-close").click();
  await expect(drawer).toBeHidden();

  // ── palette fly-to handler (registered while the globe is mounted) ────────
  await page.getByTestId("view-globe").click();
  await page.waitForFunction(() => !!window.__pwGlobe, null, { timeout: 60_000 });
  await page.evaluate((id) => window.__pwGlobe!.flyToFixture(id), goal.fixtureId);
  await expect(page).toHaveURL(new RegExp(`fixture=${goal.fixtureId}`), { timeout: 10_000 });
  await expect(page.getByTestId("match-drawer")).toBeVisible();
  const h = await page.evaluate(() => window.__pwGlobe!.height);
  expect(h).toBeLessThan(5_000);

  expect(errors).toEqual([]);
});

test("globe: Kuwait quick-jump selects the country; context loss falls back to the list", async ({
  page,
}) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("pw.locale", "en");
      localStorage.setItem("pw.live.view", "globe");
    } catch {
      /* ignore */
    }
  });
  await page.goto("/live?view=globe");
  await expect(page.getByTestId("globe")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("jump-kuwaitCity").click();
  await expect(page.getByTestId("globe-country")).toContainText("Kuwait");
  await page.waitForFunction(() => (window.__pwGlobe?.height ?? 1e9) < 1_000_000, null, { timeout: 15_000 });

  // simulate a lost WebGL context → list fallback with retry, the page stays alive
  await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="globe"] canvas');
    const gl = c?.getContext("webgl2") ?? c?.getContext("webgl");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  });
  await expect(page.getByTestId("globe-fallback")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("live-list").or(page.getByText("No matches right now"))).toBeVisible();
  await page.getByTestId("globe-fallback").getByRole("button").click();
  await expect(page.getByTestId("globe")).toBeVisible({ timeout: 30_000 });
});
