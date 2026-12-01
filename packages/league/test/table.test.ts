import { describe, expect, it } from "vitest";
import { computeTable, roundRobin } from "../src/index.ts";

const pairKey = (a: string, b: string) => [a, b].sort().join("-");

describe("roundRobin", () => {
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    it(`${n} teams: everyone meets everyone once, nobody plays twice in a round`, () => {
      const ids = Array.from({ length: n }, (_, i) => `t${i}`);
      const fx = roundRobin(ids);
      expect(fx).toHaveLength((n * (n - 1)) / 2);
      expect(new Set(fx.map((f) => pairKey(f.homeTeamId, f.awayTeamId))).size).toBe(fx.length);
      const rounds = new Map<number, string[]>();
      for (const f of fx) rounds.set(f.round, [...(rounds.get(f.round) ?? []), f.homeTeamId, f.awayTeamId]);
      expect(rounds.size).toBe(n % 2 ? n : n - 1);
      for (const teams of rounds.values()) expect(new Set(teams).size).toBe(teams.length);
      // home/away is balanced within one game
      for (const id of ids) {
        const home = fx.filter((f) => f.homeTeamId === id).length;
        const away = fx.filter((f) => f.awayTeamId === id).length;
        expect(Math.abs(home - away)).toBeLessThanOrEqual(n % 2 ? 2 : 1);
      }
    });
  }
  it("double round robin swaps home and away in the second half", () => {
    const fx = roundRobin(["a", "b", "c", "d"], true);
    expect(fx).toHaveLength(12);
    const first = fx.slice(0, 6);
    const second = fx.slice(6);
    for (let i = 0; i < 6; i++) {
      expect(second[i]).toEqual({ round: first[i]!.round + 3, homeTeamId: first[i]!.awayTeamId, awayTeamId: first[i]!.homeTeamId });
    }
  });
  it("fewer than two teams → no fixtures", () => {
    expect(roundRobin([])).toEqual([]);
    expect(roundRobin(["a"])).toEqual([]);
  });
});

describe("computeTable", () => {
  const teams = [{ id: "a", name: "Alpha" }, { id: "b", name: "Bravo" }, { id: "c", name: "Charlie" }];
  it("3/1/0 points, GD then GF tie-breaks, form", () => {
    const rows = computeTable(teams, [
      { homeTeamId: "a", awayTeamId: "b", homeScore: 2, awayScore: 0 },
      { homeTeamId: "b", awayTeamId: "c", homeScore: 1, awayScore: 1 },
      { homeTeamId: "c", awayTeamId: "a", homeScore: 3, awayScore: 1 },
    ]);
    expect(rows.map((r) => [r.team.id, r.points, r.goalDiff, r.goalsFor])).toEqual([
      ["c", 4, 2, 4],
      ["a", 3, 0, 3],
      ["b", 1, -2, 1],
    ]);
    expect(rows[0]).toMatchObject({ played: 2, won: 1, drawn: 1, lost: 0, goalsAgainst: 2, form: ["D", "W"] });
  });
  it("teams without games still appear, sorted by name", () => {
    expect(computeTable(teams, []).map((r) => r.team.id)).toEqual(["a", "b", "c"]);
  });
});
