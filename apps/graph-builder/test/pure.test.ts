import { describe, expect, it } from "vitest";
import { decodeEdges, decodeNodes, encodeEdges, encodeNodes } from "@pw/contracts";
import { bestMatch, normalizeName, similarity } from "../src/match.ts";
import { CURRENT_SEASON, clubsFrom, currentClub, inferEnds, leagueSeasons, mapPosition, playerDetailsFrom, shortNameFor, stintsFrom, venuesFrom } from "../src/transform.ts";
import { hash32, nodeSize, seedPositions, selectThreshold, type SeedNode } from "../src/layout.ts";
import { seasonRanges } from "../src/build.ts";
import { SparqlClient, queryBatched, QueryTimeout, simplifyBindings, type Row } from "../src/sparql.ts";
import { fifaCountries } from "../src/fetch.ts";
import { parsePoint, parseYear } from "../src/countries.ts";

describe("entity matching (§8.3)", () => {
  it("normalises names: diacritics, punctuation, stop tokens", () => {
    expect(normalizeName("Galatasaray S.K.")).toBe("galatasaray");
    expect(normalizeName("Galatasaray SK")).toBe("galatasaray");
    expect(normalizeName("Fenerbahçe Spor Kulübü")).toBe("fenerbahce spor");
    expect(normalizeName("FC Barcelona")).toBe("barcelona");
    expect(normalizeName("Beşiktaş J.K.")).toBe("besiktas jk");
    expect(normalizeName("Real Club Deportivo de La Coruña")).toBe("real deportivo la coruna");
  });
  it("trigram similarity follows pg_trgm", () => {
    expect(similarity("galatasaray", "galatasaray")).toBe(1);
    expect(similarity("abc", "xyz")).toBe(0);
    expect(similarity("manchester united", "manchester city")).toBeGreaterThan(0.3);
    expect(similarity("manchester united", "manchester city")).toBeLessThan(0.8);
  });
  it("accepts ≥ 0.80, reviews 0.60–0.80, same country only", () => {
    const cands = [
      { id: "1", qid: "Q495299", name: "Galatasaray S.K.", aliases: ["Cimbom"], countryId: "TR", notability: 93 },
      { id: "2", qid: "Q3543762", name: "Galatasaray A2", aliases: [], countryId: "TR", notability: 5 },
      { id: "3", qid: "Q9", name: "Galatasaray", aliases: [], countryId: "DE", notability: 1 },
    ];
    const r = bestMatch("Galatasaray", "TR", cands);
    expect(r.decision).toBe("accept");
    expect(r.candidate?.qid).toBe("Q495299");
    const rv = bestMatch("Galatasaray Spor", "TR", cands);
    expect(rv.decision).toBe("review");
    expect(bestMatch("Bayern", "TR", cands).decision).toBe("reject");
  });
});

describe("transforms", () => {
  it("short names", () => {
    expect(shortNameFor("Galatasaray S.K.", ["GS"])).toBe("GS");
    expect(shortNameFor("Manchester United F.C.")).toBe("MU");
    expect(shortNameFor("Konyaspor")).toBe("KON");
  });
  it("league seasons default to the current season without qualifiers", () => {
    expect(leagueSeasons({ start: null, end: null })).toEqual([CURRENT_SEASON]);
    expect(leagueSeasons({ start: 1980, end: 1992 })).toEqual([1990, 1991, 1992]);
  });
  it("clubs dedupe exploded rows, collect aliases and leagues", () => {
    const rows = [
      { club: "Q1", label: "Galatasaray S.K.", short: "GS", league: "Q485568", sitelinks: "93", founded: "1905-10-30T00:00:00Z", alias: "Cimbom" },
      { club: "Q1", label: "Galatasaray S.K.", short: "GS", league: "Q485568", sitelinks: "93", alias: "Aslan" },
      { club: "Q2", mul: "Q2" },
    ] as Row[];
    const c = clubsFrom(rows);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ qid: "Q1", shortName: "GS", founded: 1905, sitelinks: 93 });
    expect(c[0]!.aliases.sort()).toEqual(["Aslan", "Cimbom"]);
    expect(c[0]!.leagues).toHaveLength(1);
  });
  it("venues prefer coordinates; city fallback", () => {
    const m = venuesFrom([
      { club: "Q1", venue: "QV1", venueLabel: "Old Ground" },
      { club: "Q1", venue: "QV2", venueLabel: "Rams Park", venueCoord: "Point(28.99 41.10)", capacity: "52223" },
      { club: "Q2", city: "QC", cityLabel: "Konya", cityCoord: "Point(32.49 37.87)" },
    ]);
    expect(m.get("Q1")!.venue).toMatchObject({ qid: "QV2", capacity: 52223, lat: 41.1 });
    expect(m.get("Q2")!.city).toMatchObject({ name: "Konya", lon: 32.49 });
  });
  it("infers open stint ends and the current club", () => {
    const s = inferEnds([
      { playerQid: "P", clubQid: "A", start: 2010, end: null, apps: null, goals: null, endInferred: false },
      { playerQid: "P", clubQid: "B", start: 2014, end: null, apps: null, goals: null, endInferred: false },
    ]);
    expect(s[0]!.end).toBe(2014);
    expect(s[1]!.end).toBe(2015); // stale open last stint → one season
    const cur = inferEnds([{ playerQid: "P", clubQid: "C", start: CURRENT_SEASON - 1, end: null, apps: null, goals: null, endInferred: false }]);
    expect(currentClub(cur)).toBe("C");
  });
  it("stints dedupe and keep qualifiers", () => {
    const { players, stints } = stintsFrom([
      { player: "P1", club: "C1", start: "2005-01-01T00:00:00Z", end: "2006-01-01T00:00:00Z", apps: "30", goals: "4", label: "Hakan", sitelinks: "43" },
      { player: "P1", club: "C1", start: "2005-01-01T00:00:00Z", end: "2006-01-01T00:00:00Z", label: "Hakan", sitelinks: "43" },
    ]);
    expect(players.get("P1")!.sitelinks).toBe(43);
    expect(stints.get("P1")).toHaveLength(1);
    expect(stints.get("P1")![0]).toMatchObject({ apps: 30, goals: 4, start: 2005, end: 2006 });
  });
  it("positions and details", () => {
    expect(mapPosition("goalkeeper")).toBe("GK");
    expect(mapPosition("centre-back")).toBe("DF");
    expect(mapPosition("wing half")).toBe("MF");
    expect(mapPosition("winger")).toBe("FW");
    const d = playerDetailsFrom([
      { player: "P", birth: "1991-03-24T00:00:00Z", heightM: "1.72", posLabel: "forward", sportCountry: "Q183", citizen: "Q43" },
      { player: "P", posLabel: "midfielder", citizen: "Q183" },
    ]).get("P")!;
    expect(d).toEqual({ birth: "1991-03-24", heightCm: 172, position: "MF", countryQid: "Q183" });
  });
  it("parses WKT points and years", () => {
    expect(parsePoint("Point(28.99 41.10)")).toEqual({ lon: 28.99, lat: 41.1 });
    expect(parsePoint("garbage")).toBeNull();
    expect(parseYear("1905-10-30T00:00:00Z")).toBe(1905);
    expect(parseYear("-0050-01-01T00:00:00Z")).toBeNull();
  });
  it("FIFA countries: one per ISO2, constituent countries fold into GB", () => {
    const c = fifaCountries([
      { country: "Q145", iso2: "GB", label: "United Kingdom" },
      { country: "Q21", label: "England" },
      { country: "Q43", iso2: "TR", label: "Turkey", coord: "Point(35 39)" },
    ]);
    // Greece is always injected (missed by the FIFA-membership query, DECISIONS "Graph & search")
    expect(c.map((x) => x.iso2)).toEqual(["GB", "GR", "TR"]);
    expect(c[0]!.qid).toBe("Q145");
  });
});

describe("layout (§10.3)", () => {
  it("threshold rises until the world tier fits under the cap", () => {
    const players = Array.from({ length: 100 }, (_, i) => ({ notability: i % 20, tier1: i < 3 }));
    const r = selectThreshold(players, 50, 80);
    expect(r.threshold).toBeGreaterThanOrEqual(5);
    expect(50 + r.players).toBeLessThanOrEqual(80);
    expect(selectThreshold(players, 0, 10_000).threshold).toBe(5);
  });
  it("seeds are deterministic, countries projected, children on rings", () => {
    const nodes: SeedNode[] = [
      { id: "tr", type: "country", parent: null, lon: 35, lat: 39, notability: 0 },
      { id: "l1", type: "league", parent: "tr", notability: 0 },
      { id: "c1", type: "club", parent: "l1", notability: 10 },
      { id: "c2", type: "club", parent: "l1", notability: 10 },
      { id: "p1", type: "player", parent: "c1", notability: 5 },
    ];
    const a = seedPositions(nodes);
    const b = seedPositions([...nodes]);
    expect([...a.entries()]).toEqual([...b.entries()]);
    expect(a.get("tr")).toEqual({ x: (35 / 180) * 1000, y: (39 / 180) * 1000 });
    const l = a.get("l1")!;
    const t = a.get("tr")!;
    expect(Math.hypot(l.x - t.x, l.y - t.y)).toBeCloseTo(40, 5);
    const c = a.get("c1")!;
    expect(Math.hypot(c.x - l.x, c.y - l.y)).toBeCloseTo(15, 5);
    const p = a.get("p1")!;
    expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeCloseTo(4, 5);
    expect(hash32("abc")).toBe(hash32("abc"));
    expect(nodeSize("country", 0)).toBeGreaterThan(nodeSize("player", 100));
  });
  it("season ranges are contiguous", () => {
    expect(seasonRanges([2003, 2001, 2002, 2007])).toEqual([[2001, 2003], [2007, 2007]]);
  });
  it("binary codec round-trips", () => {
    const n = { x: new Float32Array([1.5, -2]), y: new Float32Array([3, 4]), size: new Float32Array([5, 6]), idIndex: new Uint32Array([0, 1]), type: new Uint8Array([2, 3]) };
    const d = decodeNodes(encodeNodes(n));
    expect([...d.x]).toEqual([1.5, -2]);
    expect([...d.type]).toEqual([2, 3]);
    const e = { src: new Uint32Array([0]), dst: new Uint32Array([1]), start: new Uint16Array([2001]), end: new Uint16Array([0]), type: new Uint8Array([3]) };
    const de = decodeEdges(encodeEdges(e));
    expect([...de.start]).toEqual([2001]);
    expect([...de.dst]).toEqual([1]);
  });
});

describe("SPARQL client", () => {
  const ok = (bindings: unknown[]) => new Response(JSON.stringify({ results: { bindings } }), { status: 200 });
  it("serialises queries, spaces them ≥ minGap, sends the User-Agent, simplifies URIs", async () => {
    const calls: Array<{ t: number; ua: string }> = [];
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      calls.push({ t: Date.now(), ua: (init.headers as Record<string, string>)["User-Agent"]! });
      return ok([{ x: { value: "http://www.wikidata.org/entity/Q42" } }]);
    }) as unknown as typeof fetch;
    const c = new SparqlClient({ fetchImpl, minGapMs: 30, userAgent: "UA-test" });
    const [a] = await Promise.all([c.query("q1"), c.query("q2")]);
    expect(a).toEqual([{ x: "Q42" }]);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.t - calls[0]!.t).toBeGreaterThanOrEqual(25);
    expect(calls[0]!.ua).toBe("UA-test");
  });
  it("retries 429 with backoff up to 3 times", async () => {
    let n = 0;
    const waits: number[] = [];
    const fetchImpl = (async () => (++n < 3 ? new Response("slow down", { status: 429 }) : ok([]))) as unknown as typeof fetch;
    const c = new SparqlClient({ fetchImpl, minGapMs: 0, sleep: async (ms) => void waits.push(ms) });
    await c.query("q");
    expect(n).toBe(3);
    expect(waits.filter((w) => w >= 2000)).toEqual([2000, 4000]);
    let m = 0;
    const always = (async () => (m++, new Response("x", { status: 429 }))) as unknown as typeof fetch;
    await expect(new SparqlClient({ fetchImpl: always, minGapMs: 0, sleep: async () => {} }).query("q")).rejects.toThrow("429");
    expect(m).toBe(4);
  });
  it("splits batches on timeouts", async () => {
    const fetchImpl = (async (_u: string, init: RequestInit) => {
      const body = decodeURIComponent(String(init.body));
      const n = (body.match(/wd:/g) ?? []).length;
      if (n > 2) return new Response("java.util.concurrent.TimeoutException", { status: 500 });
      return ok([{ n: { value: String(n) } }]);
    }) as unknown as typeof fetch;
    const c = new SparqlClient({ fetchImpl, minGapMs: 0, sleep: async () => {} });
    const rows = await queryBatched(c, ["Q1", "Q2", "Q3", "Q4", "Q5"], (b) => `VALUES ?x { ${b.map((q) => `wd:${q}`).join(" ")} }`);
    expect(rows.map((r) => r.n)).toEqual(["2", "1", "2"]);
    expect(new QueryTimeout("x")).toBeInstanceOf(Error);
    expect(simplifyBindings([{ a: { value: "lit" } }])).toEqual([{ a: "lit" }]);
  });
});
