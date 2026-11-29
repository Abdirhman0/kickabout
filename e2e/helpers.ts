import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";

/** Shared helpers for the §17 E2E specs (run against the Docker stack behind Caddy). */
export const PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? process.env.DEMO_PASSWORD ?? "demo-pass-2026";
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const ACCOUNTS = {
  admin: process.env.E2E_ADMIN_EMAIL ?? "admin@demo.local",
  salmiya: "leader.salmiya@demo.local",
  hawalli: "leader.hawalli@demo.local",
  jabriya: "leader.jabriya@demo.local",
  ownerKw: "owner.kuwait@demo.local",
} as const;

/** Re-create the demo world (idempotent, ~5 s). Invalidates every demo session, so call it before logging in. */
export function reseed(): void {
  if (process.env.E2E_SKIP_SEED === "1") return;
  execSync("pnpm db:seed", { cwd: ROOT, stdio: "pipe", timeout: 120_000 });
}

/**
 * Log in through the API (the session cookie lands in the request's browser context). Auth is rate-limited to 10/min
 * per IP, so a 429 waits for the window instead of failing the suite.
 */
export async function login(req: APIRequestContext, email: string): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await req.post("/api/auth/login", { data: { email, password: PASSWORD } });
    if (r.ok()) return;
    if (r.status() !== 429) expect(r.ok(), `login ${email}: ${r.status()} ${await r.text()}`).toBeTruthy();
    const wait = Number(r.headers()["retry-after"] ?? "15");
    await new Promise((res) => setTimeout(res, Math.min(65, Math.max(2, wait)) * 1000));
  }
  throw new Error(`login ${email}: still rate-limited`);
}

/** First-run flags so specs land on the page they open (welcome flow + coach marks already done). */
export const ONBOARDED: Record<string, string> = { "pw.onboarded": "1", "pw.coach.nav": "1" };

/** Locale + optional live view preset before any app script runs (welcome flow marked done). */
export async function presetLocale(ctx: BrowserContext | Page, locale: "en" | "tr" | "ar", extra: Record<string, string> = {}) {
  await ctx.addInitScript(
    ([l, e]) => {
      try {
        localStorage.setItem("pw.locale", l);
        localStorage.setItem("pw.onboarded", "1");
        localStorage.setItem("pw.coach.nav", "1");
        for (const [k, v] of Object.entries(e)) localStorage.setItem(k, v);
      } catch {
        /* ignore */
      }
    },
    [locale, extra] as const,
  );
}

/** Records every realtime frame the app's own socket receives (to prove a UI change came over the WebSocket). */
export async function recordSocket(ctx: BrowserContext | Page) {
  await ctx.addInitScript(() => {
    const w = window as unknown as { __wsLog: { at: number; op: string; type?: string; kind?: string }[] };
    w.__wsLog = [];
    const Orig = window.WebSocket;
    class Recording extends Orig {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        this.addEventListener("message", (ev) => {
          try {
            const m = JSON.parse(String(ev.data)) as { op: string; envelope?: { type: string; payload?: { kind?: string } } };
            w.__wsLog.push({ at: Date.now(), op: m.op, type: m.envelope?.type, kind: m.envelope?.payload?.kind });
          } catch {
            /* ignore */
          }
        });
      }
    }
    window.WebSocket = Recording as typeof WebSocket;
  });
}

export type WsEntry = { at: number; op: string; type?: string; kind?: string };
export const wsLog = (page: Page) => page.evaluate(() => (window as unknown as { __wsLog: WsEntry[] }).__wsLog);

/** Collects uncaught page errors and console errors for the "no console errors" acceptance. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  return errors;
}

/** A fresh context logged in as `email` with the given UI locale. */
export async function userContext(browser: Browser, email: string, locale: "en" | "tr" | "ar" = "en") {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await presetLocale(ctx, locale);
  await recordSocket(ctx);
  await login(ctx.request, email);
  const page = await ctx.newPage();
  const errors = collectErrors(page);
  return { ctx, page, errors };
}

/** Starts the 2016-02-06 historical replay (admin) and waits until its fixtures are in play. */
export async function startReplay(req: APIRequestContext, speed = 6): Promise<{ runId: string; fixtures: LiveFixture[] }> {
  const r = await req.post("/api/dev/replay/historical", { data: { date: "2016-02-06", speed } });
  expect(r.status(), await r.text()).toBe(201);
  const { runId } = (await r.json()) as { runId: string };
  let live: LiveFixture[] = [];
  await expect
    .poll(
      async () => {
        const all = (await (await req.get("/api/fixtures/live")).json()) as LiveFixture[];
        live = all.filter((f) => f.replayRunId === runId && ["1H", "2H", "HT", "LIVE", "ET"].includes(f.status));
        return live.length;
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBeGreaterThanOrEqual(5);
  return { runId, fixtures: live };
}
export type LiveFixture = { id: string; status: string; replayRunId: string | null; home: { name: string }; away: { name: string } };

/** Translation strings straight from the locale files (tests assert on what users read). */
export function strings(locale: "en" | "tr" | "ar", ns: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(ROOT, "packages/i18n/locales", locale, `${ns}.json`), "utf8")) as Record<string, unknown>;
}

/** Arabic-Indic digits / separators → ASCII so amounts can be checked in any locale. */
export const latinDigits = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");
