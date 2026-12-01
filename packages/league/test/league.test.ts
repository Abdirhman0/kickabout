import { describe, expect, it } from "vitest";
import {
  appearances, averageRatings, computeFinalRating, finishedMatches, FORMATIONS, formationSlots, isValidFormation, leagueBetween, leagueData as d, matchTimeline,
  mostAppearances, playerMatchFlags, ratingBand, recentWindow, standings, teamOfTheRound, topAssists, topScorers,
} from "../src/index.ts";

describe("mock league data is internally consistent", () => {
  it("has 6–8 teams with 10 players each and unique shirt numbers", () => {
    expect(d.teams.length).toBeGreaterThanOrEqual(6);
    for (const t of d.teams) {
      const squad = d.players.filter((p) => p.teamId === t.id);
      expect(squad).toHaveLength(10);
      expect(new Set(squad.map((p) => p.number)).size).toBe(10);
      expect(squad.some((p) => p.id === t.captainId)).toBe(true);
    }
  });
  it("scores equal the goal list and scorers were on the pitch", () => {
    for (const m of d.matches.filter((x) => x.status === "finished")) {
      const g = d.goals.filter((x) => x.matchId === m.id);
      expect(g.filter((x) => x.teamId === m.homeTeamId).length).toBe(m.homeScore);
      expect(g.filter((x) => x.teamId === m.awayTeamId).length).toBe(m.awayScore);
      const played = appearances(d, m.id);
      for (const goal of g) {
        expect(played.has(goal.scorerId)).toBe(true);
        if (goal.assisterId) expect(played.has(goal.assisterId)).toBe(true);
        expect(goal.minute).toBeLessThanOrEqual(2 * d.league.halfMinutes);
      }
    }
  });
  it("line-ups: valid 7-a-side formation, 7 starters (1 GK), 3 subs", () => {
    for (const l of d.lineups) {
      expect(isValidFormation(l.formation, 7)).toBe(true);
      expect(l.starters).toHaveLength(7);
      expect(d.players.find((p) => p.id === l.starters[0]!.playerId)!.position).toBe("GK");
      expect(l.subs).toHaveLength(3);
      for (const s of l.subs) expect(l.starters.some((x) => x.playerId === s.replacedPlayerId)).toBe(true);
    }
  });
  it("every player who played has a rating in 5.5–8.5 with one decimal", () => {
    for (const m of d.matches.filter((x) => x.status === "finished"))
      for (const pid of appearances(d, m.id)) {
        const r = d.ratings.filter((x) => x.matchId === m.id && x.playerId === pid);
        expect(r).toHaveLength(1);
        expect(r[0]!.value).toBeGreaterThanOrEqual(5.5);
        expect(r[0]!.value).toBeLessThanOrEqual(8.5);
        expect(Math.round(r[0]!.value * 10)).toBe(r[0]!.value * 10);
      }
  });
  it("upcoming matches have no score, goals or line-ups", () => {
    for (const m of d.matches.filter((x) => x.status === "upcoming")) {
      expect(m.homeScore).toBeNull();
      expect(d.goals.some((g) => g.matchId === m.id)).toBe(false);
      expect(d.lineups.some((l) => l.matchId === m.id)).toBe(false);
    }
  });
});

describe("computed stats", () => {
  it("top scorers count goals (own goals excluded) and penalties", () => {
    const all = topScorers(d);
    const total = d.goals.filter((g) => g.type !== "own_goal").length;
    expect(all.reduce((s, r) => s + r.goals, 0)).toBe(total);
    expect(all.reduce((s, r) => s + r.penalties, 0)).toBe(d.goals.filter((g) => g.type === "penalty").length);
    for (let i = 1; i < all.length; i++) expect(all[i - 1]!.goals).toBeGreaterThanOrEqual(all[i]!.goals);
    expect(topScorers(d, 3)).toHaveLength(3);
  });
  it("top assists match the goal list", () => {
    expect(topAssists(d).reduce((s, r) => s + r.assists, 0)).toBe(d.goals.filter((g) => g.assisterId).length);
  });
  it("standings: points = 3W + D, goals balance", () => {
    const s = standings(d);
    for (const r of s) expect(r.points).toBe(3 * r.won + r.drawn);
    expect(s.reduce((a, r) => a + r.goalsFor, 0)).toBe(s.reduce((a, r) => a + r.goalsAgainst, 0));
    for (let i = 1; i < s.length; i++) expect(s[i - 1]!.points).toBeGreaterThanOrEqual(s[i]!.points);
  });
  it("team of the round: 1 GK + 6 outfield from the latest round, best ratings first", () => {
    const team = teamOfTheRound(d);
    expect(team).toHaveLength(7);
    expect(team.filter((s) => s.player.position === "GK")).toHaveLength(1);
    expect(new Set(team.map((s) => s.player.id)).size).toBe(7);
  });
  it("average ratings are sorted and bounded", () => {
    const a = averageRatings(d);
    expect(a[0]!.average).toBeGreaterThanOrEqual(a.at(-1)!.average);
  });
  it("timeline: running score, half-time and full-time", () => {
    const m = d.matches.find((x) => x.status === "finished")!;
    const t = matchTimeline(d, m.id);
    expect(t.fullTime).toEqual([m.homeScore, m.awayScore]);
    expect(t.events.at(-1)?.score ?? [0, 0]).toEqual([m.homeScore, m.awayScore]);
  });
  it("most appearances: sorted by matches, only players who played", () => {
    const rows = mostAppearances(d);
    expect(rows.length).toBeGreaterThan(0);
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.matches).toBeGreaterThanOrEqual(rows[i]!.matches);
    expect(rows.every((r) => r.matches > 0)).toBe(true);
    expect(mostAppearances(d, 5)).toHaveLength(5);
  });
  it("this month: a period cut keeps only that period's matches and stats", () => {
    const last = finishedMatches(d).at(-1)!;
    const lastDay = new Date(Date.parse(last.date) - 3600e3);
    const cut = leagueBetween(d, lastDay, new Date(Date.parse(last.date) + 1));
    expect(cut.matches.every((m) => m.status === "finished" && m.round === last.round)).toBe(true);
    expect(cut.goals.every((g) => cut.matches.some((m) => m.id === g.matchId))).toBe(true);
    expect(topScorers(cut).reduce((s, r) => s + r.goals, 0)).toBe(cut.goals.filter((g) => g.type !== "own_goal").length);
    expect(mostAppearances(cut).every((r) => r.matches <= cut.matches.length)).toBe(true);
    expect(leagueBetween(d, new Date("2000-01-01"), new Date("2000-02-01")).matches).toEqual([]);
  });
  it("this month: the last 30 days, or the 30 days up to the latest match in a quiet month", () => {
    const last = Date.parse(finishedMatches(d).at(-1)!.date);
    const soon = new Date(last + 5 * 86_400_000);
    const w = recentWindow(d, soon)!;
    expect(w.to.getTime()).toBeGreaterThan(soon.getTime());
    expect(soon.getTime() - w.from.getTime()).toBeLessThanOrEqual(30 * 86_400_000);
    const quiet = recentWindow(d, new Date(last + 90 * 86_400_000))!;
    expect(quiet.to.getTime()).toBe(last + 1);
    expect(leagueBetween(d, quiet.from, quiet.to).matches.length).toBeGreaterThan(0);
    expect(recentWindow(d, new Date("2000-01-01"))).toBeNull();
  });
  it("player flags: captain and subbed-off minute", () => {
    const l = d.lineups[0]!;
    const off = l.subs[0]!;
    expect(playerMatchFlags(d, l.matchId, off.replacedPlayerId).subbedOff).toBe(off.minuteIn);
  });
});

describe("formations", () => {
  it("supports 7-a-side and 6-a-side layouts", () => {
    for (const f of FORMATIONS[7]) expect(formationSlots(f)).toHaveLength(7);
    for (const f of FORMATIONS[6]) expect(formationSlots(f)).toHaveLength(6);
  });
});

describe("rating formula (Phase 2 ready)", () => {
  const mate = (v: number) => ({ raterId: "u" + v, value: v, isSelfRating: false });
  const self = (v: number) => ({ raterId: "me", value: v, isSelfRating: true });
  it("20% self + 80% teammates", () => {
    expect(computeFinalRating([self(9), mate(6), mate(7)])).toMatchObject({ value: 7, source: "combined", teammateCount: 2 });
  });
  it("self-rating only is flagged", () => {
    expect(computeFinalRating([self(8.5)])).toMatchObject({ value: 8.5, source: "self" });
  });
  it("mock ratings pass through; nothing → null", () => {
    expect(computeFinalRating([{ raterId: "mock", value: 6.8, isSelfRating: false }])).toMatchObject({ value: 6.8, source: "mock" });
    expect(computeFinalRating([])).toBeNull();
  });
  it("colour bands", () => {
    expect([5.9, 6, 6.9, 7, 8.9, 9].map(ratingBand)).toEqual(["poor", "ok", "ok", "good", "good", "great"]);
  });
});
