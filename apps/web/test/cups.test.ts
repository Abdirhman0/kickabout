import { afterEach, describe, expect, it } from "vitest";
import {
  STORAGE_KEY,
  computeStandings,
  createCup,
  createDemoCup,
  cupChampion,
  cupStage,
  loadCups,
  matchLoser,
  matchWinner,
  nextMatchForTeam,
  setMatchScore,
} from "../src/features/play/cups-model.ts";

describe("cups-model", () => {
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it("uses ka.cups.v2 storage key and creates a rich 8-team demo cup with prefixed group match IDs", () => {
    expect(STORAGE_KEY).toBe("ka.cups.v2");
    const demo = createDemoCup();
    expect(demo.size).toBe(8);
    expect(demo.teams).toHaveLength(8);
    expect(demo.matches.every((m) => m.id.startsWith(`${demo.id}-`))).toBe(true);
    const stage = cupStage(demo);
    expect(stage.current).toBe("groups");
    expect(stage.groupDone).toBe(6);
    expect(stage.groupTotal).toBe(12);
    expect(stage.knockoutStarted).toBe(false);
    expect(demo.matches.every((m) => Boolean(m.kickoffLabel))).toBe(true);
  });

  it("generates 4, 6, and 8-team cups with proper groups, rounds, and knockout matches", () => {
    const cup4 = createCup("Mini Cup", ["T1", "T2", "T3", "T4"], 4);
    expect(cup4.teams.every((t) => t.group === "A")).toBe(true);
    expect(cup4.matches.filter((m) => m.stage === "group")).toHaveLength(6);
    expect(cup4.matches.filter((m) => m.stage === "semi")).toHaveLength(0);
    expect(cup4.matches.filter((m) => m.stage === "third")).toHaveLength(0);
    expect(cup4.matches.filter((m) => m.stage === "final")).toHaveLength(1);

    const cup6 = createCup("Sixer Cup", ["A1", "A2", "A3", "B1", "B2", "B3"], 6);
    expect(cup6.teams.filter((t) => t.group === "A")).toHaveLength(3);
    expect(cup6.teams.filter((t) => t.group === "B")).toHaveLength(3);
    const groupA6 = cup6.matches.filter((m) => m.stage === "group" && m.group === "A");
    const groupB6 = cup6.matches.filter((m) => m.stage === "group" && m.group === "B");
    expect(groupA6).toHaveLength(3);
    expect(groupB6).toHaveLength(3);
    // 1 match per round across 3 matchdays (1 team rests per round)
    expect(groupA6.map((m) => m.round)).toEqual([1, 2, 3]);
    expect(cup6.matches.filter((m) => m.stage === "semi")).toHaveLength(2);
    expect(cup6.matches.filter((m) => m.stage === "third")).toHaveLength(1);
    expect(cup6.matches.filter((m) => m.stage === "final")).toHaveLength(1);

    const cup8 = createCup("Eight Cup", ["A", "B", "C", "D", "E", "F", "G", "H"], 8);
    expect(cup8.teams.filter((t) => t.group === "A")).toHaveLength(4);
    expect(cup8.teams.filter((t) => t.group === "B")).toHaveLength(4);
    expect(cup8.matches.filter((m) => m.stage === "group")).toHaveLength(12);
    expect(cup8.matches.filter((m) => m.stage === "semi")).toHaveLength(2);
    expect(cup8.matches.filter((m) => m.stage === "third")).toHaveLength(1);
    expect(cup8.matches.filter((m) => m.stage === "final")).toHaveLength(1);
  });

  it("breaks ties on pts, gd, and gf using Head-to-Head result and records chronological form", () => {
    // Teams: Zebra, Alpha, Beta, Gamma (note Zebra > Alpha alphabetically would put Alpha first without H2H!)
    let cup = createCup("H2H Cup", ["Zebra", "Alpha", "Beta", "Gamma"], 4);
    // Round 1: Zebra vs Alpha -> Zebra wins 2-1; Beta vs Gamma -> 0-0
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 2, 1);
    cup = setMatchScore(cup, `${cup.id}-A-r1-1`, 0, 0);
    // Round 2: Zebra vs Beta -> 1-2; Alpha vs Gamma -> 2-1
    // After R2:
    // Zebra: 3 pts, GD 0 (3-3), GF 3, form [W, L]
    // Alpha: 3 pts, GD 0 (3-3), GF 3, form [L, W]
    // Beta:  4 pts, GD +1 (2-1), GF 2, form [D, W]
    // Gamma: 1 pt,  GD -1 (1-2), GF 1, form [D, L]
    cup = setMatchScore(cup, `${cup.id}-A-r2-2`, 1, 2);
    cup = setMatchScore(cup, `${cup.id}-A-r2-3`, 2, 1);

    const table = computeStandings(cup, "A");
    expect(table.map((r) => r.team.name)).toEqual(["Beta", "Zebra", "Alpha", "Gamma"]);
    expect(table[1]!.form).toEqual(["W", "L"]);
    expect(table[2]!.form).toEqual(["L", "W"]);
  });

  it("computes mathematical Q and E statuses before all group matches finish", () => {
    let cup = createCup("Math QE Cup", ["T1", "T2", "T3", "T4"], 4);
    // Initially unplayed -> all null
    expect(computeStandings(cup, "A").map((r) => r.status)).toEqual([null, null, null, null]);

    // Round 1: T1 beats T2 (2-0), T3 beats T4 (2-0)
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 2, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r1-1`, 2, 0);
    // Round 2: T1 beats T3 (1-0), T2 beats T4 (1-0)
    // After R2: T1=6, T2=3, T3=3, T4=0.
    // Remaining R3: T1 vs T4, T2 vs T3.
    cup = setMatchScore(cup, `${cup.id}-A-r2-2`, 1, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r2-3`, 1, 0);

    const mid = computeStandings(cup, "A");
    const statusByName = Object.fromEntries(mid.map((r) => [r.team.name, r.status]));
    expect(statusByName).toEqual({
      T1: "Q",
      T2: null,
      T3: null,
      T4: "E",
    });

    // Finish R3: T1 draws T4 (1-1), T2 beats T3 (1-0)
    cup = setMatchScore(cup, `${cup.id}-A-r3-4`, 1, 1);
    cup = setMatchScore(cup, `${cup.id}-A-r3-5`, 1, 0);
    const done = computeStandings(cup, "A");
    expect(done.map((r) => r.status)).toEqual(["Q", "Q", "E", "E"]);
  });

  it("computes Q and E accurately in a 6-team cup (groups of 3)", () => {
    let cup = createCup("Sixer QE", ["A1", "A2", "A3", "B1", "B2", "B3"], 6);
    // Group A: R1 A1 beats A2 (2-0); R2 A1 beats A3 (2-0). Remaining: R3 A2 vs A3.
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 2, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r2-1`, 2, 0);
    const tableA = computeStandings(cup, "A");
    expect(tableA.map((r) => [r.team.name, r.status])).toEqual([
      ["A1", "Q"],
      ["A2", null],
      ["A3", null],
    ]);
  });

  it("handles 3-way tie completed group deterministically and marks only top 2 as Q and 3rd/4th as E", () => {
    // Intransitive H2H cycle: Alpha > Beta > Gamma > Alpha, all 6 pts, GD +1, GF 2 (and mini-table tied too)
    let cup = createCup("3-Way Tie", ["Gamma", "Beta", "Alpha", "Delta"], 4);
    // Team order in cup: t0=Gamma, t1=Beta, t2=Alpha, t3=Delta
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 0, 1); // Gamma vs Beta -> Beta 1-0
    cup = setMatchScore(cup, `${cup.id}-A-r1-1`, 1, 0); // Alpha vs Delta -> Alpha 1-0
    cup = setMatchScore(cup, `${cup.id}-A-r2-2`, 1, 0); // Gamma vs Alpha -> Gamma 1-0
    cup = setMatchScore(cup, `${cup.id}-A-r2-3`, 1, 0); // Beta vs Delta -> Beta 1-0
    cup = setMatchScore(cup, `${cup.id}-A-r3-4`, 1, 0); // Gamma vs Delta -> Gamma 1-0
    cup = setMatchScore(cup, `${cup.id}-A-r3-5`, 0, 1); // Beta vs Alpha -> Alpha 1-0

    const table = computeStandings(cup, "A");
    expect(table.map((r) => r.team.name)).toEqual(["Alpha", "Beta", "Gamma", "Delta"]);
    expect(table.map((r) => r.status)).toEqual(["Q", "Q", "E", "E"]);
  });

  it("does not falsely mark a 2nd-place team E when 3rd place has an unplayed match remaining", () => {
    let cup = createCup("2nd Not E", ["T1", "T2", "T3", "T4"], 4);
    // T1 beats everyone -> 9 pts; T2 finishes on 2 pts (draws T3 & T4); T3 & T4 each on 1 pt with T3 vs T4 unplayed.
    // If T3 vs T4 draws 0-0, T2/T3/T4 all finish on 2 pts with identical GD/GF and T2 wins alphabetically!
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 1, 0); // T1 beats T2
    // A-r1-1 (T3 vs T4) intentionally left unplayed
    cup = setMatchScore(cup, `${cup.id}-A-r2-2`, 1, 0); // T1 beats T3
    cup = setMatchScore(cup, `${cup.id}-A-r2-3`, 0, 0); // T2 draws T4
    cup = setMatchScore(cup, `${cup.id}-A-r3-4`, 1, 0); // T1 beats T4
    cup = setMatchScore(cup, `${cup.id}-A-r3-5`, 0, 0); // T2 draws T3

    const table = computeStandings(cup, "A");
    const statusByName = Object.fromEntries(table.map((r) => [r.team.name, r.status]));
    expect(statusByName).toEqual({
      T1: "Q",
      T2: null,
      T3: null,
      T4: null,
    });
  });

  it("handles knockout penalty shootouts, seeds Final & 3rd place losers, and detects champion", () => {
    let cup = createCup("KO Cup", ["A1", "A2", "A3", "B1", "B2", "B3"], 6);

    // Complete Group A: A1 > A2 > A3
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 2, 0); // A1 beats A2
    cup = setMatchScore(cup, `${cup.id}-A-r2-1`, 2, 0); // A1 beats A3
    cup = setMatchScore(cup, `${cup.id}-A-r3-2`, 1, 0); // A2 beats A3

    // Complete Group B: B1 > B2 > B3
    cup = setMatchScore(cup, `${cup.id}-B-r1-0`, 3, 0); // B1 beats B2
    cup = setMatchScore(cup, `${cup.id}-B-r2-1`, 3, 0); // B1 beats B3
    cup = setMatchScore(cup, `${cup.id}-B-r3-2`, 1, 0); // B2 beats B3

    expect(cupStage(cup)).toEqual({
      current: "semis",
      groupDone: 6,
      groupTotal: 6,
      knockoutStarted: false,
    });

    const sf1Id = cup.matches.find((m) => m.label === "SF1")!.id;
    const sf2Id = cup.matches.find((m) => m.label === "SF2")!.id;
    const thirdId = cup.matches.find((m) => m.stage === "third")!.id;
    const finalId = cup.matches.find((m) => m.stage === "final")!.id;

    // Tied penalties should NOT decide a winner
    cup = setMatchScore(cup, sf1Id, 2, 2, 4, 4);
    expect(matchWinner(cup.matches.find((m) => m.id === sf1Id)!)).toBeNull();
    expect(cupStage(cup).knockoutStarted).toBe(true);

    // SF1 (A1 vs B2): 2-2, A1 wins 5-4 on penalties -> A1 to Final, B2 to 3rd Place
    cup = setMatchScore(cup, sf1Id, 2, 2, 5, 4);
    const sf1 = cup.matches.find((m) => m.id === sf1Id)!;
    expect(matchWinner(sf1)).toBe(cup.teams[0]!.id); // A1
    expect(matchLoser(sf1)).toBe(cup.teams[4]!.id); // B2

    // SF2 (B1 vs A2): A2 upsets B1 1-0 -> A2 to Final, B1 to 3rd Place
    cup = setMatchScore(cup, sf2Id, 0, 1);

    expect(cupStage(cup).current).toBe("finals");

    const third = cup.matches.find((m) => m.id === thirdId)!;
    const fin = cup.matches.find((m) => m.id === finalId)!;
    expect(third.homeId).toBe(cup.teams[4]!.id); // B2
    expect(third.awayId).toBe(cup.teams[3]!.id); // B1
    expect(fin.homeId).toBe(cup.teams[0]!.id); // A1
    expect(fin.awayId).toBe(cup.teams[1]!.id); // A2

    // 3rd Place decided on penalties: B1 wins 1-1 (4-2p)
    cup = setMatchScore(cup, thirdId, 1, 1, 2, 4);
    expect(matchWinner(cup.matches.find((m) => m.id === thirdId)!)).toBe(cup.teams[3]!.id);
    expect(cupChampion(cup)).toBeNull();

    // Final decided on penalties: A2 wins 0-0 (3-2p)
    cup = setMatchScore(cup, finalId, 0, 0, 2, 3);
    expect(cupChampion(cup)?.name).toBe("A2");
    expect(cupStage(cup).current).toBe("complete");
  });

  it("supports 4-team cup advancing directly from group stage to Final", () => {
    let cup = createCup("Quick 4", ["One", "Two", "Three", "Four"], 4);
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 3, 0); // One > Two
    cup = setMatchScore(cup, `${cup.id}-A-r1-1`, 1, 1); // Three = Four
    cup = setMatchScore(cup, `${cup.id}-A-r2-2`, 2, 0); // One > Three
    cup = setMatchScore(cup, `${cup.id}-A-r2-3`, 2, 0); // Two > Four
    cup = setMatchScore(cup, `${cup.id}-A-r3-4`, 1, 0); // One > Four
    cup = setMatchScore(cup, `${cup.id}-A-r3-5`, 2, 1); // Two > Three

    expect(cupStage(cup).current).toBe("finals");
    const fin = cup.matches.find((m) => m.stage === "final")!;
    expect(fin.homeId).toBe(cup.teams[0]!.id); // One
    expect(fin.awayId).toBe(cup.teams[1]!.id); // Two

    cup = setMatchScore(cup, fin.id, 1, 2);
    expect(cupChampion(cup)?.name).toBe("Two");
    expect(cupStage(cup).current).toBe("complete");
  });

  it("nextMatchForTeam returns a tied knockout match without valid penalties", () => {
    let cup = createCup("Next KO", ["One", "Two", "Three", "Four"], 4);
    cup = setMatchScore(cup, `${cup.id}-A-r1-0`, 3, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r1-1`, 1, 1);
    cup = setMatchScore(cup, `${cup.id}-A-r2-2`, 2, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r2-3`, 2, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r3-4`, 1, 0);
    cup = setMatchScore(cup, `${cup.id}-A-r3-5`, 2, 1);

    const fin = cup.matches.find((m) => m.stage === "final")!;
    const oneId = cup.teams[0]!.id;

    // Tied 1-1 with no penalties yet -> still next match
    cup = setMatchScore(cup, fin.id, 1, 1);
    expect(nextMatchForTeam(cup, oneId)?.id).toBe(fin.id);

    // Tied 1-1 with tied penalties 3-3 -> still next match
    cup = setMatchScore(cup, fin.id, 1, 1, 3, 3);
    expect(nextMatchForTeam(cup, oneId)?.id).toBe(fin.id);

    // Decided on penalties 4-3 -> finished
    cup = setMatchScore(cup, fin.id, 1, 1, 4, 3);
    expect(nextMatchForTeam(cup, oneId)).toBeNull();
  });

  it("ignores invalid out-of-range or non-integer scores in setMatchScore", () => {
    const cup = createCup("Bounds Cup", ["One", "Two", "Three", "Four"], 4);
    const matchId = `${cup.id}-A-r1-0`;

    expect(setMatchScore(cup, matchId, -1, 2)).toBe(cup);
    expect(setMatchScore(cup, matchId, 21, 2)).toBe(cup);
    expect(setMatchScore(cup, matchId, 1.5, 2)).toBe(cup);
    expect(setMatchScore(cup, matchId, Number.NaN, 2)).toBe(cup);
    expect(setMatchScore(cup, matchId, 1, 1, 31, 4)).toBe(cup);
    expect(setMatchScore(cup, matchId, 1, 1, -1, 4)).toBe(cup);
  });

  it("loadCups falls back cleanly to demo cup when localStorage is corrupted or has invalid shape", () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
      configurable: true,
      writable: true,
    });

    const malformedValues = [
      "not-valid-json{{{",
      JSON.stringify({ id: "not-an-array" }),
      JSON.stringify([]),
      JSON.stringify([{ id: "x", name: "Bad Size", size: 12, teams: [], matches: [] }]),
      JSON.stringify([{ id: "", name: "Empty Id", size: 4, teams: [], matches: [] }]),
      JSON.stringify([{ id: "x", name: "No Matches", size: 4, teams: [] }]),
    ];

    for (const raw of malformedValues) {
      store.set(STORAGE_KEY, raw);
      const loaded = loadCups();
      expect(loaded).toHaveLength(1);
      expect(loaded[0]!.name).toBe("Salmiya Night Cup");
      expect(loaded[0]!.size).toBe(8);
      expect(loaded[0]!.teams).toHaveLength(8);
    }
  });
});
