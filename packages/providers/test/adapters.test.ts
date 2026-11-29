import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeMomentum } from "../src/readmodel.ts";
import { mapFdStatus, parseAfFixtures, parseFdMatches, statKey, statValue } from "../src/index.ts";

const load = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", name), "utf8")) as unknown;

describe("API-Football parser", () => {
  it("parses live summaries", () => {
    const fx = parseAfFixtures(load("af-live.json"));
    expect(fx).toHaveLength(2);
    expect(fx[0]).toMatchObject({ provider: "apifootball", id: "1035001", status: "1H", elapsed: 23, homeGoals: 0, league: { id: "39", afId: 39 } });
    expect(fx[0]!.details).toBeUndefined();
    expect(fx[1]!.venue).toBeNull();
  });

  it("parses details: events (missed penalty dropped), lineups, stats", () => {
    const [f] = parseAfFixtures(load("af-ids.json"));
    expect(f!.details!.events.map((e) => [e.type, e.minute, e.playerName])).toEqual([
      ["card", 12, "R. Dias"],
      ["goal", 27, "M. Salah"],
    ]);
    expect(f!.details!.events[1]!.assistName).toBe("A. Robertson");
    expect(f!.details!.lineups[0]).toMatchObject({ formation: "4-3-3", coachName: "A. Slot" });
    expect(f!.details!.lineups[0]!.players.filter((p) => p.starter)).toHaveLength(2);
    expect(f!.home.primaryColor).toBe("#C8102E");
    const poss = f!.details!.stats.find((s) => s.key === "ball_possession" && s.teamId === "40");
    expect(poss).toMatchObject({ valueNum: 48, valueText: "48%" });
    expect(f!.details!.stats.find((s) => s.key === "shots_off_goal" && s.teamId === "50")).toMatchObject({ valueNum: null });
  });

  it("statKey / statValue", () => {
    expect(statKey("Shots on Goal")).toBe("shots_on_goal");
    expect(statKey("Passes %")).toBe("passes_pct");
    expect(statKey("expected_goals")).toBe("expected_goals");
    expect(statValue("1.82")).toEqual({ valueNum: 1.82, valueText: "1.82" });
  });
});

describe("football-data parser", () => {
  it("parses matches into the same shape", () => {
    const fx = parseFdMatches(load("fd-matches.json"));
    expect(fx[0]).toMatchObject({ provider: "footballdata", id: "540001", status: "2H", elapsed: 67, homeGoals: 2, awayGoals: 1, league: { id: "PL" } });
    expect(fx[0]!.home).toMatchObject({ name: "Liverpool", code: "LIV" });
    expect(fx[0]!.details!.events[0]).toMatchObject({ type: "goal", playerName: "Mohamed Salah", assistName: "Andrew Robertson" });
    expect(fx[1]!.status).toBe("HT");
    expect(mapFdStatus("TIMED", null)).toBe("NS");
  });
});

describe("momentum (§11.4)", () => {
  it("3·ΔSoT + ΔshotsOff + 0.5·Δcorners, home positive", () => {
    const m = computeMomentum([
      { minute: 5, home: { shots_on_goal: 1, corner_kicks: 1 }, away: {} },
      { minute: 10, home: { shots_on_goal: 1, corner_kicks: 1 }, away: { shots_on_goal: 1, shots_off_goal: 2 } },
    ]);
    expect(m).toEqual([
      { minute: 5, value: 3.5 },
      { minute: 10, value: -5 },
    ]);
  });
});
