/**
 * `pnpm probe:providers` (Phase 3): ≤ 4 manual-pool calls — /status, /fixtures?live=all, one /fixtures?ids=, one /fixtures?date=today.
 * Without APIFOOTBALL_KEY it makes ZERO calls and records the documented fallbacks.
 * Output: docs/PROBE_PROVIDERS.md (committed) + stdout.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDb } from "@pw/db";
import { createRedis, repoRoot } from "@pw/runtime";
import { parseAfFixtures } from "./adapters/apifootball.ts";
import { createProviders, DEFAULT_TRACKED_LEAGUE_IDS, providerConfigFromEnv } from "./index.ts";
import { ProviderError } from "./budget/client.ts";

type Finding = { item: string; result: string };

async function main() {
  const cfg = providerConfigFromEnv();
  const findings: Finding[] = [];
  let calls = 0;
  const now = new Date().toISOString();
  let recommendation = { primary: "apifootball", tracked: DEFAULT_TRACKED_LEAGUE_IDS };

  if (!cfg.keys.apifootball) {
    findings.push(
      { item: "APIFOOTBALL_KEY", result: "missing — probe made 0 calls (API-Football answers 403 without a key)" },
      { item: "FOOTBALLDATA_KEY", result: cfg.keys.footballdata ? "present (not probed: primary unresolved)" : "missing" },
      { item: "Rate-limit header names (VERIFY)", result: "UNRESOLVED → fallback: read `x-ratelimit-requests-remaining` (daily) per API-Football docs; ledger stays authoritative when absent" },
      { item: "Free-plan season access (VERIFY)", result: "UNRESOLVED → fallback: historical replay uses the offline StatsBomb bundle (data/seed/historical/2016-02-06), zero provider calls" },
      { item: "`ids` max (VERIFY)", result: "UNRESOLVED → fallback: 20 per call (documented maximum)" },
      { item: "Live data current? (VERIFY)", result: "UNRESOLVED → fallback: PRIMARY_PROVIDER=apifootball; football-data adapter available behind the same interface" },
    );
  } else {
    const { db, close } = createDb();
    const redis = createRedis();
    try {
      const p = createProviders({ db, redis, config: cfg });
      const af = p.apifootball;
      const st = await af.status({ pool: "manual" });
      calls++;
      findings.push({ item: "/status", result: `HTTP ${st.status}; headers: ${Object.keys(st.headers).join(", ") || "none"}; body.response=${JSON.stringify((st.body as { response?: unknown })?.response ?? null).slice(0, 300)}` });
      const live = await p.client.call("apifootball", "manual", "/fixtures", { live: "all" });
      calls++;
      const liveFx = parseAfFixtures(live.body);
      findings.push({ item: "/fixtures?live=all", result: `HTTP ${live.status}; ${liveFx.length} live fixtures; errors=${JSON.stringify((live.body as { errors?: unknown })?.errors ?? null)}` });
      const today = now.slice(0, 10);
      const day = await p.client.call("apifootball", "manual", "/fixtures", { date: today });
      calls++;
      const dayFx = parseAfFixtures(day.body);
      const tracked = new Set(dayFx.map((f) => f.league.afId).filter((x): x is number => x !== null));
      recommendation = { primary: "apifootball", tracked: DEFAULT_TRACKED_LEAGUE_IDS.filter((id) => tracked.has(id) || tracked.size === 0) };
      findings.push({ item: "/fixtures?date=today", result: `HTTP ${day.status}; ${dayFx.length} fixtures; errors=${JSON.stringify((day.body as { errors?: unknown })?.errors ?? null)}` });
      const ids = (liveFx.length ? liveFx : dayFx).slice(0, 20).map((f) => f.id);
      if (ids.length) {
        const det = await p.client.call("apifootball", "manual", "/fixtures", { ids: ids.join("-") });
        calls++;
        const n = parseAfFixtures(det.body).length;
        findings.push({ item: "/fixtures?ids=", result: `HTTP ${det.status}; requested ${ids.length}, got ${n} → ids max ≥ ${n}; errors=${JSON.stringify((det.body as { errors?: unknown })?.errors ?? null)}` });
      }
      if (liveFx.length) {
        const lag = liveFx.map((f) => f.elapsed ?? 0);
        findings.push({ item: "Live data current?", result: `elapsed values ${lag.join(",")} — compare with a reference clock manually` });
      }
    } catch (e) {
      findings.push({ item: "error", result: e instanceof ProviderError ? `${e.code}: ${e.message}` : String(e) });
    } finally {
      redis.disconnect();
      await close();
    }
  }

  const md = [
    "# Provider probe (Phase 3)",
    "",
    `Run: ${now} · calls made: **${calls}** (manual pool, max 4)`,
    "",
    "| Item | Result |",
    "|---|---|",
    ...findings.map((f) => `| ${f.item} | ${f.result.replace(/\|/g, "\\|")} |`),
    "",
    `Recommendation: \`PRIMARY_PROVIDER=${recommendation.primary}\`, \`TRACKED_LEAGUE_IDS=${recommendation.tracked.join(",")}\``,
    "",
  ].join("\n");
  writeFileSync(join(repoRoot(), "docs", "PROBE_PROVIDERS.md"), md);
  console.log(md);
}

await main();
