// Discover read models (PLAN_V2 §4): player/team profiles, featured lists, connect-chain hydration.
import type {
  ConnectClubNode,
  ConnectEndpointRef,
  ConnectNode,
  ConnectPlayerNode,
  DiscoverCareerStint,
  DiscoverFeatured,
  DiscoverPlayer,
  DiscoverTeam,
  FeaturedPlayer,
  SquadByPosition,
} from "@pw/contracts";
import type { Sql } from "../../lib/deps.ts";
import {
  CURRENT_SEASON,
  getPlayer,
  getTeam,
  logoKeyOf,
  logoUrl,
  playerLite,
  squadOf,
  teamLite,
  transfersOf,
  type PlayerRow,
  type TeamRow,
} from "../reference/queries.ts";

/** "2014–2021" · "2023–" (open) · "2015" (start = end) · null (undated). */
export function yearsLabel(start: number | null, end: number | null): string | null {
  if (start === null) return end === null ? null : `–${end}`;
  if (end === null) return `${start}–`;
  return end === start ? `${start}` : `${start}–${end}`;
}

export async function discoverPlayer(sql: Sql, id: string): Promise<DiscoverPlayer> {
  const { marketValue: _mv, career, ...p } = await getPlayer(sql, id);
  const curId = p.currentTeam?.id ?? null;
  const stints: DiscoverCareerStint[] = career
    .map((c) => ({
      ...c,
      years: yearsLabel(c.start, c.end),
      current: c.team.id === curId && c.end === null && c.start !== null,
    }))
    .sort((a, b) => {
      if ((a.start === null) !== (b.start === null)) return a.start === null ? 1 : -1;
      return (
        (a.start ?? 0) - (b.start ?? 0) ||
        (a.end ?? 9999) - (b.end ?? 9999) ||
        a.team.name.localeCompare(b.team.name)
      );
    });
  const sum = (k: "apps" | "goals") =>
    stints.some((s) => s[k] !== null) ? stints.reduce((t, s) => t + (s[k] ?? 0), 0) : null;
  return {
    ...p,
    career: stints,
    totals: { clubs: new Set(stints.map((s) => s.team.id)).size, apps: sum("apps"), goals: sum("goals") },
  };
}

export async function discoverTeam(sql: Sql, id: string, season?: number): Promise<DiscoverTeam> {
  const { geo: _geo, coaches, ...t } = await getTeam(sql, id);
  const s = season ?? t.seasons[0] ?? null;
  const squad: SquadByPosition = { GK: [], DF: [], MF: [], FW: [], UNK: [] };
  let arrivals: DiscoverTeam["arrivals"] = [];
  let departures: DiscoverTeam["departures"] = [];
  let size = 0;
  if (s !== null) {
    const [players, tr] = await Promise.all([
      squadOf(sql, t.canonicalId, s),
      transfersOf(sql, t.canonicalId, s),
    ]);
    for (const pl of players) squad[pl.position].push(pl);
    size = players.length;
    // a season with no squad before it (first season of data) would list everyone as an arrival
    const hasPrev = t.seasons.includes(s - 1);
    arrivals = hasPrev ? tr.arrivals : [];
    departures = hasPrev ? tr.departures : [];
  }
  return {
    ...t,
    season: s,
    squad,
    squadSize: size,
    previousSeason: s === null ? null : s - 1,
    arrivals,
    departures,
    coaches: coaches.map((c) => ({
      ...c,
      years: yearsLabel(c.start, c.end),
      current: c.end === null && c.start !== null && c.start <= CURRENT_SEASON,
    })),
  };
}

// ── featured ─────────────────────────────────────────────────────────────────
export const FEATURED_COUNTRIES = ["KW", "TR", "GB", "ES", "DE", "IT", "FR", "NL", "PT", "SA"];

/** Ready-made connect pairs by Wikidata QID (labels can be vandalised, QIDs are stable). Missing players are skipped. */
export const FEATURED_PAIRS: [string, string][] = [
  ["Q615", "Q11571"], // Lionel Messi ↔ Cristiano Ronaldo
  ["Q1354960", "Q108159340"], // Mohamed Salah ↔ Arda Güler
  ["Q189892", "Q136986"], // Gheorghe Hagi ↔ Mauro Icardi
  ["Q48892", "Q11954"], // Didier Drogba ↔ Dries Mertens
  ["Q532893", "Q28967995"], // Bader Al-Mutawa ↔ Erling Haaland
  ["Q192974", "Q969725"], // Hakan Şükür ↔ Harry Kane
  ["Q12897", "Q113184832"], // Pelé ↔ Kenan Yıldız
];

type FeaturedRow = PlayerRow & {
  team_id: string | null;
  team_name: string | null;
  team_short: string | null;
  team_iso2: string | null;
  team_logo: string | null;
  team_notability: number | null;
};
const featuredPlayer = (r: FeaturedRow): FeaturedPlayer => ({
  ...playerLite(r),
  currentTeam: r.team_id
    ? teamLite({
        id: r.team_id,
        name: r.team_name!,
        short_name: r.team_short!,
        iso2: r.team_iso2,
        logo_key: r.team_logo,
        notability: r.team_notability ?? 0,
      })
    : null,
});

async function featuredPlayers(sql: Sql, countryId: string | null, limit: number): Promise<FeaturedPlayer[]> {
  // players with a current club first (still active), then by notability; per country falls back to retired legends
  // two index-backed top-N picks (players_*_notability_idx) instead of one sort over the whole nationality
  const pick = (active: boolean) => sql<{ id: string }[]>`
    select id from players where current_team_id is ${active ? sql`not null` : sql`null`}
      ${countryId ? sql`and nationality_country_id = ${countryId}` : sql``}
    order by notability desc, known_as limit ${limit}`;
  const active = await pick(true);
  const ids =
    active.length < limit && countryId ? [...active, ...(await pick(false))].slice(0, limit) : active;
  if (!ids.length) return [];
  const rows = await sql<FeaturedRow[]>`
    select p.id, p.known_as, p.position, c.iso2 as nat_iso2, p.birth_date::text as birth_date, p.notability,
      t.id as team_id, t.name as team_name, t.short_name as team_short, tc.iso2 as team_iso2, ${logoKeyOf(sql, "t")} as team_logo, t.notability as team_notability
    from players p left join countries c on c.id = p.nationality_country_id
    left join teams t on t.id = p.current_team_id left join countries tc on tc.id = t.country_id
    where p.id in ${sql(ids.map((r) => r.id))}
    order by (p.current_team_id is not null) desc, p.notability desc, p.known_as`;
  return rows.map(featuredPlayer);
}

async function featuredTeams(sql: Sql, countryId: string | null, limit: number) {
  const rows = await sql<TeamRow[]>`
    select t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability
    from teams t left join countries c on c.id = t.country_id
    where t.wikidata_qid is not null ${countryId ? sql`and t.country_id = ${countryId}` : sql``}
    order by t.notability desc, t.name limit ${limit}`;
  return rows.map(teamLite);
}

const featuredCache = new WeakMap<Sql, Map<string, { at: number; value: DiscoverFeatured }>>();
const FEATURED_TTL = 10 * 60_000;

export async function discoverFeatured(
  sql: Sql,
  countries: string[],
  limit: number,
): Promise<DiscoverFeatured> {
  const key = `${countries.join(",")}|${limit}`;
  let cache = featuredCache.get(sql);
  if (!cache) featuredCache.set(sql, (cache = new Map()));
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < FEATURED_TTL) return hit.value;

  const rows = await sql<
    { id: string; iso2: string; name: string }[]
  >`select id, iso2, name from countries where iso2 in ${sql(countries)}`;
  const byIso = new Map(rows.map((r) => [r.iso2, r]));
  const present = countries.flatMap((iso) => (byIso.has(iso) ? [byIso.get(iso)!] : []));
  const [players, teams, perCountry, pairs] = await Promise.all([
    featuredPlayers(sql, null, limit),
    featuredTeams(sql, null, limit),
    Promise.all(
      present.map(async (c) => ({
        country: { iso2: c.iso2, name: c.name },
        teams: await featuredTeams(sql, c.id, limit),
        players: await featuredPlayers(sql, c.id, limit),
      })),
    ),
    featuredPairs(sql),
  ]);
  const value: DiscoverFeatured = {
    generatedAt: new Date().toISOString(),
    players,
    teams,
    countries: perCountry.filter((c) => c.teams.length || c.players.length),
    pairs,
  };
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function featuredPairs(sql: Sql): Promise<DiscoverFeatured["pairs"]> {
  const qids = [...new Set(FEATURED_PAIRS.flat())];
  const rows = await sql<
    { id: string; known_as: string; wikidata_qid: string }[]
  >`select id, known_as, wikidata_qid from players where wikidata_qid in ${sql(qids)}`;
  const byQid = new Map(rows.map((r) => [r.wikidata_qid, r]));
  const ref = (q: string): ConnectEndpointRef | null => {
    const r = byQid.get(q);
    return r ? { type: "player", id: r.id, name: r.known_as, logoUrl: null } : null;
  };
  return FEATURED_PAIRS.flatMap(([a, b]) => {
    const from = ref(a);
    const to = ref(b);
    return from && to ? [{ from, to }] : [];
  });
}

// ── connect hydration ────────────────────────────────────────────────────────
export type Hydrated = {
  players: Map<string, ConnectPlayerNode>;
  clubs: Map<string, Omit<ConnectClubNode, "years" | "yearFrom" | "yearTo">>;
};

export async function hydrate(sql: Sql, playerIds: string[], clubIds: string[]): Promise<Hydrated> {
  const [ps, cs] = await Promise.all([
    playerIds.length
      ? sql<
          {
            id: string;
            known_as: string;
            position: ConnectPlayerNode["position"];
            iso2: string | null;
            notability: number;
          }[]
        >`
        select p.id, p.known_as, p.position, c.iso2, p.notability from players p left join countries c on c.id = p.nationality_country_id where p.id in ${sql(playerIds)}`
      : [],
    clubIds.length
      ? sql<
          TeamRow[]
        >`select t.id, t.name, t.short_name, c.iso2, ${logoKeyOf(sql, "t")} as logo_key, t.notability from teams t left join countries c on c.id = t.country_id where t.id in ${sql(clubIds)}`
      : [],
  ]);
  return {
    players: new Map(
      ps.map((p) => [
        p.id,
        {
          type: "player" as const,
          id: p.id,
          name: p.known_as,
          position: p.position,
          nationalityIso2: p.iso2,
          notability: p.notability,
        },
      ]),
    ),
    clubs: new Map(
      cs.map((c) => [
        c.id,
        {
          type: "club" as const,
          id: c.id,
          name: c.name,
          shortName: c.short_name,
          countryIso2: c.iso2,
          logoUrl: logoUrl(c.logo_key),
        },
      ]),
    ),
  };
}

/** Resolves an endpoint uuid: a player, or a team (provider teams resolve to their Wikidata team). */
export async function resolveEndpoint(
  sql: Sql,
  id: string,
): Promise<{ kind: "player" | "club"; id: string } | null> {
  const [r] = await sql<{ kind: "player" | "club"; id: string }[]>`
    select 'player' as kind, id from players where id = ${id}
    union all
    select 'club' as kind, coalesce((
      select w.id from entity_xref x join teams w on w.wikidata_qid = x.provider_id
      where x.entity_id = t.id and x.provider = 'wikidata' and x.entity_type = 'team' and t.wikidata_qid is null limit 1), t.id) as id
    from teams t where t.id = ${id}
    limit 1`;
  return r ?? null;
}

export const clubNode = (
  base: Hydrated["clubs"] extends Map<string, infer V> ? V : never,
  from: number | null,
  to: number | null,
): ConnectClubNode => ({
  ...base,
  yearFrom: from,
  yearTo: to,
  years: from === null ? null : to === null ? `${from}–` : `${from}–${to}`,
});

export type { ConnectNode };
