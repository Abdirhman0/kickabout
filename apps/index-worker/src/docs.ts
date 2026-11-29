// Postgres → Meilisearch documents (§13). Every builder takes an optional id to (re)build a single document.
import type { createDb } from "@pw/db";
import { ALIASES_KEY, LIVE_STATUSES, normalizeName, type SearchDoc, type SearchType } from "@pw/contracts";
import { storage } from "@pw/runtime";

export type Sql = ReturnType<typeof createDb>["sql"];
export const uidOf = (type: SearchType, id: string) => `${type}_${id}`;

const LIVE = LIVE_STATUSES as string[];
/** A fixture is live when its status is live and it is not frozen in a stopped/failed replay run. */
const liveFixture = (sql: Sql, f: "f" | "fixtures" = "fixtures") =>
  f === "f"
    ? sql`f.status::text in ${sql(LIVE)} and (f.replay_run_id is null or exists (select 1 from replay_runs rr where rr.id = f.replay_run_id and rr.status = 'running'))`
    : sql`fixtures.status::text in ${sql(LIVE)} and (fixtures.replay_run_id is null or exists (select 1 from replay_runs rr where rr.id = fixtures.replay_run_id and rr.status = 'running'))`;

// Greek / Cyrillic letters that look Latin. Wikidata labels occasionally mix them in ("Αrda Güler" starts with a
// Greek capital alpha), which makes the player unfindable by "arda" — such names get a Latin-folded alias.
const HOMOGLYPHS: Record<string, string> = {
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  ο: "o", ν: "v", ι: "i", κ: "k", ρ: "p", υ: "u", α: "a",
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", І: "I", Ј: "J", Ѕ: "S",
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", ѕ: "s",
};
/** Latin-folded copy of a name that mixes Latin with Greek/Cyrillic look-alikes; null when the name is single-script. */
export function foldHomoglyphs(name: string): string | null {
  if (!/\p{Script=Latin}/u.test(name) || !/[\p{Script=Greek}\p{Script=Cyrillic}]/u.test(name)) return null;
  const folded = name.replace(/[\p{Script=Greek}\p{Script=Cyrillic}]/gu, (c) => HOMOGLYPHS[c] ?? c);
  return folded !== name ? folded : null;
}

/** "Galatasaray S.K." → ["Galatasaray SK"] so dotted abbreviations match typed queries. */
export function derivedAliases(name: string, extra: Array<string | null | undefined> = []): string[] {
  const out = new Set<string>();
  const folded = foldHomoglyphs(name);
  if (folded) out.add(folded);
  const undotted = name.replace(/\.(?=\S)/g, "").replace(/\./g, "").replace(/\s+/g, " ").trim();
  if (undotted !== name) out.add(undotted);
  for (const e of extra) if (e && e !== name) out.add(e);
  return [...out].slice(0, 16);
}

let aliasCache: { at: number; map: Record<string, string[]> } | null = null;
async function wikidataAliases(): Promise<Record<string, string[]>> {
  if (aliasCache && Date.now() - aliasCache.at < 10 * 60_000) return aliasCache.map;
  const buf = await storage.getBuffer(ALIASES_KEY).catch(() => null);
  const map = buf ? (JSON.parse(buf.toString("utf8")) as Record<string, string[]>) : {};
  aliasCache = { at: Date.now(), map };
  return map;
}

/**
 * Adds the normalised name key (first searchable attribute). Meilisearch's `attribute` rule also weighs word
 * position, so people get a surname-first key ("messi lionel") — a surname query then ties at position 0 and
 * notability decides (Lionel Messi before "Messias"). Clubs drop stop tokens ("FC Barcelona" → "barcelona").
 */
export function nameKeyFor(type: SearchType, name: string): string {
  const k = normalizeName(name) || name.toLowerCase();
  if (type !== "player" && type !== "coach") return k;
  const t = k.split(" ");
  return t.length > 1 ? [t[t.length - 1], ...t.slice(0, -1)].join(" ") : k;
}
export const withKey = (d: Omit<SearchDoc, "nameKey">): SearchDoc => ({ ...d, nameKey: nameKeyFor(d.type, d.name) });

const geo = (lat: number | null, lng: number | null) => (lat === null || lng === null ? {} : { _geo: { lat, lng } });

/** Live team ids, resolved to their canonical (Wikidata) team when a provider team is linked. */
const liveTeamsCte = (sql: Sql) => sql`
  lf as (
    select home_team_id as tid from fixtures where ${liveFixture(sql)}
    union select away_team_id from fixtures where ${liveFixture(sql)}
  ),
  live_teams as (
    select distinct coalesce(w.id, lf.tid) as id from lf
    left join entity_xref x on x.entity_id = lf.tid and x.provider = 'wikidata' and x.entity_type = 'team'
    left join teams w on w.wikidata_qid = x.provider_id
  )`;

export async function teamDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const aliases = await wikidataAliases();
  const rows = await sql<{ id: string; name: string; short_name: string; iso2: string | null; notability: number; qid: string | null; league_name: string | null; is_live: boolean }[]>`
    with ${liveTeamsCte(sql)}
    select t.id, t.name, t.short_name, c.iso2, t.notability, t.wikidata_qid as qid,
      (select l.name from league_teams lt join leagues l on l.id = lt.league_id where lt.team_id = t.id order by lt.season desc, l.tier asc nulls last limit 1) as league_name,
      exists (select 1 from live_teams lv where lv.id = t.id) as is_live
    from teams t left join countries c on c.id = t.country_id
    where (t.wikidata_qid is not null
      or not exists (select 1 from entity_xref x where x.entity_id = t.id and x.provider = 'wikidata' and x.entity_type = 'team'))
      ${id ? sql`and t.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("team", r.id), id: r.id, type: "team", name: r.name,
    aliases: derivedAliases(r.name, [r.short_name, ...(r.qid ? (aliases[r.qid] ?? []) : [])]),
    countryIso2: r.iso2, leagueName: r.league_name, teamName: null, notability: r.notability, isLive: r.is_live,
    subtitle: r.league_name,
  }));
}

export async function playerDocs(sql: Sql, id?: string, onBatch?: (docs: SearchDoc[]) => Promise<void>): Promise<SearchDoc[]> {
  const q = sql<{ id: string; known_as: string; full_name: string; iso2: string | null; notability: number; team_name: string | null; position: string }[]>`
    select p.id, p.known_as, p.full_name, c.iso2, p.notability, t.name as team_name, p.position
    from players p left join countries c on c.id = p.nationality_country_id left join teams t on t.id = p.current_team_id
    ${id ? sql`where p.id = ${id}` : sql``}`;
  const map = (r: { id: string; known_as: string; full_name: string; iso2: string | null; notability: number; team_name: string | null; position: string }): SearchDoc => withKey({
    uid: uidOf("player", r.id), id: r.id, type: "player", name: r.known_as, aliases: derivedAliases(r.known_as, [r.full_name]),
    countryIso2: r.iso2, leagueName: null, teamName: r.team_name, notability: r.notability, isLive: false,
    subtitle: [r.team_name, r.position !== "UNK" ? r.position : null].filter(Boolean).join(" · ") || null,
  });
  if (!onBatch) return (await q).map(map);
  for await (const rows of q.cursor(5000)) await onBatch(rows.map(map));
  return [];
}

export async function coachDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; full_name: string; iso2: string | null; team_name: string | null; n: number }[]>`
    select co.id, co.full_name, c.iso2,
      (select t.name from coach_career cc join teams t on t.id = cc.team_id where cc.coach_id = co.id order by cc.start_year desc nulls last limit 1) as team_name,
      (select count(*) from coach_career cc where cc.coach_id = co.id)::int as n
    from coaches co left join countries c on c.id = co.nationality_country_id ${id ? sql`where co.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("coach", r.id), id: r.id, type: "coach", name: r.full_name, aliases: derivedAliases(r.full_name),
    countryIso2: r.iso2, leagueName: null, teamName: r.team_name, notability: r.n, isLive: false, subtitle: r.team_name,
  }));
}

export async function leagueDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; name: string; short_name: string | null; iso2: string | null; country_name: string | null; tier: number | null; n: number }[]>`
    select l.id, l.name, l.short_name, c.iso2, c.name as country_name, l.tier,
      coalesce((select max(t.notability) from league_teams lt join teams t on t.id = lt.team_id where lt.league_id = l.id), 0)::int as n
    from leagues l left join countries c on c.id = l.country_id
    where exists (select 1 from league_teams lt where lt.league_id = l.id) ${id ? sql`and l.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("league", r.id), id: r.id, type: "league", name: r.name, aliases: derivedAliases(r.name, [r.short_name]),
    countryIso2: r.iso2, leagueName: null, teamName: null, notability: r.n + (r.tier === 1 ? 50 : 0), isLive: false, subtitle: r.country_name,
  }));
}

export async function countryDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; iso2: string; name: string; n: number }[]>`
    select c.id, c.iso2, c.name, (select count(*) from teams t where t.country_id = c.id)::int as n from countries c ${id ? sql`where c.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("country", r.id), id: r.iso2, type: "country", name: r.name, aliases: [r.iso2],
    countryIso2: r.iso2, leagueName: null, teamName: null, notability: r.n, isLive: false, subtitle: null,
  }));
}

export async function fixtureDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; home: string; away: string; hs: string; as: string; hg: number | null; ag: number | null; elapsed: number | null; league: string; iso2: string | null }[]>`
    select f.id, h.name as home, a.name as away, h.short_name as hs, a.short_name as "as", f.home_goals as hg, f.away_goals as ag, f.elapsed,
      l.name as league, c.iso2
    from fixtures f join teams h on h.id = f.home_team_id join teams a on a.id = f.away_team_id join leagues l on l.id = f.league_id
    left join countries c on c.id = l.country_id
    where ${liveFixture(sql, "f")} ${id ? sql`and f.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("fixture", r.id), id: r.id, type: "fixture", name: `${r.home} – ${r.away}`, aliases: [r.home, r.away, `${r.hs} ${r.as}`, ...derivedAliases(r.home), ...derivedAliases(r.away)],
    countryIso2: r.iso2, leagueName: r.league, teamName: null, notability: 1000, isLive: true,
    subtitle: `${r.hs} ${r.hg ?? 0}–${r.ag ?? 0} ${r.as}${r.elapsed !== null ? ` · ${r.elapsed}'` : ""}`,
  }));
}

export async function momentDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; label: string; title: string; home_name: string; away_name: string; sort: number }[]>`
    select m.id, m.label, s.title, s.home_name, s.away_name, m.sort from sim_moments m join sim_sources s on s.id = m.source_id
    ${id ? sql`where m.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("moment", r.id), id: r.id, type: "moment", name: r.label, aliases: [r.title],
    countryIso2: null, leagueName: null, teamName: `${r.home_name} ${r.away_name}`, notability: 0, isLive: false, subtitle: r.title,
  }));
}

export async function pitchDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; name: string; area_label: string; lat: number | null; lng: number | null; claimed: boolean }[]>`
    select id, name, area_label, st_y(geom::geometry) as lat, st_x(geom::geometry) as lng, is_claimed as claimed from pitches ${id ? sql`where id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("pitch", r.id), id: r.id, type: "pitch", name: r.name, aliases: r.area_label ? [r.area_label] : [],
    countryIso2: null, leagueName: null, teamName: null, notability: r.claimed ? 1 : 0, isLive: false, subtitle: r.area_label || null, ...geo(r.lat, r.lng),
  }));
}

export async function amTeamDocs(sql: Sql, id?: string): Promise<SearchDoc[]> {
  const rows = await sql<{ id: string; name: string; short_code: string; home_label: string; lat: number | null; lng: number | null; n: number }[]>`
    select t.id, t.name, t.short_code, t.home_label, st_y(t.home_geom::geometry) as lat, st_x(t.home_geom::geometry) as lng,
      (select count(*) from am_team_members m where m.team_id = t.id)::int as n
    from am_teams t where t.deleted_at is null ${id ? sql`and t.id = ${id}` : sql``}`;
  return rows.map((r) => withKey({
    uid: uidOf("am_team", r.id), id: r.id, type: "am_team", name: r.name, aliases: [r.short_code, r.home_label].filter(Boolean),
    countryIso2: null, leagueName: null, teamName: null, notability: r.n, isLive: false, subtitle: r.home_label || null, ...geo(r.lat, r.lng),
  }));
}

export const BUILDERS: Record<SearchType, (sql: Sql, id?: string) => Promise<SearchDoc[]>> = {
  team: teamDocs,
  player: (sql, id) => playerDocs(sql, id),
  coach: coachDocs,
  league: leagueDocs,
  country: countryDocs,
  fixture: fixtureDocs,
  moment: momentDocs,
  pitch: pitchDocs,
  am_team: amTeamDocs,
};

/** Countries are addressed by ISO2 in the app but by uuid in the DB/events. */
export async function countryUuid(sql: Sql, idOrIso: string): Promise<string | null> {
  if (/^[A-Za-z]{2}$/.test(idOrIso)) {
    const [r] = await sql<{ id: string }[]>`select id from countries where iso2 = ${idOrIso.toUpperCase()}`;
    return r?.id ?? null;
  }
  return idOrIso;
}
