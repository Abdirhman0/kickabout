// Graph workstream integration tests: reference routes, neighborhoods, search (Meilisearch test index).
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Neighborhood, PlayerDetail, SearchResponse, SquadResponse, TeamDetail, TransfersResponse, CountryDetail, LeagueDetail } from "@pw/contracts";
import { createHarness, type Harness } from "./harness.ts";
import { rebuild, syncEntity } from "../../index-worker/src/indexer.ts";
import { meiliClient } from "../../index-worker/src/meili.ts";

const INDEX = `graph_test_${randomBytes(3).toString("hex")}_entities`;
let h: Harness;
const ids = { tr: "", league: "", gs: "", fb: "", a2: "", prov: "", coach: "", Q10: "", Q11: "", Q12: "" };

async function seed(sql: Harness["sql"]) {
  const [tr] = await sql`insert into countries (iso2, name, wikidata_qid, centroid) values ('TR', 'Turkey', 'Q43', 'SRID=4326;POINT(35 39)'::geography) returning id`;
  ids.tr = tr!.id;
  const [lg] = await sql`insert into leagues (wikidata_qid, name, country_id, kind, tier) values ('Q485568', 'Süper Lig', ${ids.tr}, 'league', 1) returning id`;
  ids.league = lg!.id;
  const [v] = await sql`insert into venues (wikidata_qid, name, city, capacity, geom) values ('Q1', 'Rams Park', 'Istanbul', 52652, 'SRID=4326;POINT(28.99 41.10)'::geography) returning id`;
  const [gs] = await sql`insert into teams (wikidata_qid, name, short_name, country_id, founded, notability, venue_id) values ('Q495299', 'Galatasaray S.K.', 'GS', ${ids.tr}, 1905, 93, ${v!.id}) returning id`;
  ids.gs = gs!.id;
  const [fb] = await sql`insert into teams (wikidata_qid, name, short_name, country_id, notability) values ('Q6601875', 'Fenerbahçe Istanbul', 'FB', ${ids.tr}, 90) returning id`;
  ids.fb = fb!.id;
  const [a2] = await sql`insert into teams (wikidata_qid, name, short_name, country_id, notability) values ('Q3543762', 'Galatasaray A2', 'GA', ${ids.tr}, 5) returning id`;
  ids.a2 = a2!.id;
  // provider row linked to the Wikidata club (live workstream + `match`)
  const [prov] = await sql`insert into teams (af_team_id, name, short_name, country_id) values (645, 'Galatasaray', 'GAL', ${ids.tr}) returning id`;
  ids.prov = prov!.id;
  await sql`insert into entity_xref (provider, provider_id, entity_type, entity_id, confidence) values ('wikidata', 'Q495299', 'team', ${ids.prov}, 1)`;
  for (const s of [2016, 2017, 2018]) await sql`insert into league_teams (league_id, team_id, season) values (${ids.league}, ${ids.gs}, ${s}), (${ids.league}, ${ids.fb}, ${s})`;
  const players = [
    ["Q10", "Fernando Muslera", "GK", 2011, null],
    ["Q11", "Wesley Sneijder", "MF", 2013, 2017],
    ["Q12", "Bafétimbi Gomis", "FW", 2017, 2019],
  ] as const;
  for (const [q, name, pos, s, e] of players) {
    const [p] = await sql`insert into players (wikidata_qid, full_name, known_as, position, nationality_country_id, notability, birth_date)
      values (${q}, ${name}, ${name}, ${pos}, ${ids.tr}, 40, '1986-06-16') returning id`;
    ids[q as "Q10" | "Q11" | "Q12"] = p!.id;
    await sql`insert into player_career (player_id, team_id, start_year, end_year, apps, goals) values (${p!.id}, ${ids.gs}, ${s}, ${e}, 100, 20)`;
  }
  await sql`insert into player_career (player_id, team_id, start_year, end_year) values (${ids.Q12}, ${ids.fb}, 2015, 2016)`;
  await sql`update players set current_team_id = ${ids.gs} where id = ${ids.Q10}`;
  const [c] = await sql`insert into coaches (wikidata_qid, full_name, nationality_country_id) values ('Q20', 'Fatih Terim', ${ids.tr}) returning id`;
  ids.coach = c!.id;
  await sql`insert into coach_career (coach_id, team_id, start_year, end_year) values (${ids.coach}, ${ids.gs}, 2017, 2021)`;
}

beforeAll(async () => {
  process.env.MEILI_INDEX = INDEX;
  h = await createHarness({ redisDb: 20 });
  await seed(h.sql);
  await rebuild(h.sql, meiliClient(), { uid: INDEX });
});

afterAll(async () => {
  await meiliClient().deleteIndexIfExists(INDEX).catch(() => undefined);
  await h?.close();
});

describe("reference routes", () => {
  it("team detail with venue geo, league, seasons, coaches", async () => {
    const r = await h.app.inject({ url: `/api/teams/${ids.gs}` });
    expect(r.statusCode).toBe(200);
    const t = r.json() as TeamDetail;
    expect(t).toMatchObject({ name: "Galatasaray S.K.", shortName: "GS", founded: 1905, country: { iso2: "TR" }, league: { name: "Süper Lig", tier: 1 } });
    expect(t.geo).toMatchObject({ precision: "venue" });
    expect(t.seasons[0]).toBeGreaterThanOrEqual(2019);
    expect(t.coaches[0]!.coach.name).toBe("Fatih Terim");
  });
  it("provider team resolves to its Wikidata team", async () => {
    const t = (await h.app.inject({ url: `/api/teams/${ids.prov}` })).json() as TeamDetail;
    expect(t.canonicalId).toBe(ids.gs);
    const sq = (await h.app.inject({ url: `/api/teams/${ids.prov}/squad?season=2017` })).json() as SquadResponse;
    expect(sq.players.map((p) => p.name).sort()).toEqual(["Bafétimbi Gomis", "Fernando Muslera", "Wesley Sneijder"]);
  });
  it("squad by season grouped order GK→FW, transfers diff vs previous season", async () => {
    const sq = (await h.app.inject({ url: `/api/teams/${ids.gs}/squad?season=2016` })).json() as SquadResponse;
    expect(sq.players.map((p) => p.position)).toEqual(["GK", "MF"]);
    const tr = (await h.app.inject({ url: `/api/teams/${ids.gs}/transfers?season=2018` })).json() as TransfersResponse;
    expect(tr.previousSeason).toBe(2017);
    expect(tr.arrivals).toEqual([]);
    expect(tr.departures.map((p) => p.name)).toEqual(["Wesley Sneijder"]);
    const tr17 = (await h.app.inject({ url: `/api/teams/${ids.gs}/transfers?season=2017` })).json() as TransfersResponse;
    expect(tr17.arrivals.map((p) => [p.name, p.otherTeam?.name])).toEqual([["Bafétimbi Gomis", "Fenerbahçe Istanbul"]]);
  });
  it("player, league, country; 404 + validation", async () => {
    const p = (await h.app.inject({ url: `/api/players/${ids.Q12}` })).json() as PlayerDetail;
    expect(p.career.map((c) => c.team.name)).toEqual(["Fenerbahçe Istanbul", "Galatasaray S.K."]);
    expect(p.marketValue).toBeNull();
    expect(p.age).toBeGreaterThan(30);
    const l = (await h.app.inject({ url: `/api/leagues/${ids.league}?season=2017` })).json() as LeagueDetail;
    expect(l.teams.map((t) => t.name)).toEqual(["Galatasaray S.K.", "Fenerbahçe Istanbul"]);
    const c = (await h.app.inject({ url: `/api/countries/tr` })).json() as CountryDetail;
    expect(c.topTeams[0]!.name).toBe("Galatasaray S.K.");
    expect((await h.app.inject({ url: `/api/countries/${ids.tr}` })).statusCode).toBe(200);
    expect((await h.app.inject({ url: `/api/players/00000000-0000-4000-8000-000000000000` })).statusCode).toBe(404);
    expect((await h.app.inject({ url: `/api/teams/not-a-uuid` })).statusCode).toBe(400);
  });
});

describe("graph neighborhood", () => {
  it("2 hops from a club, season filter changes neighbors", async () => {
    const all = (await h.app.inject({ url: `/api/graph/neighborhood/${ids.gs}?hops=2` })).json() as Neighborhood;
    expect(all.focus).toMatchObject({ type: "club", distance: 0 });
    const d1 = all.nodes.filter((n) => n.distance === 1).map((n) => n.label);
    expect(d1).toEqual(expect.arrayContaining(["Turkey", "Süper Lig", "Fernando Muslera", "Wesley Sneijder", "Bafétimbi Gomis", "Fatih Terim"]));
    expect(all.nodes.find((n) => n.label === "Fenerbahçe Istanbul")?.distance).toBe(2);
    const s2014 = (await h.app.inject({ url: `/api/graph/neighborhood/${ids.gs}?hops=1&season=2014` })).json() as Neighborhood;
    const labels = s2014.nodes.map((n) => n.label);
    expect(labels).toContain("Wesley Sneijder");
    expect(labels).not.toContain("Bafétimbi Gomis");
    expect(labels).not.toContain("Fatih Terim");
  });
});

describe("search (§13)", () => {
  const search = async (q: string, extra = "") => (await h.app.inject({ url: `/api/search?q=${encodeURIComponent(q)}${extra}` })).json() as SearchResponse;
  it("gs / galatasaray / Galatasaray SK return the same club first", async () => {
    for (const q of ["gs", "galatasaray", "Galatasaray SK", "galatasray"]) {
      const r = await search(q);
      const teams = r.groups.find((g) => g.group === "teams");
      expect(teams?.hits[0]?.id, q).toBe(ids.gs);
    }
  });
  it("provider duplicates are not indexed; groups come in palette order", async () => {
    const r = await search("galatasaray");
    expect(r.groups.flatMap((g) => g.hits).some((x) => x.id === ids.prov)).toBe(false);
    const order = ["live", "teams", "players", "leagues", "countries", "moments", "pitches", "amTeams"];
    const seen = r.groups.map((g) => order.indexOf(g.group));
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });
  it("prefix filters p: t: l: c:", async () => {
    expect((await search("p: muslera")).groups.map((g) => g.group)).toEqual(["players"]);
    expect((await search("t: fener")).groups.map((g) => g.group)).toEqual(["teams"]);
    expect((await search("l: super")).groups.map((g) => g.group)).toEqual(["leagues"]);
    const c = await search("c: turkey");
    expect(c.groups.map((g) => g.group)).toEqual(["countries"]);
    expect(c.groups[0]!.hits[0]!.id).toBe("TR");
    expect((await search("terim", "&types=coach")).groups[0]!.hits[0]!.type).toBe("coach");
  });
  it("incremental sync: isLive ranks a live club first, deletes vanish", async () => {
    const [lf] = await h.sql`insert into fixtures (league_id, season, kickoff_utc, status, home_team_id, away_team_id, home_goals, away_goals, elapsed)
      values (${ids.league}, 2026, now(), '2H', ${ids.a2}, ${ids.fb}, 1, 0, 67) returning id`;
    const { syncFixture } = await import("../../index-worker/src/indexer.ts");
    await syncFixture(h.sql, meiliClient(), lf!.id, INDEX);
    const r = await search("galatasaray");
    expect(r.groups[0]!.group).toBe("live");
    expect(r.groups.find((g) => g.group === "teams")!.hits[0]!.id).toBe(ids.a2); // isLive:desc before notability:desc
    await h.sql`update fixtures set status = 'FT' where id = ${lf!.id}`;
    await syncFixture(h.sql, meiliClient(), lf!.id, INDEX);
    expect((await search("galatasaray")).groups.find((g) => g.group === "live")).toBeUndefined();

    // a fixture frozen mid-match in a stopped replay run is not "Live now" — neither in the index nor while the index lags
    const [run] = await h.sql`insert into replay_runs (kind, source_date, speed, started_at, status) values ('historical', '2016-02-06', 6, now(), 'running') returning id`;
    await h.sql`update fixtures set status = '1H', elapsed = 30, replay_run_id = ${run!.id} where id = ${lf!.id}`;
    await syncFixture(h.sql, meiliClient(), lf!.id, INDEX);
    expect((await search("galatasaray")).groups[0]!.group).toBe("live");
    await h.sql`update replay_runs set status = 'stopped', stopped_at = now() where id = ${run!.id}`;
    expect((await search("galatasaray")).groups.find((g) => g.group === "live")).toBeUndefined(); // index still stale
    await syncFixture(h.sql, meiliClient(), lf!.id, INDEX);
    const after = await search("galatasaray");
    expect(after.groups.find((g) => g.group === "live")).toBeUndefined();
    expect(after.groups.find((g) => g.group === "teams")!.hits.every((x) => !x.isLive)).toBe(true);
    await h.sql`update fixtures set status = 'FT', replay_run_id = null where id = ${lf!.id}`;

    await h.sql`delete from player_career where player_id = ${ids.Q10}`;
    await h.sql`delete from players where id = ${ids.Q10}`;
    await syncEntity(h.sql, meiliClient(), "player", ids.Q10, INDEX);
    expect((await search("p: muslera")).groups).toEqual([]);
  });
});
