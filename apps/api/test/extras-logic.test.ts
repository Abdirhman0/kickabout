import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EXTRAS_LAYOUT, ExtrasLayout, HEAT_THRESHOLDS, fairTeams, heatRiskFor, prayerClashes, splitMinor,
  type FairPosition, type FairTeamsInput,
} from "@pw/contracts";
import { parseAladhan, parseOpenMeteo } from "@pw/providers";
import { buildWeather } from "../src/modules/extras/conditions.ts";
import { sanitizeLayout } from "../src/modules/extras/routes.ts";

const fixture = (name: string) => JSON.parse(readFileSync(join(import.meta.dirname, "../../../packages/providers/test/fixtures", name), "utf8")) as unknown;

const POS: FairPosition[] = ["GK", "DF", "MF", "FW", "ANY"];
function randomSquad(n: number, seed: number): FairTeamsInput[] {
  let s = seed;
  const r = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`,
    position: r() < 0.15 ? "GK" : POS[1 + Math.floor(r() * 4)],
    level: r() < 0.2 ? undefined : 1 + Math.floor(r() * 5),
  }));
}

describe("fair teams", () => {
  it("is deterministic for the same players + seed and reshuffles with another seed", () => {
    const squad = randomSquad(12, 7);
    expect(fairTeams(squad, 42)).toEqual(fairTeams(squad, 42));
    const seeds = new Set(Array.from({ length: 10 }, (_, i) => JSON.stringify(fairTeams(squad, i).sides.map((s) => [...s.playerIds].sort()))));
    expect(seeds.size).toBeGreaterThan(1);
  });

  it("keeps balance properties over many random squads", () => {
    for (let trial = 0; trial < 300; trial++) {
      const n = 2 + (trial % 21);
      const squad = randomSquad(n, trial + 1);
      const r = fairTeams(squad, trial * 31);
      const [a, b] = r.sides;
      // everyone placed exactly once
      expect([...a.playerIds, ...b.playerIds].sort()).toEqual(squad.map((p) => p.id).sort());
      // sizes differ by at most one
      expect(Math.abs(a.playerIds.length - b.playerIds.length)).toBeLessThanOrEqual(1);
      // goalkeepers are spread
      expect(Math.abs(a.positions.GK - b.positions.GK)).toBeLessThanOrEqual(1);
      // level gap never exceeds the largest single level spread (4) and matches the reported sums
      const lvl = (ids: string[]) => ids.reduce((s, id) => s + (squad.find((p) => p.id === id)!.level ?? 3), 0);
      expect(a.totalLevel).toBe(lvl(a.playerIds));
      expect(r.levelDiff).toBe(Math.abs(lvl(a.playerIds) - lvl(b.playerIds)));
      expect(r.levelDiff).toBeLessThanOrEqual(4);
      expect(a.bib).not.toBe(b.bib);
    }
  });

  it("finds the perfect split for an even squad", () => {
    const squad: FairTeamsInput[] = [5, 5, 4, 4, 3, 3, 2, 2, 1, 1].map((level, i) => ({ id: `x${i}`, level, position: "MF" }));
    expect(fairTeams(squad, 3).levelDiff).toBe(0);
  });

  it("spreads positions evenly when counts allow", () => {
    const squad: FairTeamsInput[] = [
      ...["g1", "g2"].map((id) => ({ id, position: "GK" as const, level: 3 })),
      ...["d1", "d2", "d3", "d4"].map((id, i) => ({ id, position: "DF" as const, level: 1 + i })),
      ...["f1", "f2", "f3", "f4"].map((id, i) => ({ id, position: "FW" as const, level: 5 - i })),
    ];
    const [a, b] = fairTeams(squad, 11).sides;
    expect(a.positions).toEqual(b.positions);
    expect(a.positions).toMatchObject({ GK: 1, DF: 2, FW: 2 });
  });
});

describe("heat thresholds", () => {
  it("uses Kuwait-summer thresholds on max(air, feels-like)", () => {
    expect(HEAT_THRESHOLDS).toEqual({ caution: 38, danger: 45 });
    expect(heatRiskFor(30)).toBe("none");
    expect(heatRiskFor(37.9)).toBe("none");
    expect(heatRiskFor(38)).toBe("caution");
    expect(heatRiskFor(44.9)).toBe("caution");
    expect(heatRiskFor(45)).toBe("danger");
    // dry desert heat: feels-like below air temperature still counts the air temperature
    expect(heatRiskFor(36, 46)).toBe("danger");
  });

  it("builds the card from the recorded Salmiya forecast and suggests cooler hours when hot", () => {
    const f = parseOpenMeteo(fixture("openmeteo-salmiya.json"));
    const now = new Date("2026-11-30T03:00:00Z");
    const mild = buildWeather(f, new Date("2026-11-30T15:30:00+03:00"), now);
    expect(mild).toMatchObject({ hourStartsAt: "2026-11-30T12:00:00.000Z", temperatureC: 23.7, feelsLikeC: 23.2, windKmh: 14.6, heatRisk: "none", coolerSlots: [] });
    expect(mild.sunset).toBe("2026-11-30T13:49:00.000Z");

    // Same shape, summer numbers: +20 °C → 12:00 local feels 44 (caution).
    const hot = { ...f, hours: f.hours.map((h) => ({ ...h, temperatureC: h.temperatureC + 20, feelsLikeC: h.feelsLikeC + 20 })) };
    const card = buildWeather(hot, new Date("2026-11-30T12:00:00+03:00"), now);
    expect(card.heatRisk).toBe("caution");
    expect(card.coolerSlots).toHaveLength(3);
    for (const s of card.coolerSlots) {
      expect(Math.max(s.temperatureC, s.feelsLikeC)).toBeLessThanOrEqual(Math.max(card.temperatureC, card.feelsLikeC) - 2);
      const localHour = new Date(Date.parse(s.startsAt) + 3 * 3600e3).getUTCHours();
      expect(localHour).toBeGreaterThanOrEqual(6);
      expect(s.startsAt >= "2026-11-30T03:00:00.000Z").toBe(true);
      expect(s.startsAt.slice(0, 10)).toBe("2026-11-30");
    }
  });
});

describe("prayer clash detection", () => {
  const pt = parseAladhan(fixture("aladhan-salmiya.json"), "2026-11-30");

  it("parses local times into UTC instants (Kuwait method 9)", () => {
    expect(pt.method.id).toBe(9);
    expect(pt.timezone).toBe("Asia/Kuwait");
    expect(pt.times.map((t) => [t.name, t.local, t.at])).toEqual([
      ["Fajr", "05:00", "2026-11-30T02:00:00.000Z"],
      ["Dhuhr", "11:36", "2026-11-30T08:36:00.000Z"],
      ["Asr", "14:30", "2026-11-30T11:30:00.000Z"],
      ["Maghrib", "16:49", "2026-11-30T13:49:00.000Z"],
      ["Isha", "18:10", "2026-11-30T15:10:00.000Z"],
    ]);
  });

  it("flags prayers inside [start, end)", () => {
    const at = (iso: string, min: number) => prayerClashes(pt.times, new Date(iso), new Date(Date.parse(iso) + min * 60e3)).map((p) => p.name);
    expect(at("2026-11-30T14:00:00+03:00", 60)).toEqual(["Asr"]);
    expect(at("2026-11-30T16:00:00+03:00", 150)).toEqual(["Maghrib", "Isha"]);
    expect(at("2026-11-30T19:00:00+03:00", 90)).toEqual([]);
    expect(at("2026-11-30T14:30:00+03:00", 15)).toEqual(["Asr"]); // start inclusive
    expect(at("2026-11-30T13:30:00+03:00", 60)).toEqual([]); // end exclusive
  });

  it("parses the Istanbul fixture (Diyanet method 13)", () => {
    const ist = parseAladhan(fixture("aladhan-istanbul.json"), "2026-11-30");
    expect(ist.method.id).toBe(13);
    expect(ist.times.find((t) => t.name === "Asr")!.at).toBe("2026-11-30T12:23:00.000Z");
  });
});

describe("cost split + layout", () => {
  it("splits minor units without losing a fils", () => {
    expect(splitMinor(10_000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitMinor(10_000, 3).reduce((a, b) => a + b, 0)).toBe(10_000);
    expect(splitMinor(5, 0)).toEqual([]);
  });

  it("validates layouts against the module list", () => {
    expect(ExtrasLayout.safeParse(DEFAULT_EXTRAS_LAYOUT).success).toBe(true);
    expect(ExtrasLayout.safeParse({ surfaces: { playHome: ["costSplitter"], gamePage: [] } }).success).toBe(false);
    expect(ExtrasLayout.safeParse({ surfaces: { playHome: ["weather", "weather"], gamePage: [] } }).success).toBe(false);
    expect(ExtrasLayout.safeParse({ surfaces: { playHome: [], gamePage: ["carpool"] } }).success).toBe(false);
    expect(sanitizeLayout({ surfaces: { playHome: ["weather", "carpool", "weather"], gamePage: ["whoBrings"] } })).toEqual({
      surfaces: { playHome: ["weather"], gamePage: ["whoBrings"] },
    });
  });
});
