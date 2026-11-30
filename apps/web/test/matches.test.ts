import { describe, expect, it } from "vitest";
import type { FixtureSummary } from "@pw/contracts";
import { addDays, applyFilters, competitionOf, groupByCompetition, mergeDay, nowIndex, rulerPos, timelineSlots, type MatchFixture } from "../src/features/matches/model.ts";
import { nextPrefs, readPrefs } from "../src/features/matches/prefs.ts";
import { normalizeFixtures } from "../src/features/matches/data.ts";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const league = (name: string, tier: number | null = 1) => ({ id: uuid(), name, shortName: null, countryIso2: "GB", logoUrl: null, tier });
const team = (name: string) => ({ id: uuid(), name, shortName: name.slice(0, 3).toUpperCase(), logoUrl: null, primaryColor: null });
function fx(p: Partial<MatchFixture> & { league: FixtureSummary["league"] }): MatchFixture {
  return {
    id: uuid(), source: "live", replayRunId: null, kickoffUtc: "2026-11-30T15:00:00.000Z", status: "NS", elapsed: null,
    home: team("Home"), away: team("Away"), homeGoals: null, awayGoals: null, geo: null, venue: null, lastEvent: null, seq: 1,
    updatedAt: "", ...p,
  } as MatchFixture;
}

describe("matches model", () => {
  const pl = league("Premier League", 1);
  const ch = league("Championship", 2);
  it("derives competitions from league (v1) and prefers the v2 block", () => {
    expect(competitionOf(fx({ league: pl })).priority).toBe(10);
    const v2 = fx({ league: pl, competition: { id: pl.id, key: "eng.1", name: "Premier League", shortName: "PL", country: "England", countryIso2: "GB", logoUrl: null, priority: 1, kind: "league" } });
    expect(competitionOf(v2)).toMatchObject({ priority: 1, country: "England" });
  });
  it("groups: pinned first, then live, then priority; rows live → upcoming → finished", () => {
    const a = fx({ league: ch, status: "FT", homeGoals: 1, awayGoals: 0 });
    const b = fx({ league: ch, status: "2H", elapsed: 60, homeGoals: 0, awayGoals: 0 });
    const c = fx({ league: pl });
    const g = groupByCompetition([a, b, c], new Set());
    expect(g.map((x) => x.competition.name)).toEqual(["Championship", "Premier League"]);
    expect(g[0]!.fixtures.map((f) => f.id)).toEqual([b.id, a.id]);
    expect(groupByCompetition([a, c], new Set([pl.id]))[0]!.competition.name).toBe("Premier League");
  });
  it("filters by search (accent-insensitive), competition and live", () => {
    const a = fx({ league: pl, home: team("Atlético Madrid") });
    const b = fx({ league: ch, status: "1H" });
    expect(applyFilters([a, b], { q: "atletico", competitions: [], liveOnly: false })).toEqual([a]);
    expect(applyFilters([a, b], { q: "", competitions: [ch.id], liveOnly: false })).toEqual([b]);
    expect(applyFilters([a, b], { q: "", competitions: [], liveOnly: true })).toEqual([b]);
  });
  it("merges live deltas over the day list by seq and keeps today's replays", () => {
    const a = fx({ league: pl, seq: 3 });
    const newer = { ...a, seq: 4, status: "1H" as const };
    const older = { ...a, seq: 2, status: "FT" as const };
    const replay = fx({ league: pl, source: "replay", kickoffUtc: "2016-02-06T15:00:00Z" });
    const day = "2026-11-30";
    expect(mergeDay(day, [a], { [a.id]: newer }, day)[0]!.status).toBe("1H");
    expect(mergeDay(day, [a], { [a.id]: older }, day)[0]!.status).toBe("NS");
    expect(mergeDay(day, [a], { [replay.id]: replay }, day)).toHaveLength(2);
    expect(mergeDay("2026-12-01", [], { [replay.id]: replay }, day)).toHaveLength(0);
  });
  it("timeline slots, now marker and ruler", () => {
    const day = "2026-11-30";
    const k = (h: number) => new Date(2026, 10, 30, h).toISOString();
    const s = timelineSlots([fx({ league: pl, kickoffUtc: k(18) }), fx({ league: pl, kickoffUtc: k(15) }), fx({ league: ch, kickoffUtc: k(15) })]);
    expect(s.map((x) => x.fixtures.length)).toEqual([2, 1]);
    expect(nowIndex(s, new Date(2026, 10, 30, 16).getTime(), day)).toBe(1);
    expect(nowIndex(s, new Date(2026, 11, 2).getTime(), day)).toBe(-1);
    expect(rulerPos(new Date(2026, 10, 30, 12).getTime(), day)).toBeCloseTo(0.5);
    expect(addDays(day, 1)).toBe("2026-12-01");
  });
  it("normalizes flat and grouped /fixtures bodies", () => {
    const a = fx({ league: pl });
    expect(normalizeFixtures([a])).toEqual([a]);
    const g = normalizeFixtures({ competitions: [{ id: pl.id, name: "PL", fixtures: [a] }] });
    expect(g[0]!.competition?.name).toBe("PL");
    expect(normalizeFixtures(null)).toEqual([]);
  });
});

describe("primary / secondary view prefs", () => {
  it("defaults to competition + globe; v1 globe=false moves the globe out", () => {
    expect(readPrefs(() => null)).toEqual({ primary: "competition", secondary: "globe" });
    expect(readPrefs(() => null, false)).toEqual({ primary: "competition", secondary: "timeline" });
    expect(readPrefs((k) => (k.endsWith("primary") ? "timeline" : "junk"))).toEqual({ primary: "timeline", secondary: "globe" });
  });
  it("choosing the other slot's view swaps them", () => {
    expect(nextPrefs({ primary: "competition", secondary: "globe" }, "primary", "globe")).toEqual({ primary: "globe", secondary: "competition" });
    expect(nextPrefs({ primary: "competition", secondary: "globe" }, "secondary", "mine")).toEqual({ primary: "competition", secondary: "mine" });
  });
});
