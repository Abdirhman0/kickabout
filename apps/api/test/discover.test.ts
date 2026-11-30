// Discover API integration tests: profiles, featured, "How are they connected?" (PLAN_V2 §4).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ConnectResponse, DiscoverFeatured, DiscoverPlayer, DiscoverTeam } from "@pw/contracts";
import { createHarness, type Harness } from "./harness.ts";

let h: Harness;
const ids = {} as Record<
  | "tr"
  | "kw"
  | "gb"
  | "gs"
  | "fb"
  | "mu"
  | "qd"
  | "prov"
  | "messi"
  | "ronaldo"
  | "muslera"
  | "sneijder"
  | "gomis"
  | "bader"
  | "nobody"
  | "coach",
  string
>;

async function seed(sql: Harness["sql"]) {
  const country = async (iso2: string, name: string) =>
    (await sql`insert into countries (iso2, name) values (${iso2}, ${name}) returning id`)[0]!.id as string;
  ids.tr = await country("TR", "Turkey");
  ids.kw = await country("KW", "Kuwait");
  ids.gb = await country("GB", "United Kingdom");
  const [lg] =
    await sql`insert into leagues (wikidata_qid, name, country_id, kind, tier) values ('Q485568', 'Süper Lig', ${ids.tr}, 'league', 1) returning id`;
  const [v] =
    await sql`insert into venues (wikidata_qid, name, city, capacity, geom) values ('Q1', 'Rams Park', 'Istanbul', 52652, 'SRID=4326;POINT(28.99 41.10)'::geography) returning id`;
  const team = async (
    qid: string,
    name: string,
    short: string,
    cid: string,
    notability: number,
    venue: string | null = null,
  ) =>
    (
      await sql`insert into teams (wikidata_qid, name, short_name, country_id, notability, venue_id) values (${qid}, ${name}, ${short}, ${cid}, ${notability}, ${venue}) returning id`
    )[0]!.id as string;
  ids.gs = await team("Q495299", "Galatasaray S.K.", "GS", ids.tr, 93, v!.id);
  ids.fb = await team("Q6601875", "Fenerbahçe Istanbul", "FB", ids.tr, 90);
  ids.mu = await team("Q18656", "Manchester United F.C.", "MUN", ids.gb, 95);
  ids.qd = await team("Q1144563", "Qadsia SC", "QAD", ids.kw, 30);
  // provider row (live data) with a logo, linked to the Wikidata club → the club's logo
  const [prov] =
    await sql`insert into teams (af_team_id, name, short_name, country_id, logo_key) values (645, 'Galatasaray', 'GAL', ${ids.tr}, 'logos/team/645.png') returning id`;
  ids.prov = prov!.id;
  await sql`insert into entity_xref (provider, provider_id, entity_type, entity_id, confidence) values ('wikidata', 'Q495299', 'team', ${ids.prov}, 1)`;
  for (const s of [2016, 2017, 2018])
    await sql`insert into league_teams (league_id, team_id, season) values (${lg!.id}, ${ids.gs}, ${s})`;
  const player = async (qid: string, name: string, pos: string, cid: string, notability: number) =>
    (
      await sql`insert into players (wikidata_qid, full_name, known_as, position, nationality_country_id, notability, birth_date, height_cm)
      values (${qid}, ${name}, ${name}, ${pos}, ${cid}, ${notability}, '1987-06-24', 170) returning id`
    )[0]!.id as string;
  ids.messi = await player("Q615", "Lionel Messi", "FW", ids.gb, 228);
  ids.ronaldo = await player("Q11571", "Cristiano Ronaldo", "FW", ids.gb, 215);
  ids.muslera = await player("Q10", "Fernando Muslera", "GK", ids.tr, 40);
  ids.sneijder = await player("Q11", "Wesley Sneijder", "MF", ids.tr, 60);
  ids.gomis = await player("Q12", "Bafétimbi Gomis", "FW", ids.tr, 45);
  ids.bader = await player("Q532893", "Bader Al-Mutawa", "FW", ids.kw, 26);
  ids.nobody = await player("Q13", "Nobody Undated", "DF", ids.tr, 3);
  const stint = (
    p: string,
    t: string,
    s: number | null,
    e: number | null,
    apps: number | null = null,
    goals: number | null = null,
  ) =>
    sql`insert into player_career (player_id, team_id, start_year, end_year, apps, goals) values (${p}, ${t}, ${s}, ${e}, ${apps}, ${goals})`;
  await stint(ids.messi, ids.fb, 2014, 2016, 50, 30);
  await stint(ids.messi, ids.mu, 2016, null, 20, 10);
  await stint(ids.messi, ids.gs, null, null); // undated → listed last, not used for connections
  await stint(ids.gomis, ids.fb, 2015, 2016);
  await stint(ids.gomis, ids.gs, 2017, 2019, 60, 40);
  await stint(ids.muslera, ids.gs, 2011, null, 400, 0);
  await stint(ids.sneijder, ids.gs, 2013, 2017, 100, 20);
  await stint(ids.ronaldo, ids.mu, 2003, 2009); // MU, but long before Messi's spell
  await stint(ids.bader, ids.qd, 2005, null, 300, 120);
  await stint(ids.nobody, ids.gs, null, null);
  await sql`update players set current_team_id = ${ids.gs} where id = ${ids.muslera}`;
  await sql`update players set current_team_id = ${ids.mu} where id = ${ids.messi}`;
  await sql`update players set current_team_id = ${ids.qd} where id = ${ids.bader}`;
  const [c] =
    await sql`insert into coaches (wikidata_qid, full_name, nationality_country_id) values ('Q20', 'Fatih Terim', ${ids.tr}) returning id`;
  ids.coach = c!.id;
  await sql`insert into coach_career (coach_id, team_id, start_year, end_year) values (${ids.coach}, ${ids.gs}, 2017, 2021), (${ids.coach}, ${ids.gs}, 2022, null)`;
}

const get = async (url: string) => h.app.inject({ url });

beforeAll(async () => {
  h = await createHarness({ redisDb: 30 });
  await seed(h.sql);
});
afterAll(async () => {
  await h?.close();
});

describe("GET /discover/players/:id", () => {
  it("career timeline sorted, undated last, current club, logos via xref, totals", async () => {
    const r = await get(`/api/discover/players/${ids.messi}`);
    expect(r.statusCode).toBe(200);
    const p = DiscoverPlayer.parse(r.json());
    expect(p).toMatchObject({
      name: "Lionel Messi",
      position: "FW",
      nationality: { iso2: "GB" },
      heightCm: 170,
      currentTeam: { name: "Manchester United F.C." },
    });
    expect(p.age).toBeGreaterThan(30);
    expect(p.career.map((c) => [c.team.shortName, c.years, c.current])).toEqual([
      ["FB", "2014–2016", false],
      ["MUN", "2016–", true],
      ["GS", null, false],
    ]);
    expect(p.career[2]!.team.logoUrl).toContain("logos/team/645.png");
    expect(p.totals).toEqual({ clubs: 3, apps: 70, goals: 40 });
  });
  it("404 / 400", async () => {
    expect((await get(`/api/discover/players/00000000-0000-4000-8000-000000000000`)).statusCode).toBe(404);
    expect((await get(`/api/discover/players/nope`)).statusCode).toBe(400);
  });
});

describe("GET /discover/teams/:id", () => {
  it("identity, venue, squad by position, arrivals/departures vs previous season, coaches", async () => {
    const r = await get(`/api/discover/teams/${ids.gs}?season=2017`);
    expect(r.statusCode).toBe(200);
    const t = DiscoverTeam.parse(r.json());
    expect(t).toMatchObject({
      name: "Galatasaray S.K.",
      league: { name: "Süper Lig" },
      venue: { name: "Rams Park" },
      season: 2017,
      previousSeason: 2016,
    });
    expect(t.logoUrl).toContain("645.png");
    expect(t.squad.GK.map((p) => p.name)).toEqual(["Fernando Muslera"]);
    expect(t.squad.MF.map((p) => p.name)).toEqual(["Wesley Sneijder"]);
    expect(t.squad.FW.map((p) => p.name)).toEqual(["Bafétimbi Gomis"]);
    expect(t.squadSize).toBe(3);
    expect(t.arrivals.map((p) => [p.name, p.otherTeam?.shortName])).toEqual([["Bafétimbi Gomis", "FB"]]);
    expect(t.departures).toEqual([]);
    expect(t.coaches.map((c) => [c.years, c.current])).toEqual([
      ["2022–", true],
      ["2017–2021", false],
    ]);
    expect(t.seasons).toContain(2011);
  });
  it("defaults to the newest season; provider id resolves to the Wikidata club", async () => {
    const t = DiscoverTeam.parse((await get(`/api/discover/teams/${ids.prov}`)).json());
    expect(t.canonicalId).toBe(ids.gs);
    expect(t.season).toBe(t.seasons[0]);
    expect(t.squad.GK.map((p) => p.name)).toEqual(["Fernando Muslera"]);
  });
});

describe("GET /discover/featured", () => {
  it("per-country notable players/clubs and ready-made pairs", async () => {
    const r = await get(`/api/discover/featured?countries=KW,TR,XX`);
    expect(r.statusCode).toBe(200);
    const f = DiscoverFeatured.parse(r.json());
    expect(f.countries.map((c) => c.country.iso2)).toEqual(["KW", "TR"]);
    const kw = f.countries[0]!;
    expect(kw.teams.map((t) => t.name)).toEqual(["Qadsia SC"]);
    expect(kw.players[0]).toMatchObject({ name: "Bader Al-Mutawa", currentTeam: { name: "Qadsia SC" } });
    // active players (with a current club) first
    expect(f.countries[1]!.players[0]!.name).toBe("Fernando Muslera");
    expect(f.players.map((p) => p.name)).toEqual(["Lionel Messi", "Fernando Muslera", "Bader Al-Mutawa"]);
    expect(f.teams[0]!.name).toBe("Manchester United F.C.");
    expect(f.pairs).toContainEqual({
      from: { type: "player", id: ids.messi, name: "Lionel Messi", logoUrl: null },
      to: { type: "player", id: ids.ronaldo, name: "Cristiano Ronaldo", logoUrl: null },
    });
  });
  it("validates countries", async () => {
    expect((await get(`/api/discover/featured?countries=turkey`)).statusCode).toBe(400);
  });
});

describe("GET /discover/connect", () => {
  it("player → player chain with clubs, shared years and logos", async () => {
    const r = await get(`/api/discover/connect?from=${ids.messi}&to=${ids.muslera}`);
    expect(r.statusCode).toBe(200);
    const c = ConnectResponse.parse(r.json());
    expect(c).toMatchObject({ found: true, hops: 2, maxHops: 6, notabilityFloor: 15, reason: null });
    expect(c.path!.nodes.map((n) => (n.type === "club" ? `[${n.shortName} ${n.years}]` : n.name))).toEqual([
      "Lionel Messi",
      "[FB 2015–2016]",
      "Bafétimbi Gomis",
      "[GS 2017–2019]",
      "Fernando Muslera",
    ]);
    const gs = c.path!.nodes[3]!;
    expect(gs.type === "club" && gs.logoUrl).toContain("645.png");
    expect(c.from).toMatchObject({ type: "player", name: "Lionel Messi" });
    expect(c.to).toMatchObject({ type: "player", name: "Fernando Muslera" });
    expect(c.tookMs).toBeGreaterThanOrEqual(0);
  });
  it("maxHops and no path", async () => {
    const short = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.messi}&to=${ids.muslera}&maxHops=1`)).json(),
    );
    expect(short).toMatchObject({
      found: false,
      hops: null,
      path: null,
      alternatives: [],
      reason: "no_path_within_max_hops",
    });
    // same club (MU) but years never overlap
    const none = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.messi}&to=${ids.ronaldo}`)).json(),
    );
    expect(none).toMatchObject({ found: false, reason: "no_path_within_max_hops" });
    const undated = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.messi}&to=${ids.nobody}`)).json(),
    );
    expect(undated.reason).toBe("no_career_data");
    const same = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.messi}&to=${ids.messi}`)).json(),
    );
    expect(same.reason).toBe("same_entity");
  });
  it("team endpoints (provider id resolves to the Wikidata club)", async () => {
    const c = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.prov}&to=${ids.messi}`)).json(),
    );
    expect(c).toMatchObject({ found: true, hops: 2, from: { type: "club", id: ids.gs } });
    expect(c.path!.nodes.map((n) => (n.type === "club" ? `[${n.shortName} ${n.years}]` : n.name))).toEqual([
      "[GS 2017–2019]",
      "Bafétimbi Gomis",
      "[FB 2015–2016]",
      "Lionel Messi",
    ]);
    const clubs = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.fb}&to=${ids.gs}`)).json(),
    );
    expect(clubs.path!.nodes.map((n) => n.name)).toEqual([
      "Fenerbahçe Istanbul",
      "Bafétimbi Gomis",
      "Galatasaray S.K.",
    ]);
  });
  it("relaxes the notability floor when needed", async () => {
    // Sneijder ↔ Messi needs Muslera (40) + Gomis (45): above every floor. Lower Gomis below 15 → floor 5.
    await h.sql`update players set notability = 10 where id = ${ids.gomis}`;
    const { invalidateGraph } = await import("../src/modules/discover/store.ts");
    invalidateGraph(h.sql);
    const c = ConnectResponse.parse(
      (await get(`/api/discover/connect?from=${ids.sneijder}&to=${ids.messi}`)).json(),
    );
    expect(c).toMatchObject({ found: true, hops: 3, notabilityFloor: 5 });
  });
  it("validation and 404", async () => {
    expect((await get(`/api/discover/connect?from=${ids.messi}`)).statusCode).toBe(400);
    expect((await get(`/api/discover/connect?from=${ids.messi}&to=${ids.gs}&maxHops=12`)).statusCode).toBe(
      400,
    );
    expect(
      (await get(`/api/discover/connect?from=${ids.messi}&to=00000000-0000-4000-8000-000000000000`))
        .statusCode,
    ).toBe(404);
  });
});

describe("removed world-graph routes", () => {
  it("are gone now that the web app dropped Explore", async () => {
    expect((await get(`/api/graph/neighborhood/${ids.gs}?hops=1`)).statusCode).toBe(404);
    expect((await get(`/api/graph/manifest`)).statusCode).toBe(404);
  });
});
