import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approximateGrid, competitionsFromEnv, DEFAULT_COMPETITIONS, mapEspnStatus, mapTsdbStatus, OpenClient, OpenSourceError, parseClock,
  parseEspnScoreboard, parseEspnSummary, parseTsdbEvents, pickTsdbBadge, tsdbShort, type FetchLike,
} from "../src/index.ts";

const DIR = join(import.meta.dirname, "fixtures", "open", "2026-11-29");
const load = (f: string) => JSON.parse(readFileSync(join(DIR, f), "utf8")) as unknown;
const comp = (key: string) => DEFAULT_COMPETITIONS.find((c) => c.key === key)!;

describe("ESPN adapter (recorded 2026-11-29, no network)", () => {
  it("parses a Premier League scoreboard with names, abbreviations, colours and logos", () => {
    const { league, fixtures } = parseEspnScoreboard(load("espn-eng.1.json"), comp("eng.1"));
    expect(league).toMatchObject({ id: "eng.1", name: "Premier League", country: "England", competitionKey: "eng.1", priority: 20 });
    expect(league.logo).toMatch(/leaguelogos\/soccer\/500\/23\.png$/);
    expect(fixtures).toHaveLength(6);
    const derby = fixtures.find((f) => f.id === "401879229")!;
    expect(derby).toMatchObject({
      provider: "espn", status: "FT", homeGoals: 1, awayGoals: 1, statusLong: "Full Time",
      home: { id: "368", name: "Everton", code: "EVE", primaryColor: "#0606FA", secondaryColor: "#FFFFFF" },
      away: { id: "364", name: "Liverpool", code: "LIV" },
      venue: { id: "10318", name: "Hill Dickinson Stadium", city: "Liverpool" },
    });
    expect(derby.home.logo).toMatch(/teamlogos\/soccer\/500\/368\.png$/);
    // goal + own goal (credited to the benefiting team, same convention as API-Football bundle) + card
    const ev = derby.details!.events;
    expect(ev.filter((e) => e.type === "goal").map((e) => [e.minute, e.teamId, e.detail, e.playerName])).toEqual([
      [5, "364", "Normal Goal", "Dominik Szoboszlai"],
      [25, "368", "Own Goal", "Jeremie Frimpong"],
    ]);
    expect(derby.details!.authoritativeTypes).toEqual(["goal", "card"]);
  });

  it("maps every status of the recorded day and parses clocks", () => {
    expect(mapEspnStatus({ type: { name: "STATUS_FIRST_HALF", state: "in" } })).toBe("1H");
    expect(mapEspnStatus({ type: { name: "STATUS_HALFTIME" } })).toBe("HT");
    expect(mapEspnStatus({ type: { name: "STATUS_FINAL_PEN" } })).toBe("PEN");
    expect(mapEspnStatus({ type: { name: "STATUS_UNKNOWN_X", state: "in" }, period: 2 })).toBe("2H");
    expect(mapEspnStatus({ type: { name: "STATUS_POSTPONED" } })).toBe("PST");
    expect(parseClock("90'+4'")).toEqual({ minute: 90, extra: 4 });
    expect(parseClock("67'")).toEqual({ minute: 67, extra: null });
    expect(parseClock("")).toBeNull();
  });

  it("parses a live summary: header score, key events, lineups with approximate grid, stats, head-to-head", () => {
    const d = parseEspnSummary(load("espn-summary-eng.1-401878753.json"), comp("eng.1"), "401878753")!;
    expect(d).toMatchObject({ id: "401878753", status: "1H", home: { name: "Arsenal", code: "ARS" }, away: { name: "Manchester City" }, homeGoals: 1, awayGoals: 1 });
    expect(d.minuteLabel).toBe("45'+1'");
    expect(d.details.lineups).toHaveLength(2);
    const l = d.details.lineups[0]!;
    expect(l.formation).toBe("4-2-3-1");
    const starters = l.players.filter((p) => p.starter);
    expect(starters).toHaveLength(11);
    expect(starters.filter((p) => p.grid === "1:1")).toHaveLength(1);
    expect(new Set(starters.map((p) => p.grid)).size).toBe(11);
    const keys = new Set(d.details.stats.map((s) => s.key));
    for (const k of ["ball_possession", "shots_on_goal", "shots_off_goal", "corner_kicks", "total_passes", "passes_pct"]) expect(keys).toContain(k);
    expect(d.h2h!.length).toBeGreaterThan(0);
    expect(d.h2h![0]!.dateUtc >= d.h2h![d.h2h!.length - 1]!.dateUtc).toBe(true);
  });

  it("parses a finished summary with substitutions (player in / assist out)", () => {
    const d = parseEspnSummary(load("espn-summary-eng.1-401879229.json"), comp("eng.1"), "401879229")!;
    expect(d.status).toBe("FT");
    const sub = d.details.events.find((e) => e.type === "subst")!;
    expect(sub).toMatchObject({ playerName: "Trey Nyoni", assistName: "Rio Ngumoha", detail: "Substitution" });
    const goal = d.details.events.find((e) => e.type === "goal" && e.detail === "Normal Goal")!;
    expect(goal).toMatchObject({ minute: 5, playerName: "Dominik Szoboszlai", assistName: "Florian Wirtz" });
  });

  it("the whole recorded day yields > 100 fixtures across tracked competitions", () => {
    let n = 0;
    let withLogos = 0;
    for (const f of readdirSync(DIR)) {
      const m = /^(espn|tsdb)-(.+)\.json$/.exec(f);
      if (!m || f.includes("summary")) continue;
      const c = comp(m[2]!);
      const list = m[1] === "espn" ? parseEspnScoreboard(load(f), c).fixtures : parseTsdbEvents(load(f), c);
      n += list.length;
      withLogos += list.filter((x) => x.home.logo && x.away.logo).length;
    }
    expect(n).toBeGreaterThan(100);
    expect(withLogos / n).toBeGreaterThan(0.85); // the rest gets the TheSportsDB badge fallback / provider URL
  });

  it("approximate grid falls back to null when the formation does not add up", () => {
    expect(approximateGrid("4-4-2", [{ pos: "G" }])).toEqual([null]);
  });
});

describe("TheSportsDB adapter", () => {
  it("parses Kuwait Premier League events (UTC timestamps without zone)", () => {
    const list = parseTsdbEvents(load("tsdb-kuw.1.json"), comp("kuw.1"));
    expect(list.length).toBeGreaterThan(0);
    const f = list[0]!;
    expect(f.provider).toBe("thesportsdb");
    expect(f.kickoffUtc).toMatch(/Z$/);
    expect(f.league).toMatchObject({ id: "4823", name: "Kuwait Premier League", country: "Kuwait", competitionKey: "kuw.1" });
    expect(f.home.logo).toMatch(/images\/media\/team\/badge/);
    expect(mapTsdbStatus({ strStatus: "Match Finished" })).toBe("FT");
    expect(mapTsdbStatus({ strStatus: "NS", strPostponed: "yes" })).toBe("PST");
    expect(tsdbShort("Al-Nasr SC")).toBe("NAS");
    expect(tsdbShort("Al-Shabab Al Ahmadi")).toBe("SHA");
  });

  it("picks the exact soccer badge from a search response", () => {
    const body = { teams: [{ idTeam: "1", strTeam: "Les Ulis", strSport: "Soccer", strBadge: "b.png", strCountry: "France" }, { idTeam: "2", strTeam: "Les Ulis B", strSport: "Soccer", strBadge: "x.png" }] };
    expect(pickTsdbBadge(body, "Les Ulis", "France")).toEqual({ id: "1", badge: "b.png" });
    expect(pickTsdbBadge({ teams: null }, "X")).toBeNull();
  });

  it("competitions from env: subset + ad-hoc keys", () => {
    expect(competitionsFromEnv({}).length).toBe(DEFAULT_COMPETITIONS.length);
    const c = competitionsFromEnv({ TRACKED_COMPETITIONS: "eng.1,kuw.1,espn:eng.4" });
    expect(c.map((x) => [x.key, x.provider])).toEqual([["eng.1", "espn"], ["kuw.1", "thesportsdb"], ["eng.4", "espn"]]);
    expect(new Set(DEFAULT_COMPETITIONS.map((x) => x.key)).size).toBe(DEFAULT_COMPETITIONS.length);
  });
});

describe("OpenClient politeness", () => {
  const res = (status: number, body: unknown = {}) => ({
    status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => new ArrayBuffer(0),
  });

  it("never exceeds 4 requests in flight and sends the configured User-Agent", async () => {
    let inFlight = 0;
    let max = 0;
    const uas = new Set<string>();
    const f: FetchLike = async (_url, init) => {
      uas.add(init?.headers?.["user-agent"] ?? "");
      inFlight++;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return res(200, { ok: 1 });
    };
    const c = new OpenClient({ fetchImpl: f, userAgent: "TestUA/1", maxConcurrency: 8 });
    await Promise.all(Array.from({ length: 20 }, (_, i) => c.get("espn", `/x${i}/scoreboard`)));
    expect(max).toBeLessThanOrEqual(4);
    expect(c.stats.maxInFlight).toBeLessThanOrEqual(4);
    expect([...uas]).toEqual(["TestUA/1"]);
  });

  it("backs off on 429/5xx, then succeeds; persistent 429 → cooldown (no further calls)", async () => {
    const seq = [429, 503, 200];
    const sleeps: number[] = [];
    const c = new OpenClient({ fetchImpl: async () => res(seq.shift() ?? 200, { a: 1 }), sleep: async (ms) => void sleeps.push(ms), backoffMs: 100 });
    expect((await c.get("espn", "/eng.1/scoreboard")).body).toEqual({ a: 1 });
    expect(sleeps).toEqual([100, 200]);
    expect(c.stats.retries).toBe(2);

    let calls = 0;
    const c2 = new OpenClient({ fetchImpl: async () => (calls++, res(429)), sleep: async () => {}, retries: 1, cooldownMs: 60_000 });
    await expect(c2.get("thesportsdb", "/eventsday.php")).rejects.toBeInstanceOf(OpenSourceError);
    expect(calls).toBe(2);
    await expect(c2.get("thesportsdb", "/eventsday.php")).rejects.toMatchObject({ code: "COOLDOWN" });
    expect(calls).toBe(2);
    expect(c2.inCooldown("espn")).toBe(false);
  });

  it("paces TheSportsDB requests (min gap) and does not retry 4xx", async () => {
    let t = 0;
    const starts: number[] = [];
    const c = new OpenClient({
      fetchImpl: async () => (starts.push(t), res(200)),
      now: () => t,
      sleep: async (ms) => void (t += ms),
      minGapMs: { thesportsdb: 4000 },
    });
    for (let i = 0; i < 3; i++) await c.get("thesportsdb", "/eventsday.php", { l: i });
    expect(starts).toEqual([0, 4000, 8000]);
    const c404 = new OpenClient({ fetchImpl: async () => res(404), sleep: async () => {} });
    await expect(c404.get("espn", "/nope/scoreboard")).rejects.toMatchObject({ status: 404 });
    expect(c404.stats.retries).toBe(0);
  });
});
