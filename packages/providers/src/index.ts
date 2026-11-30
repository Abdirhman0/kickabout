// Provider adapters + BudgetedClient (§8.1). HTTP to providers lives ONLY in src/http/.
import type { Db } from "@pw/db";
import type { Redis } from "ioredis";
import { ApiFootballProvider } from "./adapters/apifootball.ts";
import { FootballDataProvider } from "./adapters/footballdata.ts";
import { BudgetedClient } from "./budget/client.ts";
import { budgetConfigFromEnv } from "./budget/ledger.ts";
import type { FetchLike } from "./http/hosts.ts";
import type { LiveProvider } from "./types.ts";
import { EspnSource } from "./adapters/espn.ts";
import { TheSportsDbSource } from "./adapters/thesportsdb.ts";
import { OpenClient, type OpenClientOptions } from "./open/client.ts";
import { competitionsFromEnv, type TrackedCompetition } from "./open/competitions.ts";

export * from "./types.ts";
export * from "./budget/ledger.ts";
export * from "./budget/token-bucket.ts";
export * from "./budget/client.ts";
export * from "./adapters/apifootball.ts";
export * from "./adapters/footballdata.ts";
export * from "./historical.ts";
export * from "./devstatus.ts";
export * from "./replay-runs.ts";
export * from "./http/openmeteo.ts";
export * from "./http/aladhan.ts";
export { localDate, roundCoord, tzOffsetMs, zonedToUtc, type KeylessClientOpts } from "./http/cached.ts";
export * from "./adapters/espn.ts";
export * from "./adapters/thesportsdb.ts";
export * from "./open/client.ts";
export * from "./open/competitions.ts";
export * from "./open/freshness.ts";
export { fetchMedia, isPlaceholderLogo, type FetchLike, type OpenSourceName, type ProviderName } from "./http/hosts.ts";

/**
 * Recommended tracked leagues (API-Football league ids, from the plan's list — VERIFY coverage once a key exists):
 * 39 Premier League · 140 La Liga · 135 Serie A · 78 Bundesliga · 61 Ligue 1 · 203 Süper Lig · 307 Saudi Pro League ·
 * 330 Kuwait Premier League · 2 UEFA Champions League · 3 UEFA Europa League · 13 CONMEBOL Libertadores · 253 MLS.
 */
export const DEFAULT_TRACKED_LEAGUE_IDS = [39, 140, 135, 78, 61, 203, 307, 330, 2, 3, 13, 253];
/** Lower = more important (priority set ordering, §6.3). */
export const LEAGUE_TIER_RANK: Record<number, number> = { 2: 1, 39: 1, 140: 1, 135: 1, 78: 1, 61: 1, 3: 2, 13: 2, 203: 2, 307: 2, 253: 3, 330: 3 };

export type ProviderConfig = {
  primary: "apifootball" | "footballdata";
  keys: { apifootball?: string; footballdata?: string };
  trackedLeagueIds: number[];
  featuredLeagueIds: number[];
};

export function providerConfigFromEnv(e: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const list = (k: string) => (e[k] ?? "").split(",").map((s) => Number.parseInt(s.trim(), 10)).filter(Number.isFinite);
  const tracked = list("TRACKED_LEAGUE_IDS");
  return {
    primary: e.PRIMARY_PROVIDER === "footballdata" ? "footballdata" : "apifootball",
    keys: { apifootball: e.APIFOOTBALL_KEY || undefined, footballdata: e.FOOTBALLDATA_KEY || undefined },
    trackedLeagueIds: tracked.length ? tracked : DEFAULT_TRACKED_LEAGUE_IDS,
    featuredLeagueIds: list("FEATURED_LEAGUE_IDS").length ? list("FEATURED_LEAGUE_IDS") : [39, 2, 140],
  };
}

export function createProviders(opts: { db: Db; redis: Redis; fetchImpl?: FetchLike; config?: ProviderConfig }) {
  const config = opts.config ?? providerConfigFromEnv();
  const client = new BudgetedClient({ db: opts.db, redis: opts.redis, cfg: budgetConfigFromEnv(), keys: config.keys, fetchImpl: opts.fetchImpl });
  const apifootball = new ApiFootballProvider(client);
  const footballdata = new FootballDataProvider(client);
  const primary: LiveProvider = config.primary === "footballdata" ? footballdata : apifootball;
  return { client, ledger: client.ledger, apifootball, footballdata, primary, config, configured: client.isConfigured(config.primary) };
}
export type Providers = ReturnType<typeof createProviders>;

/** Key-less match sources (v2 Phase C): ESPN scoreboard/summary + TheSportsDB, sharing one polite OpenClient. */
export function createOpenSources(opts: OpenClientOptions & { competitions?: TrackedCompetition[] } = {}) {
  const client = new OpenClient(opts);
  return {
    client,
    espn: new EspnSource(client),
    thesportsdb: new TheSportsDbSource(client),
    competitions: opts.competitions ?? competitionsFromEnv(),
    enabled: process.env.OPEN_SOURCES !== "off",
  };
}
export type OpenSources = ReturnType<typeof createOpenSources>;
