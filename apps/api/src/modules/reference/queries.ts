// Reference read queries (§8.4) — shared by reference + graph routes.
import { err, type CareerStint, type CoachStint, type CountryDetail, type LeagueDetail, type LeagueLite, type PlayerDetail, type PlayerLite, type SquadMember, type TeamDetail, type TeamLite, type TransfersResponse } from "@pw/contracts";
import { storage } from "@pw/runtime";
import type { Sql } from "../../lib/deps.ts";

const now = new Date();
/** Season = starting calendar year (Jul–Dec → this year). Mirrors graph-builder. */
export const CURRENT_SEASON = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
export const FIRST_SEASON = 1990;

const POS_ORDER = { GK: 0, DF: 1, MF: 2, FW: 3, UNK: 4 } as const;

export const logoUrl = (key: string | null) => (key ? storage.publicUrl(key) : null);

/**
 * Logo storage key of team alias `a`: its own logo, else the logo of a provider team (live data) that `match`
 * linked to it via entity_xref (Wikidata rows have no logos of their own).
 */
export const logoKeyOf = (sql: Sql, a: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(a)) throw new Error("bad alias");
  return sql.unsafe(
    `coalesce(${a}.logo_key, (select lp.logo_key from entity_xref lx join teams lp on lp.id = lx.entity_id where lx.provider = 'wikidata' and lx.entity_type = 'team' and lx.provider_id = ${a}.wikidata_qid and lp.logo_key is not null limit 1))`,
  );
};

export type TeamRow = { id: string; name: string; short_name: string; iso2: string | null; logo_key: string | null; notability: number };
export const teamLite = (r: TeamRow): TeamLite => ({ id: r.id, name: r.name, shortName: r.short_name, countryIso2: r.iso2, logoUrl: logoUrl(r.logo_key), notability: r.notability });

export type PlayerRow = { id: string; known_as: string; position: PlayerLite["position"]; nat_iso2: string | null; birth_date: string | null; notability: number };
export const playerLite = (r: PlayerRow): PlayerLite => ({ id: r.id, name: r.known_as, position: r.position, nationalityIso2: r.nat_iso2, birthDate: r.birth_date, notability: r.notability });

export function ageOn(birth: string | null, at = new Date()): number | null {
  if (!birth) return null;
  const b = new Date(`${birth}T00:00:00Z`);
  let a = at.getUTCFullYear() - b.getUTCFullYear();
  if (at.getUTCMonth() < b.getUTCMonth() || (at.getUTCMonth() === b.getUTCMonth() && at.getUTCDate() < b.getUTCDate())) a--;
  return a >= 0 && a < 130 ? a : null;
}

/**
 * Provider rows (live workstream, no wikidata_qid) linked by `match` to a Wikidata team resolve to that team,
 * so squads / careers / coaches come from the knowledge graph.
 */
export async function canonicalTeamId(sql: Sql, id: string): Promise<string> {
  const [r] = await sql<{ id: string }[]>`
    select w.id from teams t
    join entity_xref x on x.entity_id = t.id and x.provider = 'wikidata' and x.entity_type = 'team'
    join teams w on w.wikidata_qid = x.provider_id
    where t.id = ${id} and t.wikidata_qid is null limit 1`;
  return r?.id ?? id;
}

export async function teamSeasons(sql: Sql, teamId: string): Promise<number[]> {
  const rows = await sql<{ s: number }[]>`
    select distinct s::int from player_career pc,
      generate_series(greatest(pc.start_year, ${FIRST_SEASON}), least(coalesce(pc.end_year, ${CURRENT_SEASON}), ${CURRENT_SEASON})) as s
    where pc.team_id = ${teamId} and pc.start_year is not null
    order by s desc`;
  return rows.map((r) => r.s);
}

export async function getTeam(sql: Sql, id: string): Promise<TeamDetail> {
  const canonical = await canonicalTeamId(sql, id);
  const [t] = await sql<(TeamRow & { wikidata_qid: string | null; founded: number | null; primary_color: string | null; country_name: string | null;
    venue_id: string | null; venue_name: string | null; venue_city: string | null; venue_capacity: number | null; venue_qid: string | null;
    vlon: number | null; vlat: number | null; clon: number | null; clat: number | null })[]>`
    select t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability, t.wikidata_qid, t.founded, t.primary_color, c.name as country_name,
      v.id as venue_id, v.name as venue_name, v.city as venue_city, v.capacity as venue_capacity, v.wikidata_qid as venue_qid,
      st_x(v.geom::geometry) as vlon, st_y(v.geom::geometry) as vlat, st_x(c.centroid::geometry) as clon, st_y(c.centroid::geometry) as clat
    from teams t left join countries c on c.id = t.country_id left join venues v on v.id = t.venue_id
    where t.id = ${canonical}`;
  if (!t) throw err("NOT_FOUND", "Team not found");
  const [league] = await sql<{ id: string; name: string; short_name: string | null; iso2: string | null; tier: number | null }[]>`
    select l.id, l.name, l.short_name, c.iso2, l.tier from league_teams lt join leagues l on l.id = lt.league_id left join countries c on c.id = l.country_id
    where lt.team_id = ${canonical} order by lt.season desc, l.tier asc nulls last limit 1`;
  const coaches = await sql<{ id: string; full_name: string; iso2: string | null; start_year: number | null; end_year: number | null }[]>`
    select co.id, co.full_name, c.iso2, cc.start_year, cc.end_year from coach_career cc join coaches co on co.id = cc.coach_id
    left join countries c on c.id = co.nationality_country_id
    where cc.team_id = ${canonical} order by cc.start_year desc nulls last, cc.end_year desc nulls first`;
  const isCity = t.venue_qid?.startsWith("city:") ?? false;
  const geo =
    t.vlat !== null && t.vlon !== null
      ? { lat: t.vlat, lng: t.vlon, precision: isCity ? ("city" as const) : ("venue" as const) }
      : t.clat !== null && t.clon !== null
        ? { lat: t.clat, lng: t.clon, precision: "country" as const }
        : null;
  return {
    ...teamLite(t),
    id,
    canonicalId: canonical,
    wikidataQid: t.wikidata_qid,
    country: t.iso2 ? { iso2: t.iso2, name: t.country_name ?? t.iso2 } : null,
    founded: t.founded,
    league: league ? { id: league.id, name: league.name, shortName: league.short_name, countryIso2: league.iso2, tier: league.tier } : null,
    venue: t.venue_id && !isCity ? { id: t.venue_id, name: t.venue_name!, city: t.venue_city, capacity: t.venue_capacity } : null,
    geo,
    primaryColor: t.primary_color,
    seasons: await teamSeasons(sql, canonical),
    coaches: coaches.map((c): CoachStint => ({ coach: { id: c.id, name: c.full_name, nationalityIso2: c.iso2 }, start: c.start_year, end: c.end_year })),
  };
}

/** Squad of a season: stints with start ≤ season ≤ coalesce(end, current). Undated stints are excluded. */
export async function squadOf(sql: Sql, teamId: string, season: number): Promise<SquadMember[]> {
  const rows = await sql<(PlayerRow & { start_year: number | null; end_year: number | null; apps: number | null; goals: number | null })[]>`
    select distinct on (p.id) p.id, p.known_as, p.position, c.iso2 as nat_iso2, p.birth_date::text as birth_date, p.notability,
      pc.start_year, pc.end_year, pc.apps, pc.goals
    from player_career pc join players p on p.id = pc.player_id left join countries c on c.id = p.nationality_country_id
    where pc.team_id = ${teamId} and pc.start_year is not null and pc.start_year <= ${season} and coalesce(pc.end_year, ${CURRENT_SEASON}) >= ${season}
    order by p.id, pc.start_year desc`;
  return rows
    .map((r) => ({ ...playerLite(r), start: r.start_year, end: r.end_year, apps: r.apps, goals: r.goals }))
    .sort((a, b) => POS_ORDER[a.position] - POS_ORDER[b.position] || b.notability - a.notability || a.name.localeCompare(b.name));
}

export async function defaultSeason(sql: Sql, teamId: string): Promise<number> {
  const s = await teamSeasons(sql, teamId);
  return s[0] ?? CURRENT_SEASON;
}

/** Arrivals/departures = squad(season) vs squad(season − 1). */
export async function transfersOf(sql: Sql, teamId: string, season: number): Promise<TransfersResponse> {
  const [cur, prev] = await Promise.all([squadOf(sql, teamId, season), squadOf(sql, teamId, season - 1)]);
  const curIds = new Set(cur.map((p) => p.id));
  const prevIds = new Set(prev.map((p) => p.id));
  const arrivals = cur.filter((p) => !prevIds.has(p.id));
  const departures = prev.filter((p) => !curIds.has(p.id));
  // other club: for arrivals the club in season-1, for departures the club in season (excluding this team)
  const other = async (ids: string[], at: number) => {
    if (!ids.length) return new Map<string, TeamLite>();
    const rows = await sql<(TeamRow & { player_id: string })[]>`
      select distinct on (pc.player_id) pc.player_id, t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability
      from player_career pc join teams t on t.id = pc.team_id left join countries c on c.id = t.country_id
      where pc.player_id in ${sql(ids)} and pc.team_id <> ${teamId} and pc.start_year is not null
        and pc.start_year <= ${at} and coalesce(pc.end_year, ${CURRENT_SEASON}) >= ${at}
      order by pc.player_id, pc.start_year desc`;
    return new Map(rows.map((r) => [r.player_id, teamLite(r)]));
  };
  const [from, to] = await Promise.all([other(arrivals.map((p) => p.id), season - 1), other(departures.map((p) => p.id), season)]);
  const strip = ({ start: _s, end: _e, apps: _a, goals: _g, ...p }: SquadMember) => p;
  return {
    teamId,
    season,
    previousSeason: season - 1,
    arrivals: arrivals.map((p) => ({ ...strip(p), otherTeam: from.get(p.id) ?? null })),
    departures: departures.map((p) => ({ ...strip(p), otherTeam: to.get(p.id) ?? null })),
  };
}

export async function getPlayer(sql: Sql, id: string): Promise<PlayerDetail> {
  const [p] = await sql<(PlayerRow & { wikidata_qid: string | null; full_name: string; height_cm: number | null; nat_name: string | null; current_team_id: string | null })[]>`
    select p.id, p.known_as, p.full_name, p.position, c.iso2 as nat_iso2, c.name as nat_name, p.birth_date::text as birth_date, p.notability,
      p.wikidata_qid, p.height_cm, p.current_team_id
    from players p left join countries c on c.id = p.nationality_country_id where p.id = ${id}`;
  if (!p) throw err("NOT_FOUND", "Player not found");
  const career = await sql<(TeamRow & { start_year: number | null; end_year: number | null; apps: number | null; goals: number | null; source: "wikidata" | "provider" })[]>`
    select t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability, pc.start_year, pc.end_year, pc.apps, pc.goals, pc.source
    from player_career pc join teams t on t.id = pc.team_id left join countries c on c.id = t.country_id
    where pc.player_id = ${id} order by pc.start_year asc nulls first, pc.end_year asc nulls last`;
  const cur = p.current_team_id ? career.find((c) => c.id === p.current_team_id) : undefined;
  let currentTeam: TeamLite | null = cur ? teamLite(cur) : null;
  if (!currentTeam && p.current_team_id) {
    const [t] = await sql<TeamRow[]>`select t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability from teams t left join countries c on c.id = t.country_id where t.id = ${p.current_team_id}`;
    currentTeam = t ? teamLite(t) : null;
  }
  return {
    ...playerLite(p),
    wikidataQid: p.wikidata_qid,
    fullName: p.full_name,
    age: ageOn(p.birth_date),
    heightCm: p.height_cm,
    nationality: p.nat_iso2 ? { iso2: p.nat_iso2, name: p.nat_name ?? p.nat_iso2 } : null,
    currentTeam,
    career: career.map((c): CareerStint => ({ team: teamLite(c), start: c.start_year, end: c.end_year, apps: c.apps, goals: c.goals, source: c.source })),
    marketValue: null,
  };
}

export async function getLeague(sql: Sql, id: string, season?: number): Promise<LeagueDetail> {
  const [l] = await sql<{ id: string; name: string; short_name: string | null; iso2: string | null; country_name: string | null; tier: number | null; kind: LeagueDetail["kind"]; wikidata_qid: string | null }[]>`
    select l.id, l.name, l.short_name, c.iso2, c.name as country_name, l.tier, l.kind, l.wikidata_qid
    from leagues l left join countries c on c.id = l.country_id where l.id = ${id}`;
  if (!l) throw err("NOT_FOUND", "League not found");
  const seasons = (await sql<{ season: number }[]>`select distinct season from league_teams where league_id = ${id} order by season desc`).map((r) => r.season);
  const s = season ?? seasons[0] ?? null;
  const teams = s === null ? [] : await sql<TeamRow[]>`
    select t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability from league_teams lt join teams t on t.id = lt.team_id
    left join countries c on c.id = t.country_id where lt.league_id = ${id} and lt.season = ${s} order by t.notability desc, t.name`;
  return {
    id: l.id, name: l.name, shortName: l.short_name, countryIso2: l.iso2, tier: l.tier, wikidataQid: l.wikidata_qid, kind: l.kind,
    country: l.iso2 ? { iso2: l.iso2, name: l.country_name ?? l.iso2 } : null,
    seasons, season: s, teams: teams.map(teamLite),
  };
}

export async function getCountry(sql: Sql, iso2OrId: string): Promise<CountryDetail> {
  const byIso = iso2OrId.length === 2;
  const [c] = await sql<{ id: string; iso2: string; name: string; wikidata_qid: string | null; lon: number | null; lat: number | null }[]>`
    select id, iso2, name, wikidata_qid, st_x(centroid::geometry) as lon, st_y(centroid::geometry) as lat from countries
    where ${byIso ? sql`iso2 = ${iso2OrId.toUpperCase()}` : sql`id = ${iso2OrId}`}`;
  if (!c) throw err("NOT_FOUND", "Country not found");
  const leagues = await sql<{ id: string; name: string; short_name: string | null; tier: number | null }[]>`
    select l.id, l.name, l.short_name, l.tier from leagues l where l.country_id = ${c.id}
      and exists (select 1 from league_teams lt where lt.league_id = l.id and lt.season >= ${CURRENT_SEASON - 2})
    order by l.tier asc nulls last, l.name limit 40`;
  const teams = await sql<TeamRow[]>`
    select t.id, t.name, t.short_name, ${c.iso2}::text as iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability from teams t where t.country_id = ${c.id} and t.wikidata_qid is not null
    order by t.notability desc, t.name limit 24`;
  const players = await sql<PlayerRow[]>`
    select p.id, p.known_as, p.position, ${c.iso2}::text as nat_iso2, p.birth_date::text as birth_date, p.notability from players p
    where p.nationality_country_id = ${c.id} order by p.notability desc, p.known_as limit 24`;
  const [counts] = await sql<{ teams: number; players: number }[]>`
    select (select count(*) from teams where country_id = ${c.id})::int as teams, (select count(*) from players where nationality_country_id = ${c.id})::int as players`;
  return {
    id: c.id, iso2: c.iso2, name: c.name, wikidataQid: c.wikidata_qid,
    centroid: c.lat !== null && c.lon !== null ? { lat: c.lat, lng: c.lon } : null,
    leagues: leagues.map((l): LeagueLite => ({ id: l.id, name: l.name, shortName: l.short_name, countryIso2: c.iso2, tier: l.tier })),
    topTeams: teams.map(teamLite),
    topPlayers: players.map(playerLite),
    counts: counts ?? { teams: 0, players: 0 },
  };
}
