import { describe, expect, it } from "vitest";
import type { EventEnvelope, FixtureDetail, FixtureSummary, GoalPayload } from "@pw/contracts";
import { SeqTracker } from "../src/lib/ws.ts";
import { claimToastKey } from "../src/lib/stores.ts";
import {
  applyEnvelope,
  fromList,
  goalKey,
  groupByLeague,
  hasReplay,
  markerState,
  toSummary,
} from "../src/features/live/liveState.ts";
import {
  clusterByCountry,
  declutter,
  flyToTarget,
  glowAt,
  lodForHeight,
  prioritize,
} from "../src/features/live/globe/lod.ts";
import { mergeDetail, resolveView } from "../src/features/live/api.ts";
import { formationRows, pairStats } from "../src/features/live/drawer/tabs.tsx";
import { pulseMarkers } from "../src/features/live/drawer/PulseTab.tsx";
import { fetchBlock, fmtCountdown, msUntilReset } from "../src/features/dev/DevPanel.tsx";
import { urlBase64ToUint8Array } from "../src/features/following/push.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const team = (n: number, s: string) => ({
  id: uuid(100 + n),
  name: s,
  shortName: s,
  logoUrl: null,
  primaryColor: null,
});
const league = (n: number, iso: string, tier = 1) => ({
  id: uuid(200 + n),
  name: `L${n}`,
  shortName: null,
  countryIso2: iso,
  logoUrl: null,
  tier,
});

function fx(n: number, over: Partial<FixtureSummary> = {}): FixtureSummary {
  return {
    id: uuid(n),
    source: "replay",
    replayRunId: uuid(999),
    league: league(1, "GB"),
    kickoffUtc: "2026-11-29T12:00:00Z",
    status: "1H",
    elapsed: 10,
    home: team(1, "HOM"),
    away: team(2, "AWY"),
    homeGoals: 0,
    awayGoals: 0,
    geo: { lat: 51.5, lng: -0.1, precision: "venue" },
    venue: null,
    lastEvent: null,
    seq: 1,
    updatedAt: "2026-11-29T12:10:00Z",
    competition: { id: uuid(201), key: null, name: "L1", shortName: null, country: null, countryIso2: "GB", logoUrl: null, priority: null, kind: "league" },
    minuteLabel: null,
    statusLong: "First Half",
    provider: null,
    ...over,
  };
}
const env = <T>(type: string, entityId: string, seq: number, payload: T): EventEnvelope<T> => ({
  id: `e${seq}`,
  type,
  occurredAt: "",
  source: "replay",
  entityId,
  seq,
  payload,
});
const goal = (f: FixtureSummary, h: number, a: number): GoalPayload => ({
  fixtureId: f.id,
  homeGoals: h,
  awayGoals: a,
  teamId: f.home.id,
  minute: 12,
  scorer: "X",
  assist: null,
  homeShort: "HOM",
  awayShort: "AWY",
  leagueId: f.league.id,
  homeTeamId: f.home.id,
  awayTeamId: f.away.id,
});

describe("live store reducer (§3.4)", () => {
  it("applies contiguous seqs, drops stale, reports gaps", () => {
    const t = new SeqTracker();
    const f = fx(1, { seq: 5 });
    let m = fromList([f], t);
    let r = applyEnvelope(m, env("fixture.summary", f.id, 6, { ...f, seq: 6, elapsed: 11 }), t);
    expect(r.changed).toBe(true);
    expect(r.gaps).toEqual([]);
    m = r.fixtures;
    expect(m[f.id]!.elapsed).toBe(11);
    r = applyEnvelope(m, env("fixture.summary", f.id, 6, { ...f, seq: 6, elapsed: 99 }), t);
    expect(r.changed).toBe(false);
    r = applyEnvelope(m, env("fixture.summary", f.id, 9, { ...f, seq: 9, elapsed: 20 }), t);
    expect(r.gaps).toEqual([f.id]);
    expect(r.fixtures[f.id]!.elapsed).toBe(20);
  });

  it("goal.scored updates the score and signals a goal; goal.enriched does not", () => {
    const t = new SeqTracker();
    const f = fx(2, { seq: 1 });
    const m = fromList([f], t);
    const r = applyEnvelope(m, env("goal.scored", f.id, 2, goal(f, 1, 0)), t);
    expect(r.fixtures[f.id]!.homeGoals).toBe(1);
    expect(r.goals).toHaveLength(1);
    const r2 = applyEnvelope(r.fixtures, env("goal.enriched", f.id, 3, goal(f, 1, 0)), t);
    expect(r2.goals).toHaveLength(0);
  });

  it("unknown fixture in a goal event → refetch", () => {
    const t = new SeqTracker();
    const f = fx(3);
    const r = applyEnvelope({}, env("goal.scored", f.id, 4, goal(f, 0, 1)), t);
    expect(r.gaps).toContain(f.id);
  });

  it("toSummary strips detail fields; marker states; replay flag", () => {
    const d = {
      ...fx(4),
      round: "R1",
      season: 2016,
      events: [],
      stats: [],
      lineups: [],
      pulse: null,
      simSourceId: null,
      h2h: null,
    } as FixtureDetail;
    expect(Object.keys(toSummary(d))).not.toContain("events");
    expect(markerState({ status: "HT" })).toBe("live");
    expect(markerState({ status: "FT" })).toBe("finished");
    expect(markerState({ status: "NS" })).toBe("upcoming");
    expect(hasReplay([fx(5, { source: "live" })])).toBe(false);
    expect(hasReplay([fx(5), fx(6, { source: "live" })])).toBe(true);
  });

  it("groups by league: tier first, live before finished", () => {
    const a = fx(7, { league: league(2, "ES", 1), status: "FT" });
    const b = fx(8, { league: league(2, "ES", 1), status: "2H" });
    const c = fx(9, { league: league(3, "GB", 2) });
    const g = groupByLeague([c, a, b]);
    expect(g.map((x) => x.league.id)).toEqual([league(2, "ES").id, league(3, "GB").id]);
    expect(g[0]!.fixtures.map((f) => f.id)).toEqual([b.id, a.id]);
  });

  it("goal toast dedupe key (§8.7)", () => {
    const k = goalKey(uuid(10), 2, 1);
    expect(k).toBe(`goal:${uuid(10)}:2-1`);
    expect(claimToastKey(k)).toBe(true);
    expect(claimToastKey(k)).toBe(false);
  });
});

describe("globe helpers (§11.2)", () => {
  it("LOD table by camera height", () => {
    expect(lodForHeight(9_000_000)).toBe("cluster");
    expect(lodForHeight(8_000_000)).toBe("dots");
    expect(lodForHeight(1_500_001)).toBe("dots");
    expect(lodForHeight(1_500_000)).toBe("mini");
    expect(lodForHeight(150_001)).toBe("mini");
    expect(lodForHeight(150_000)).toBe("card");
    expect(lodForHeight(20_001)).toBe("card");
    expect(lodForHeight(20_000)).toBe("stadium");
  });

  it("overlay priority: followed > live > centre distance, max 40", () => {
    const c = [
      { id: "far-live", x: 900, y: 900, followed: false, live: true },
      { id: "near", x: 500, y: 500, followed: false, live: false },
      { id: "fol", x: 0, y: 0, followed: true, live: false },
      ...Array.from({ length: 60 }, (_, i) => ({
        id: `n${i}`,
        x: 501 + i,
        y: 500,
        followed: false,
        live: false,
      })),
    ];
    const p = prioritize(c, 500, 500);
    expect(p).toHaveLength(40);
    expect(p.slice(0, 3).map((x) => x.id)).toEqual(["fol", "far-live", "near"]);
  });

  it("declutter keeps the higher-priority overlay at the same spot", () => {
    expect(
      declutter(
        [
          { id: "a", x: 10, y: 10 },
          { id: "b", x: 12, y: 11 },
          { id: "c", x: 300, y: 10 },
        ],
        100,
        20,
      ).map((x) => x.id),
    ).toEqual(["a", "c"]);
  });

  it("glow: 10 → 34 → 12 per pulse, 3 pulses over 2.4 s; reduced motion = static 3 s", () => {
    expect(glowAt(0).size).toBe(10);
    expect(glowAt(320).size).toBeCloseTo(34);
    expect(glowAt(799).size).toBeCloseTo(12, 0);
    expect(glowAt(800 + 320).size).toBeCloseTo(34);
    expect(glowAt(2_400).active).toBe(false);
    expect(glowAt(2_000, true)).toEqual({ size: 18, halo: 0.6, active: true });
    expect(glowAt(3_000, true).active).toBe(false);
  });

  it("country clusters average positions and count live fixtures", () => {
    const cl = clusterByCountry([
      { id: "a", iso2: "GB", lat: 50, lng: 0, live: true },
      { id: "b", iso2: "GB", lat: 52, lng: 0, live: false },
      { id: "c", iso2: "ES", lat: 40, lng: -3, live: true },
    ]);
    const gb = cl.find((c) => c.key === "GB")!;
    expect(gb.total).toBe(2);
    expect(gb.live).toBe(1);
    expect(gb.lat).toBeCloseTo(51, 1);
  });

  it("fly-to keeps the venue in view at pitch −35°", () => {
    const t = flyToTarget(51.6, -0.07);
    expect(t.height).toBe(2_500);
    expect(51.6 - t.lat).toBeCloseTo(3570 / 111_320, 3);
  });
});

describe("drawer + views", () => {
  it("resolves the globe/list view: URL > localStorage > prefs > globe", () => {
    expect(resolveView("list", "globe", true)).toBe("list");
    expect(resolveView(undefined, "list", true)).toBe("list");
    expect(resolveView(undefined, null, false)).toBe("list");
    expect(resolveView(undefined, "junk", undefined)).toBe("globe");
  });

  it("merges fixture.updated deltas without duplicating events", () => {
    const base = {
      ...fx(11),
      round: null,
      season: 2016,
      events: [
        {
          id: uuid(1),
          minute: 5,
          extra: null,
          teamId: uuid(101),
          type: "goal",
          detail: "Normal Goal",
          comments: null,
          player: null,
          assist: null,
        },
      ],
      stats: [],
      lineups: [],
      pulse: null,
      simSourceId: null,
      h2h: null,
    } as FixtureDetail;
    const ev2 = { ...base.events[0]!, id: uuid(2), minute: 3 };
    const m = mergeDetail(base, {
      fixture: { ...fx(11), homeGoals: 2 },
      changes: { created: false },
      newEvents: [base.events[0]!, ev2],
      statsChanged: false,
      lineupsChanged: false,
    });
    expect(m.homeGoals).toBe(2);
    expect(m.events.map((e) => e.minute)).toEqual([3, 5]);
  });

  it("formation rows from grid x:y", () => {
    const p = (grid: string | null, starter = true) => ({
      playerId: null,
      name: grid ?? "b",
      number: 1,
      pos: null,
      grid,
      starter,
    });
    const rows = formationRows({
      teamId: uuid(1),
      formation: "4-4-2",
      coach: null,
      players: [p("2:2"), p("1:1"), p("2:1"), p("3:1"), p(null, false)],
    });
    expect(rows.map((r) => r.map((x) => x.grid))).toEqual([["1:1"], ["2:1", "2:2"], ["3:1"]]);
  });

  it("pairs stats in display order", () => {
    const s = (teamId: string, key: string, v: number) => ({ teamId, key, valueNum: v, valueText: null });
    const r = pairStats(
      [s("h", "fouls", 3), s("a", "fouls", 5), s("h", "ball_possession", 60), s("a", "ball_possession", 40)],
      "h",
      "a",
    );
    expect(r.map((x) => x.key)).toEqual(["ball_possession", "fouls"]);
    expect(r[1]).toEqual({ key: "fouls", home: 3, away: 5 });
  });

  it("pulse markers in canonical zones", () => {
    const f = fx(12);
    const d = {
      home: f.home,
      away: f.away,
      events: [
        {
          id: uuid(1),
          minute: 10,
          extra: null,
          teamId: f.home.id,
          type: "goal",
          detail: "Normal Goal",
          comments: null,
          player: null,
          assist: null,
        },
        {
          id: uuid(2),
          minute: 20,
          extra: null,
          teamId: f.away.id,
          type: "card",
          detail: "Red Card",
          comments: null,
          player: null,
          assist: null,
        },
      ],
      pulse: {
        fixtureId: f.id,
        approximate: true,
        samples: [{ sampledAt: "", minute: 15, home: { corner_kicks: 2 }, away: {} }],
        momentum: [],
        possession: null,
      },
    } as unknown as Pick<FixtureDetail, "events" | "home" | "away" | "pulse">;
    const m = pulseMarkers(d);
    const g = m.find((x) => x.kind === "goal")!;
    expect(g.x).toBeGreaterThan(100); // home goal → away 6-yard box (right end)
    const red = m.find((x) => x.kind === "red")!;
    expect(red.x).toBeGreaterThan(52.5); // away card → away half
    expect(m.filter((x) => x.kind === "corner")).toHaveLength(2);
  });
});

describe("dev panel + push helpers", () => {
  it("countdown to 00:00 UTC", () => {
    const now = Date.UTC(2026, 10, 29, 23, 0, 0);
    expect(fmtCountdown(msUntilReset(null, now))).toBe("01:00:00");
    expect(fmtCountdown(msUntilReset("2026-11-30T00:00:00.000Z", now - 61_000))).toBe("01:01:01");
  });

  it("fetch buttons blocked without a key or calls", () => {
    const b = (configured: boolean, used: number) =>
      ({
        providerConfigured: configured,
        pools: [{ pool: "manual", used, reserved: 0, limit: 25, exhausted: false }],
      }) as never;
    expect(fetchBlock(undefined, 1)).toBe("loading");
    expect(fetchBlock(b(false, 0), 1)).toBe("noKey");
    expect(fetchBlock(b(true, 24), 2)).toBe("budget");
    expect(fetchBlock(b(true, 24), 1)).toBeNull();
  });

  it("decodes the VAPID key", () => {
    expect([...urlBase64ToUint8Array("AQID-_8")]).toEqual([1, 2, 3, 251, 255]);
  });
});

describe("country layer data (Natural Earth 1:50m)", () => {
  it("compacts rings and keeps small states", async () => {
    const { compactRing, convert } = await import("../scripts/build-countries.ts");
    expect(
      compactRing([
        [47.123, 29.001],
        [47.124, 29.002],
        [48, 29.5],
        [48.2, 28.6],
        [47.123, 29.001],
      ]),
    ).toEqual([47.12, 29, 48, 29.5, 48.2, 28.6, 47.12, 29]);
    const out = convert([
      {
        properties: {
          ISO_A2: "KW",
          ISO_A2_EH: "KW",
          NAME: "Kuwait",
          NAME_EN: "Kuwait",
          NAME_TR: "Kuveyt",
          NAME_AR: "الكويت",
          LABEL_X: 47.31,
          LABEL_Y: 29.41,
          MIN_LABEL: 5,
        },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [46.5, 29.1],
              [48, 29.9],
              [48.4, 28.5],
              [46.5, 29.1],
            ],
          ],
        },
      },
    ]);
    expect(out[0]).toMatchObject({ iso2: "KW", en: "Kuwait", tr: "Kuveyt", ar: "الكويت", minLabel: 5 });
  });

  it("the bundled layer contains Kuwait, Qatar and Bahrain with Arabic names", async () => {
    const { readFileSync } = await import("node:fs");
    const j = JSON.parse(readFileSync(`${process.cwd()}/public/geo/countries-50m.json`, "utf8")) as {
      countries: { iso2: string; ar: string }[];
    };
    for (const iso of ["KW", "QA", "BH", "TR", "GB"])
      expect(j.countries.find((c) => c.iso2 === iso)?.ar).toBeTruthy();
  });
});
