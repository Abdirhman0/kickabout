// Detail tier (§10.2): a node's neighborhood (≤ 2 hops) computed from Postgres, optionally per season.
import { err, type EdgeType, type GraphEdge, type GraphNode, type Neighborhood, type NodeType } from "@pw/contracts";
import type { Sql } from "../../lib/deps.ts";
import { CURRENT_SEASON } from "../reference/queries.ts";

export const MAX_NODES = 600;
const LIMITS = { hop1: 80, hop2: 20 };

interface N { id: string; type: NodeType; label: string }
interface E { source: string; target: string; type: EdgeType; start: number | null; end: number | null }

export async function nodeType(sql: Sql, id: string): Promise<N | null> {
  const [r] = await sql<{ type: NodeType; label: string }[]>`
    select 'country' as type, name as label from countries where id = ${id}
    union all select 'league', name from leagues where id = ${id}
    union all select 'club', name from teams where id = ${id}
    union all select 'player', known_as from players where id = ${id}
    union all select 'coach', full_name from coaches where id = ${id}
    limit 1`;
  return r ? { id, type: r.type, label: r.label } : null;
}

/** Direct neighbors of one node. With a season, dated relations must satisfy start ≤ season ≤ coalesce(end, current). */
export async function neighbors(sql: Sql, n: N, season: number | null, limit: number): Promise<{ nodes: N[]; edges: E[] }> {
  const nodes: N[] = [];
  const edges: E[] = [];
  const add = (m: N, e: E) => {
    nodes.push(m);
    edges.push(e);
  };
  const active = season === null ? sql`true` : sql`start_year is not null and start_year <= ${season} and coalesce(end_year, ${CURRENT_SEASON}) >= ${season}`;
  switch (n.type) {
    case "country": {
      const ls = await sql<{ id: string; name: string }[]>`select id, name from leagues where country_id = ${n.id}
        and exists (select 1 from league_teams lt where lt.league_id = leagues.id) order by tier asc nulls last, name limit ${Math.ceil(limit / 2)}`;
      for (const l of ls) add({ id: l.id, type: "league", label: l.name }, { source: l.id, target: n.id, type: "IN_COUNTRY", start: null, end: null });
      const ts = await sql<{ id: string; name: string }[]>`select id, name from teams where country_id = ${n.id} and wikidata_qid is not null order by notability desc limit ${Math.ceil(limit / 2)}`;
      for (const t of ts) add({ id: t.id, type: "club", label: t.name }, { source: t.id, target: n.id, type: "CLUB_COUNTRY", start: null, end: null });
      break;
    }
    case "league": {
      const [c] = await sql<{ id: string; name: string }[]>`select c.id, c.name from leagues l join countries c on c.id = l.country_id where l.id = ${n.id}`;
      if (c) add({ id: c.id, type: "country", label: c.name }, { source: n.id, target: c.id, type: "IN_COUNTRY", start: null, end: null });
      const [{ s } = { s: null }] = await sql<{ s: number | null }[]>`select max(season) as s from league_teams where league_id = ${n.id} ${season === null ? sql`` : sql`and season <= ${season}`}`;
      if (s !== null) {
        const ts = await sql<{ id: string; name: string }[]>`select t.id, t.name from league_teams lt join teams t on t.id = lt.team_id
          where lt.league_id = ${n.id} and lt.season = ${season ?? s} order by t.notability desc limit ${limit}`;
        for (const t of ts) add({ id: t.id, type: "club", label: t.name }, { source: t.id, target: n.id, type: "IN_LEAGUE", start: season ?? s, end: season ?? s });
      }
      break;
    }
    case "club": {
      const [c] = await sql<{ id: string; name: string }[]>`select c.id, c.name from teams t join countries c on c.id = t.country_id where t.id = ${n.id}`;
      if (c) add({ id: c.id, type: "country", label: c.name }, { source: n.id, target: c.id, type: "CLUB_COUNTRY", start: null, end: null });
      const ls = await sql<{ id: string; name: string; min: number; max: number }[]>`
        select l.id, l.name, min(lt.season)::int as min, max(lt.season)::int as max from league_teams lt join leagues l on l.id = lt.league_id
        where lt.team_id = ${n.id} ${season === null ? sql`` : sql`and lt.season = ${season}`} group by l.id, l.name order by max desc limit 6`;
      for (const l of ls) add({ id: l.id, type: "league", label: l.name }, { source: n.id, target: l.id, type: "IN_LEAGUE", start: l.min, end: l.max });
      const ps = await sql<{ id: string; name: string; start_year: number | null; end_year: number | null }[]>`
        select distinct on (p.notability, p.id) p.id, p.known_as as name, pc.start_year, pc.end_year from player_career pc join players p on p.id = pc.player_id
        where pc.team_id = ${n.id} and ${active} order by p.notability desc, p.id, pc.start_year desc limit ${limit}`;
      for (const p of ps) add({ id: p.id, type: "player", label: p.name }, { source: p.id, target: n.id, type: "PLAYED_FOR", start: p.start_year, end: p.end_year });
      const cs = await sql<{ id: string; name: string; start_year: number | null; end_year: number | null }[]>`
        select co.id, co.full_name as name, cc.start_year, cc.end_year from coach_career cc join coaches co on co.id = cc.coach_id
        where cc.team_id = ${n.id} and ${active} order by cc.start_year desc nulls last limit ${Math.ceil(limit / 4)}`;
      for (const x of cs) add({ id: x.id, type: "coach", label: x.name }, { source: x.id, target: n.id, type: "COACHED", start: x.start_year, end: x.end_year });
      break;
    }
    case "player": {
      const ts = await sql<{ id: string; name: string; start_year: number | null; end_year: number | null }[]>`
        select t.id, t.name, pc.start_year, pc.end_year from player_career pc join teams t on t.id = pc.team_id
        where pc.player_id = ${n.id} and ${active} order by pc.start_year asc nulls first limit ${limit}`;
      for (const t of ts) add({ id: t.id, type: "club", label: t.name }, { source: n.id, target: t.id, type: "PLAYED_FOR", start: t.start_year, end: t.end_year });
      break;
    }
    case "coach": {
      const ts = await sql<{ id: string; name: string; start_year: number | null; end_year: number | null }[]>`
        select t.id, t.name, cc.start_year, cc.end_year from coach_career cc join teams t on t.id = cc.team_id
        where cc.coach_id = ${n.id} and ${active} order by cc.start_year asc nulls first limit ${limit}`;
      for (const t of ts) add({ id: t.id, type: "club", label: t.name }, { source: n.id, target: t.id, type: "COACHED", start: t.start_year, end: t.end_year });
      break;
    }
  }
  return { nodes, edges };
}

export async function neighborhood(sql: Sql, id: string, hops: number, season: number | null): Promise<Neighborhood> {
  const focus = await nodeType(sql, id);
  if (!focus) throw err("NOT_FOUND", "Entity not found");
  const dist = new Map<string, number>([[id, 0]]);
  const info = new Map<string, N>([[id, focus]]);
  const edges = new Map<string, E>();
  let frontier: N[] = [focus];
  let truncated = false;
  for (let d = 1; d <= hops && frontier.length; d++) {
    const next: N[] = [];
    for (const n of frontier) {
      const r = await neighbors(sql, n, season, d === 1 ? LIMITS.hop1 : LIMITS.hop2);
      r.edges.forEach((e, i) => {
        const m = r.nodes[i]!;
        if (!dist.has(m.id)) {
          if (dist.size >= MAX_NODES) {
            truncated = true;
            return;
          }
          dist.set(m.id, d);
          info.set(m.id, m);
          next.push(m);
        }
        edges.set(`${e.source}|${e.target}|${e.type}|${e.start}`, e);
      });
    }
    frontier = next;
  }
  const toNode = (n: N): GraphNode => ({ id: n.id, type: n.type, label: n.label, distance: dist.get(n.id)! });
  return {
    focus: toNode(focus),
    hops,
    season,
    nodes: [...info.values()].map(toNode),
    edges: [...edges.values()].filter((e) => dist.has(e.source) && dist.has(e.target)) as GraphEdge[],
    truncated,
  };
}
