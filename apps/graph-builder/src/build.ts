// Stage 4: world tier (§10.2) → deterministic seeds + ForceAtlas2 (§10.3) → binary artifacts in MinIO.
import Graph from "graphology";
import { createDb } from "@pw/db";
import { storage } from "@pw/runtime";
import { EDGE_TYPES, GRAPH_KEYS, NODE_TYPES, encodeEdges, encodeNodes, type EdgeType, type GraphMeta, type NodeType } from "@pw/contracts";
import { type SeedNode, WORLD_CAP, nodeSize, runForceAtlas2, seedPositions, selectThreshold } from "./layout.ts";
import { CURRENT_SEASON, FIRST_SEASON } from "./transform.ts";

type Log = (msg: string, extra?: Record<string, unknown>) => void;

interface WNode { id: string; type: NodeType; label: string; parent: string | null; lon?: number; lat?: number; notability: number; tier?: number | null }
interface WEdge { s: string; t: string; type: EdgeType; start: number; end: number }

/** Contiguous season ranges: [2001,2002,2003,2007] → [[2001,2003],[2007,2007]]. */
export function seasonRanges(seasons: number[]): Array<[number, number]> {
  const s = [...new Set(seasons)].sort((a, b) => a - b);
  const out: Array<[number, number]> = [];
  for (const y of s) {
    const last = out[out.length - 1];
    if (last && y === last[1] + 1) last[1] = y;
    else out.push([y, y]);
  }
  return out;
}

export async function buildWorld(opts: { log: Log; databaseUrl?: string; cap?: number }) {
  const { sql, close } = createDb(opts.databaseUrl, { max: 2 });
  try {
    const countries = await sql<{ id: string; name: string; lon: number | null; lat: number | null }[]>`
      select id, name, st_x(centroid::geometry) as lon, st_y(centroid::geometry) as lat from countries order by iso2`;
    const leagues = await sql<{ id: string; name: string; country_id: string | null; tier: number | null }[]>`
      select id, name, country_id, tier from leagues where exists (select 1 from league_teams lt where lt.league_id = leagues.id) order by wikidata_qid`;
    const clubs = await sql<{ id: string; name: string; country_id: string | null; notability: number; league_id: string | null }[]>`
      select t.id, t.name, t.country_id, t.notability,
        (select lt.league_id from league_teams lt join leagues l on l.id = lt.league_id where lt.team_id = t.id
          order by lt.season desc, l.tier asc nulls last limit 1) as league_id
      from teams t where t.wikidata_qid is not null order by t.wikidata_qid`;
    const leagueTeams = await sql<{ league_id: string; team_id: string; seasons: number[] }[]>`
      select league_id, team_id, array_agg(season order by season) as seasons from league_teams group by league_id, team_id`;
    const coaches = await sql<{ id: string; name: string; last_team: string | null }[]>`
      select c.id, c.full_name as name,
        (select cc.team_id from coach_career cc where cc.coach_id = c.id order by cc.start_year desc nulls last limit 1) as last_team
      from coaches c where exists (select 1 from coach_career cc where cc.coach_id = c.id) order by c.wikidata_qid`;
    const players = await sql<{ id: string; name: string; notability: number; parent: string | null; tier1: boolean }[]>`
      select p.id, p.known_as as name, p.notability,
        coalesce(p.current_team_id, (select pc.team_id from player_career pc where pc.player_id = p.id order by pc.start_year desc nulls last limit 1)) as parent,
        exists (select 1 from league_teams lt join leagues l on l.id = lt.league_id
          where lt.team_id = p.current_team_id and lt.season = ${CURRENT_SEASON} and l.tier = 1) as tier1
      from players p where exists (select 1 from player_career pc where pc.player_id = p.id) order by p.wikidata_qid`;

    const leagueSet = new Set(leagues.map((l) => l.id));
    const fixed = countries.length + leagues.length + clubs.length + coaches.length;
    const sel = selectThreshold(players, fixed, opts.cap ?? WORLD_CAP);
    const chosen = players.filter((p) => p.notability >= sel.threshold || (!sel.tier1Filtered && p.tier1));
    opts.log("world tier", { countries: countries.length, leagues: leagues.length, clubs: clubs.length, coaches: coaches.length, playersTotal: players.length, ...sel });

    const nodes: WNode[] = [
      ...countries.map((c) => ({ id: c.id, type: "country" as const, label: c.name, parent: null, lon: c.lon ?? 0, lat: c.lat ?? 0, notability: 0 })),
      ...leagues.map((l) => ({ id: l.id, type: "league" as const, label: l.name, parent: l.country_id, notability: 0, tier: l.tier })),
      ...clubs.map((c) => ({ id: c.id, type: "club" as const, label: c.name, parent: c.league_id && leagueSet.has(c.league_id) ? c.league_id : c.country_id, notability: c.notability })),
      ...coaches.map((c) => ({ id: c.id, type: "coach" as const, label: c.name, parent: c.last_team, notability: 0 })),
      ...chosen.map((p) => ({ id: p.id, type: "player" as const, label: p.name, parent: p.parent, notability: p.notability })),
    ];
    const inGraph = new Set(nodes.map((n) => n.id));
    for (const n of nodes) if (n.parent && !inGraph.has(n.parent)) n.parent = null;

    // ── edges ──────────────────────────────────────────────────────────────
    const edges: WEdge[] = [];
    for (const l of leagues) if (l.country_id) edges.push({ s: l.id, t: l.country_id, type: "IN_COUNTRY", start: 0, end: 0 });
    for (const c of clubs) if (c.country_id) edges.push({ s: c.id, t: c.country_id, type: "CLUB_COUNTRY", start: 0, end: 0 });
    for (const lt of leagueTeams) {
      if (!inGraph.has(lt.league_id) || !inGraph.has(lt.team_id)) continue;
      // membership known only for the current season (P118 without qualifiers) → undated, always active
      if (lt.seasons.length === 1 && lt.seasons[0] === CURRENT_SEASON) {
        edges.push({ s: lt.team_id, t: lt.league_id, type: "IN_LEAGUE", start: 0, end: 0 });
        continue;
      }
      for (const [a, b] of seasonRanges(lt.seasons)) edges.push({ s: lt.team_id, t: lt.league_id, type: "IN_LEAGUE", start: a, end: b === CURRENT_SEASON ? 0 : b });
    }
    const chosenIds = new Set(chosen.map((p) => p.id));
    const careers = await sql<{ player_id: string; team_id: string; start_year: number | null; end_year: number | null }[]>`
      select player_id, team_id, start_year, end_year from player_career order by player_id, start_year nulls first, team_id`;
    for (const c of careers) {
      if (!chosenIds.has(c.player_id) || !inGraph.has(c.team_id)) continue;
      edges.push({ s: c.player_id, t: c.team_id, type: "PLAYED_FOR", start: c.start_year ?? 0, end: c.end_year ?? 0 });
    }
    const cc = await sql<{ coach_id: string; team_id: string; start_year: number | null; end_year: number | null }[]>`
      select coach_id, team_id, start_year, end_year from coach_career order by coach_id, start_year nulls first, team_id`;
    for (const c of cc) if (inGraph.has(c.coach_id) && inGraph.has(c.team_id)) edges.push({ s: c.coach_id, t: c.team_id, type: "COACHED", start: c.start_year ?? 0, end: c.end_year ?? 0 });
    return { nodes, edges, threshold: sel.threshold };
  } finally {
    await close();
  }
}

export function layoutWorld(nodes: WNode[], edges: WEdge[], iterations = 300, log?: Log) {
  const seeds = seedPositions(nodes as SeedNode[]);
  const g = new Graph({ type: "undirected", multi: false, allowSelfLoops: false });
  for (const n of nodes) {
    const p = seeds.get(n.id)!;
    g.addNode(n.id, { x: p.x, y: p.y, size: nodeSize(n.type, n.notability, n.tier ?? null), fixed: n.type === "country" });
  }
  for (const e of edges) if (e.s !== e.t && !g.hasEdge(e.s, e.t)) g.addEdge(e.s, e.t);
  const t0 = Date.now();
  runForceAtlas2(g, iterations);
  log?.("forceatlas2 done", { iterations, ms: Date.now() - t0, nodes: g.order, layoutEdges: g.size });
  return g;
}

export function encodeWorld(nodes: WNode[], edges: WEdge[], g: Graph, threshold: number) {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const n = nodes.length;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  const size = new Float32Array(n);
  const idIndex = new Uint32Array(n);
  const type = new Uint8Array(n);
  nodes.forEach((node, i) => {
    const a = g.getNodeAttributes(node.id) as { x: number; y: number; size: number };
    x[i] = a.x;
    y[i] = a.y;
    size[i] = a.size;
    idIndex[i] = i;
    type[i] = NODE_TYPES.indexOf(node.type);
  });
  const m = edges.length;
  const src = new Uint32Array(m);
  const dst = new Uint32Array(m);
  const start = new Uint16Array(m);
  const end = new Uint16Array(m);
  const etype = new Uint8Array(m);
  edges.forEach((e, i) => {
    src[i] = index.get(e.s)!;
    dst[i] = index.get(e.t)!;
    start[i] = e.start;
    end[i] = e.end;
    etype[i] = EDGE_TYPES.indexOf(e.type);
  });
  const version = `${new Date().toISOString().slice(0, 10)}-${n}-${m}`;
  const meta: GraphMeta = {
    version,
    generatedAt: new Date().toISOString(),
    nodeCount: n,
    edgeCount: m,
    notabilityThreshold: threshold,
    seasons: { min: FIRST_SEASON, max: CURRENT_SEASON },
    ids: nodes.map((x) => x.id),
    labels: nodes.map((x) => x.label),
  };
  return {
    nodesBin: Buffer.from(encodeNodes({ x, y, size, idIndex, type })),
    edgesBin: Buffer.from(encodeEdges({ src, dst, start, end, type: etype })),
    meta,
  };
}

export async function runLayout(opts: { log: Log; iterations?: number; databaseUrl?: string }) {
  const t0 = Date.now();
  const { nodes, edges, threshold } = await buildWorld(opts);
  const g = layoutWorld(nodes, edges, opts.iterations ?? 300, opts.log);
  const { nodesBin, edgesBin, meta } = encodeWorld(nodes, edges, g, threshold);
  const metaJson = JSON.stringify(meta);
  // MinIO occasionally resets connections under load: retry each upload (the layout itself took minutes)
  const put = async (key: string, body: Buffer | string, type: string) => {
    for (let a = 1; ; a++) {
      try {
        return await storage.put(key, body, type, { CacheControl: "public, max-age=300" });
      } catch (e) {
        if (a >= 5) throw e;
        opts.log("upload retry", { key, attempt: a, error: (e as Error).message });
        await new Promise((r) => setTimeout(r, 2000 * a));
      }
    }
  };
  // meta last: the manifest only advertises a version once its binaries are in place
  await put(GRAPH_KEYS.nodes, nodesBin, "application/octet-stream");
  await put(GRAPH_KEYS.edges, edgesBin, "application/octet-stream");
  await put(GRAPH_KEYS.meta, metaJson, "application/json");
  const counts = Object.fromEntries(NODE_TYPES.map((t) => [t, nodes.filter((x) => x.type === t).length]));
  opts.log("graph exported", { version: meta.version, nodes: meta.nodeCount, edges: meta.edgeCount, threshold, counts, bytes: { nodes: nodesBin.length, edges: edgesBin.length, meta: metaJson.length }, ms: Date.now() - t0 });
  return meta;
}
