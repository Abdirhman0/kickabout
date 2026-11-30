import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FixtureStatus } from "@pw/contracts";
import { FreshnessGuard, reconcileRead, type ProviderFixture, type ReadKind } from "../src/index.ts";

type Step = { kind: ReadKind; at: number; read: string; expect: string; held?: "score" | "phase" | "both" };
const sequences = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "freshness", "sequences.json"), "utf8")) as Record<string, Step[] | string>;

const num = (s: string) => (s === "null" ? null : Number(s));
function fixture(header: string, kind: ReadKind): ProviderFixture {
  const [score, status, elapsed] = header.split(" ") as [string, FixtureStatus, string];
  const [h, a] = score.split("-") as [string, string];
  return {
    provider: "espn", id: "401", kickoffUtc: "2026-11-29T15:00:00Z", status, elapsed: num(elapsed),
    league: { id: "esp.1", name: "LaLiga", country: "Spain", logo: null, season: 2026, round: null, flag: null },
    home: { id: "h", name: "Celta Vigo", shortName: "CEL", logo: null },
    away: { id: "a", name: "Villarreal", shortName: "VIL", logo: null },
    homeGoals: num(h), awayGoals: num(a), venue: null, statusLong: status, minuteLabel: elapsed === "null" ? null : `${elapsed}'`,
    details: { events: [], lineups: [], stats: [], authoritativeTypes: kind === "board" ? ["goal", "card"] : ["goal", "card", "subst"] },
  } as unknown as ProviderFixture;
}
const header = (f: ProviderFixture) => `${f.homeGoals}-${f.awayGoals} ${f.status} ${f.elapsed}`;

describe("freshness guard (recorded read sequences)", () => {
  for (const [name, steps] of Object.entries(sequences)) {
    if (name.startsWith("_") || typeof steps === "string") continue;
    it(name, () => {
      const g = new FreshnessGuard();
      const t0 = Date.parse("2026-11-29T16:00:00Z");
      for (const [i, s] of steps.entries()) {
        const r = g.apply("espn:401", fixture(s.read, s.kind), s.kind, t0 + s.at * 1000);
        const held = r.held.score && r.held.phase ? "both" : r.held.score ? "score" : r.held.phase ? "phase" : undefined;
        expect({ step: i, header: header(r.fixture), held }).toEqual({ step: i, header: s.expect, held: s.held });
        // the stored label follows the stored header
        if (r.held.phase) expect(r.fixture.minuteLabel).toBe(r.fixture.elapsed === null ? null : `${r.fixture.elapsed}'`);
      }
    });
  }

  it("a held or out-of-date read never prunes events; an accepted read keeps pruning", () => {
    const t = 1_000_000;
    const a = reconcileRead(undefined, fixture("1-2 2H 64", "board"), "board", t);
    const held = reconcileRead(a.state, fixture("1-1 2H 64", "summary"), "summary", t + 40_000);
    expect(held.fixture.details?.authoritativeTypes).toEqual([]);
    const stale = reconcileRead(held.state, fixture("1-2 2H 65", "board"), "board", t + 30_000);
    expect(stale.stale).toBe(true);
    expect(stale.fixture.details?.authoritativeTypes).toEqual([]);
    const ok = reconcileRead(stale.state, fixture("1-2 2H 66", "board"), "board", t + 60_000);
    expect(ok.fixture.details?.authoritativeTypes).toEqual(["goal", "card"]);
    // unchanged reads pass through as the same object (no copy)
    const f = fixture("1-2 2H 67", "board");
    expect(reconcileRead(ok.state, f, "board", t + 90_000).fixture).toBe(f);
  });
});
