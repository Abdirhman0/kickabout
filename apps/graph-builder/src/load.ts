// Stage 2: cached Wikidata results → Postgres (idempotent upserts keyed by wikidata_qid).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createDb } from "@pw/db";
import { storage } from "@pw/runtime";
import { ALIASES_KEY } from "@pw/contracts";
import { COUNTRY_QID_ALIASES, parsePoint } from "./countries.ts";
import { fifaCountries } from "./fetch.ts";
import { type Row, dataDir, readCache } from "./sparql.ts";
import {
  type ClubGeo, clubsFrom, coachesFrom, currentClub, leagueSeasons, leaguesFrom, playerDetailsFrom, stintsFrom, venuesFrom,
} from "./transform.ts";

type Log = (msg: string, extra?: Record<string, unknown>) => void;

/** Cache keys of one type, optionally limited to ISO2 prefixes. */
export function cacheKeys(type: string, only?: string[]): string[] {
  const dir = join(dataDir(), "wikidata", type);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5))
    .filter((k) => !only?.length || only.includes(k.slice(0, 2)))
    .sort();
}

function rowsOf(type: string, keys: string[]): Row[] {
  const out: Row[] = [];
  for (const k of keys) {
    const c = readCache(type, k);
    if (c) for (const r of c.rows) out.push(r);
  }
  return out;
}

const point = (lon: number | null | undefined, lat: number | null | undefined) =>
  lon === null || lon === undefined || lat === null || lat === undefined ? null : `SRID=4326;POINT(${lon} ${lat})`;

async function inBatches<T>(items: T[], size: number, fn: (b: T[]) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) await fn(items.slice(i, i + size));
}

/** Upserts rows through json_to_recordset; returns qid → id. */
async function upsertByQid(statement: (json: string) => Promise<readonly { id: string; q: string }[]>, rows: object[], size = 4000) {
  const out = new Map<string, string>();
  await inBatches(rows, size, async (b) => {
    for (const r of await statement(JSON.stringify(b))) out.set(r.q, r.id);
  });
  return out;
}

export async function runLoad(opts: { only?: string[]; log: Log; databaseUrl?: string }) {
  const { log } = opts;
  const { sql, close } = createDb(opts.databaseUrl, { max: 4 });
  try {
    // ── countries ─────────────────────────────────────────────────────────
    const cRows = readCache("countries", "all")?.rows;
    if (!cRows) throw new Error("no countries cache — run `fetch` first");
    const countries = fifaCountries(cRows);
    const cIds = await upsertByQid(
      (j) => sql`
        insert into countries (iso2, name, wikidata_qid, centroid)
        select x.iso2, x.name, x.q, x.g::geography from json_to_recordset(${j}::json) as x(iso2 text, name text, q text, g text)
        on conflict (iso2) do update set name = excluded.name, wikidata_qid = excluded.wikidata_qid, centroid = coalesce(excluded.centroid, countries.centroid)
        returning id, wikidata_qid as q`,
      countries.map((c) => {
        const p = parsePoint(c.coord);
        return { iso2: c.iso2, name: c.name, q: c.qid, g: point(p?.lon, p?.lat) };
      }),
    );
    const isoToId = new Map(countries.map((c) => [c.iso2, cIds.get(c.qid)!]));
    const countryByQid = new Map<string, string>(cIds);
    for (const [qid, iso] of Object.entries(COUNTRY_QID_ALIASES)) if (isoToId.has(iso) && !countryByQid.has(qid)) countryByQid.set(qid, isoToId.get(iso)!);
    for (const r of cRows) if (r.country && !countryByQid.has(r.country) && r.iso2 && isoToId.has(r.iso2)) countryByQid.set(r.country, isoToId.get(r.iso2)!);
    log("countries loaded", { n: countries.length });

    // ── leagues ───────────────────────────────────────────────────────────
    const leagues = leaguesFrom(readCache("leagues", "all")?.rows ?? []).filter((l) => countryByQid.has(l.countryQid));
    const leagueIds = await upsertByQid(
      (j) => sql`
        insert into leagues (wikidata_qid, name, short_name, country_id, kind, tier)
        select x.q, x.name, x.short, x.cid::uuid, 'league', x.tier from json_to_recordset(${j}::json) as x(q text, name text, short text, cid text, tier int)
        on conflict (wikidata_qid) do update set name = excluded.name, short_name = excluded.short_name, country_id = excluded.country_id, tier = excluded.tier
        returning id, wikidata_qid as q`,
      leagues.map((l) => ({ q: l.qid, name: l.name, short: l.shortName, cid: countryByQid.get(l.countryQid), tier: l.tier })),
    );
    log("leagues loaded", { n: leagueIds.size });

    // ── clubs + venues per country ─────────────────────────────────────────
    const teamIds = new Map<string, string>();
    const aliases: Record<string, string[]> = {};
    const isos = cacheKeys("clubs", opts.only);
    let leagueTeamRows = 0;
    let venuesWithCoords = 0;
    for (const iso of isos) {
      const countryId = isoToId.get(iso);
      if (!countryId) continue;
      const clubs = clubsFrom([...rowsOf("clubs", [iso]), ...rowsOf("clubs-mens", [iso])]).filter((c) => !teamIds.has(c.qid));
      const ids = await upsertByQid(
        (j) => sql`
          insert into teams (wikidata_qid, name, short_name, country_id, founded, notability, is_national)
          select x.q, x.name, x.short, x.cid::uuid, x.founded, x.n, false from json_to_recordset(${j}::json) as x(q text, name text, short text, cid text, founded int, n int)
          on conflict (wikidata_qid) do update set name = excluded.name, short_name = excluded.short_name, country_id = excluded.country_id,
            founded = excluded.founded, notability = excluded.notability
          returning id, wikidata_qid as q`,
        clubs.map((c) => ({ q: c.qid, name: c.name, short: c.shortName, cid: countryId, founded: c.founded, n: c.sitelinks })),
      );
      for (const [q, id] of ids) teamIds.set(q, id);

      for (const c of clubs) if (c.aliases.length) aliases[c.qid] = c.aliases;
      const lt: Array<{ l: string; t: string; s: number }> = [];
      for (const c of clubs) {
        const tid = ids.get(c.qid);
        if (!tid) continue;
        for (const l of c.leagues) {
          const lid = leagueIds.get(l.qid);
          if (!lid) continue;
          for (const s of leagueSeasons(l)) lt.push({ l: lid, t: tid, s });
        }
      }
      await inBatches(lt, 5000, async (b) => {
        await sql`insert into league_teams (league_id, team_id, season)
          select x.l::uuid, x.t::uuid, x.s from json_to_recordset(${JSON.stringify(b)}::json) as x(l text, t text, s int)
          on conflict do nothing`;
      });
      leagueTeamRows += lt.length;

      // venues: real venue (preferably with coordinates), else a city-precision placeholder (wikidata_qid "city:Q…")
      const geo = venuesFromCache(iso);
      const vrows: Array<{ q: string; name: string; city: string | null; cap: number | null; g: string | null; club: string }> = [];
      for (const [clubQid, g] of geo) {
        if (!ids.has(clubQid)) continue;
        if (g.venue && g.venue.lat !== null) vrows.push({ q: g.venue.qid, name: g.venue.name, city: g.venue.city ?? g.city?.name ?? null, cap: g.venue.capacity, g: point(g.venue.lon, g.venue.lat), club: clubQid });
        else if (g.city) vrows.push({ q: `city:${g.city.qid}`, name: g.city.name, city: g.city.name, cap: null, g: point(g.city.lon, g.city.lat), club: clubQid });
        else if (g.venue) vrows.push({ q: g.venue.qid, name: g.venue.name, city: g.venue.city, cap: g.venue.capacity, g: null, club: clubQid });
      }
      const uniq = [...new Map(vrows.map((v) => [v.q, v])).values()];
      const vIds = await upsertByQid(
        (j) => sql`
          insert into venues (wikidata_qid, name, city, capacity, geom)
          select x.q, x.name, x.city, x.cap, x.g::geography from json_to_recordset(${j}::json) as x(q text, name text, city text, cap int, g text)
          on conflict (wikidata_qid) do update set name = excluded.name, city = coalesce(excluded.city, venues.city),
            capacity = coalesce(excluded.capacity, venues.capacity), geom = coalesce(excluded.geom, venues.geom)
          returning id, wikidata_qid as q`,
        uniq.map(({ club: _c, ...v }) => v),
      );
      venuesWithCoords += uniq.filter((v) => v.g).length;
      const link = vrows.map((v) => ({ t: ids.get(v.club)!, v: vIds.get(v.q)! })).filter((x) => x.t && x.v);
      await inBatches(link, 5000, async (b) => {
        await sql`update teams set venue_id = x.v::uuid from json_to_recordset(${JSON.stringify(b)}::json) as x(t text, v text) where teams.id = x.t::uuid`;
      });
      log("clubs loaded", { iso, clubs: ids.size, venues: uniq.length, leagueSeasons: lt.length });
    }
    log("clubs total", { teams: teamIds.size, leagueTeamRows, venuesWithCoords });
    // Wikidata aliases (en/tr/mul labels) for the search index — no aliases column in §7.1, so they live in MinIO.
    await storage.put(ALIASES_KEY, JSON.stringify(aliases), "application/json");

    // ── players + careers (global, players span countries) ──────────────────
    const careerRows = rowsOf("careers", cacheKeys("careers", opts.only));
    const { players, stints } = stintsFrom(careerRows);
    careerRows.length = 0;
    const details = playerDetailsFrom(rowsOf("players", cacheKeys("players")));
    const prow = [...players.values()].map((p) => {
      const d = details.get(p.qid);
      const st = stints.get(p.qid) ?? [];
      const cur = currentClub(st);
      return {
        q: p.qid, name: p.name, birth: d?.birth ?? null, nat: d?.countryQid ? (countryByQid.get(d.countryQid) ?? null) : null,
        pos: d?.position ?? "UNK", h: d?.heightCm ?? null, n: p.sitelinks, cur: cur ? (teamIds.get(cur) ?? null) : null,
      };
    });
    const playerIds = await upsertByQid(
      (j) => sql`
        insert into players (wikidata_qid, full_name, known_as, birth_date, nationality_country_id, position, height_cm, notability, current_team_id)
        select x.q, x.name, x.name, x.birth::date, x.nat::uuid, x.pos::player_position, x.h, x.n, x.cur::uuid
        from json_to_recordset(${j}::json) as x(q text, name text, birth text, nat text, pos text, h int, n int, cur text)
        on conflict (wikidata_qid) do update set full_name = excluded.full_name, known_as = excluded.known_as, birth_date = excluded.birth_date,
          nationality_country_id = excluded.nationality_country_id, position = excluded.position, height_cm = excluded.height_cm,
          notability = excluded.notability, current_team_id = excluded.current_team_id
        returning id, wikidata_qid as q`,
      prow,
      5000,
    );
    log("players loaded", { n: playerIds.size, withDetails: [...players.keys()].filter((q) => details.has(q)).length });

    const crow: Array<{ p: string; t: string; s: number | null; e: number | null; a: number | null; g: number | null }> = [];
    for (const [pq, list] of stints) {
      const pid = playerIds.get(pq);
      if (!pid) continue;
      for (const s of list) {
        const tid = teamIds.get(s.clubQid);
        if (tid) crow.push({ p: pid, t: tid, s: s.start, e: s.end, a: s.apps, g: s.goals });
      }
    }
    await inBatches([...playerIds.values()], 10000, async (b) => {
      await sql`delete from player_career where source = 'wikidata' and player_id in (select x::uuid from json_array_elements_text(${JSON.stringify(b)}::json) as x)`;
    });
    await inBatches(crow, 10000, async (b) => {
      await sql`insert into player_career (player_id, team_id, start_year, end_year, apps, goals, source)
        select x.p::uuid, x.t::uuid, x.s, x.e, x.a, x.g, 'wikidata' from json_to_recordset(${JSON.stringify(b)}::json) as x(p text, t text, s int, e int, a int, g int)`;
    });
    log("careers loaded", { n: crow.length });

    // ── coaches ───────────────────────────────────────────────────────────
    const { coaches, stints: cst } = coachesFrom(rowsOf("coaches", cacheKeys("coaches", opts.only)));
    const coachIds = await upsertByQid(
      (j) => sql`
        insert into coaches (wikidata_qid, full_name, nationality_country_id)
        select x.q, x.name, x.nat::uuid from json_to_recordset(${j}::json) as x(q text, name text, nat text)
        on conflict (wikidata_qid) do update set full_name = excluded.full_name, nationality_country_id = excluded.nationality_country_id
        returning id, wikidata_qid as q`,
      [...coaches.values()].map((c) => ({ q: c.qid, name: c.name, nat: c.natQid ? (countryByQid.get(c.natQid) ?? null) : null })),
    );
    await inBatches([...coachIds.values()], 10000, async (b) => {
      await sql`delete from coach_career where coach_id in (select x::uuid from json_array_elements_text(${JSON.stringify(b)}::json) as x)`;
    });
    const ccrow = cst.map((s) => ({ c: coachIds.get(s.coachQid), t: teamIds.get(s.clubQid), s: s.start, e: s.end })).filter((x) => x.c && x.t);
    await inBatches(ccrow, 10000, async (b) => {
      await sql`insert into coach_career (coach_id, team_id, start_year, end_year)
        select x.c::uuid, x.t::uuid, x.s, x.e from json_to_recordset(${JSON.stringify(b)}::json) as x(c text, t text, s int, e int)`;
    });
    log("coaches loaded", { coaches: coachIds.size, stints: ccrow.length });
    await sql`analyze`;
    return { countries: countries.length, leagues: leagueIds.size, teams: teamIds.size, players: playerIds.size, careers: crow.length, coaches: coachIds.size };
  } finally {
    await close();
  }
}

export function venuesFromCache(iso: string): Map<string, ClubGeo> {
  return venuesFrom(rowsOf("venues", cacheKeys("venues").filter((k) => k === iso || k.startsWith(`${iso}-`))));
}

export async function runStatus(log: Log) {
  const { sql, close } = createDb(undefined, { max: 1 });
  try {
    const [r] = await sql`select
      (select count(*) from countries)::int as countries, (select count(*) from leagues)::int as leagues,
      (select count(*) from teams)::int as teams, (select count(*) from teams where wikidata_qid is not null)::int as wikidata_teams,
      (select count(*) from venues where geom is not null)::int as venues_geo,
      (select count(*) from players)::int as players, (select count(*) from player_career)::int as careers,
      (select count(*) from coaches)::int as coaches, (select count(*) from coach_career)::int as coach_careers,
      (select count(*) from league_teams)::int as league_teams, (select count(*) from entity_xref)::int as xref`;
    const dirs = ["countries", "leagues", "clubs", "clubs-mens", "venues", "coaches", "careers", "players"].map((t) => {
      const keys = cacheKeys(t);
      const bytes = keys.reduce((a, k) => a + statSync(join(dataDir(), "wikidata", t, `${k}.json`)).size, 0);
      return { type: t, files: keys.length, mb: Math.round(bytes / 1e5) / 10, countries: new Set(keys.map((k) => k.slice(0, 2))).size };
    });
    log("status", { db: r, cache: dirs });
  } finally {
    await close();
  }
}
