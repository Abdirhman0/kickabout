import type { FastifyInstance } from "fastify";
import {
  ConnectQuery,
  DiscoverFeaturedQuery,
  DiscoverTeamQuery,
  err,
  type ConnectNode,
  type ConnectPath,
  type ConnectResponse,
} from "@pw/contracts";
import { logger } from "@pw/runtime";
import type { Deps, Sql } from "../../lib/deps.ts";
import { IdParam, params, query } from "../../lib/http.ts";
import { OPEN_END, type Endpoint, type RawPath } from "./pathfinder.ts";
import {
  FEATURED_COUNTRIES,
  clubNode,
  discoverFeatured,
  discoverPlayer,
  discoverTeam,
  hydrate,
  resolveEndpoint,
  type Hydrated,
} from "./queries.ts";
import { getGraph, type LoadedGraph } from "./store.ts";

const log = logger("discover");
/** Modules are mounted twice (bare + /api); warm the graph once per database handle. */
const warmed = new WeakSet<Sql>();

/**
 * Notability floors for intermediate players, tried in order (DECISIONS D-rows): first only well-known players
 * (≥ 15 Wikidata sitelinks, ~25 k players) so chains stay recognisable; relaxed only when no chain exists within maxHops.
 */
export const NOTABILITY_FLOORS = [15, 5, 0] as const;

export async function connect(
  sql: Sql,
  q: { from: string; to: string; maxHops: number; alternatives: number },
): Promise<ConnectResponse> {
  const t0 = performance.now();
  const [a, b] = await Promise.all([resolveEndpoint(sql, q.from), resolveEndpoint(sql, q.to)]);
  if (!a) throw err("NOT_FOUND", "`from` is not a player or team");
  if (!b) throw err("NOT_FOUND", "`to` is not a player or team");
  const g = await getGraph(sql);
  const toEp = (e: { kind: "player" | "club"; id: string }): Endpoint => {
    const idx = (e.kind === "player" ? g.playerIdx : g.clubIdx).get(e.id);
    // entity created after the graph was loaded: it has no career edges in memory yet
    return { kind: e.kind, idx: idx ?? -1 };
  };
  const from = toEp(a);
  const to = toEp(b);
  let floor: number | null = null;
  let result: ReturnType<LoadedGraph["graph"]["find"]> = {
    found: false,
    reason: "no_career_data",
    expanded: 0,
  };
  if (a.kind === b.kind && a.id === b.id) result = { found: false, reason: "same_entity", expanded: 0 };
  else if (from.idx >= 0 && to.idx >= 0) {
    for (const f of NOTABILITY_FLOORS) {
      result = g.graph.find(from, to, { maxHops: q.maxHops, floor: f, alternatives: q.alternatives });
      floor = f;
      if (result.found || result.reason !== "no_path_within_max_hops") break;
    }
  }
  const paths = result.found ? result.paths : [];
  const playerIds = new Set<string>();
  const clubIds = new Set<string>();
  const idOf = (e: Endpoint) => (e.kind === "player" ? g.playerIds[e.idx]! : g.clubIds[e.idx]!);
  for (const e of [a, b]) (e.kind === "player" ? playerIds : clubIds).add(e.id);
  for (const p of paths) {
    for (const n of p.nodes) (n.kind === "player" ? playerIds : clubIds).add(idOf(n));
    for (const l of p.links) clubIds.add(g.clubIds[l.club]!);
  }
  const h = await hydrate(sql, [...playerIds], [...clubIds]);
  const endpointNode = (e: { kind: "player" | "club"; id: string }): ConnectNode =>
    node(h, e.kind, e.id, null, null);
  const toPath = (p: RawPath): ConnectPath => {
    const nodes: ConnectNode[] = [];
    p.nodes.forEach((n, i) => {
      const prev = i > 0 ? p.links[i - 1]! : null;
      const next = i < p.links.length ? p.links[i]! : null;
      if (n.kind === "club") {
        // a club endpoint is its own link club: show the neighbouring player's years there
        const l = prev ?? next;
        nodes.push(node(h, "club", idOf(n), l ? l.from : null, l ? yearTo(l.to) : null));
      } else nodes.push(node(h, "player", idOf(n), null, null));
      const nn = p.nodes[i + 1];
      if (next && nn && n.kind === "player" && nn.kind === "player")
        nodes.push(node(h, "club", g.clubIds[next.club]!, next.from, yearTo(next.to)));
    });
    return { hops: p.hops, nodes };
  };
  const [best, ...alts] = paths.map(toPath);
  const tookMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    from: endpointNode(a),
    to: endpointNode(b),
    found: result.found,
    hops: result.found ? result.hops : null,
    path: best ?? null,
    alternatives: alts,
    maxHops: q.maxHops,
    notabilityFloor: result.found ? floor : null,
    reason: result.found ? null : result.reason,
    tookMs,
  };
}

const yearTo = (to: number) => (to >= OPEN_END ? null : to);

function node(
  h: Hydrated,
  kind: "player" | "club",
  id: string,
  from: number | null,
  to: number | null,
): ConnectNode {
  if (kind === "player") {
    return (
      h.players.get(id) ?? {
        type: "player",
        id,
        name: "?",
        position: "UNK",
        nationalityIso2: null,
        notability: 0,
      }
    );
  }
  const c = h.clubs.get(id) ?? {
    type: "club" as const,
    id,
    name: "?",
    shortName: "?",
    countryIso2: null,
    logoUrl: null,
  };
  return clubNode(c, from, to);
}

/** Discover routes (PLAN_V2 §4): search-first profiles, featured lists, "How are they connected?". Public, read-only. */
export default async function discoverRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { sql } = deps;
  const cache = { "cache-control": "public, max-age=60" };

  // build the in-memory career graph as soon as the server listens (inject-only tests load it lazily)
  app.addHook("onListen", async () => {
    if (warmed.has(sql)) return;
    warmed.add(sql);
    void getGraph(sql)
      .then((g) =>
        log.info("connect graph loaded", {
          players: g.graph.nPlayers,
          clubs: g.graph.nClubs,
          stints: g.graph.stintCount,
          loadMs: g.loadMs,
        }),
      )
      .catch((e: unknown) => log.error("connect graph load failed", { error: String(e) }));
  });

  app.get("/discover/players/:id", async (req, reply) => {
    const { id } = params(req, IdParam);
    return reply.headers(cache).send(await discoverPlayer(sql, id));
  });

  app.get("/discover/teams/:id", async (req, reply) => {
    const { id } = params(req, IdParam);
    const { season } = query(req, DiscoverTeamQuery);
    return reply.headers(cache).send(await discoverTeam(sql, id, season));
  });

  app.get("/discover/featured", async (req, reply) => {
    const q = query(req, DiscoverFeaturedQuery);
    const countries = q.countries ? [...new Set(q.countries.toUpperCase().split(","))] : FEATURED_COUNTRIES;
    return reply
      .headers({ "cache-control": "public, max-age=300" })
      .send(await discoverFeatured(sql, countries, q.limit));
  });

  app.get("/discover/connect", async (req, reply) => {
    const q = query(req, ConnectQuery);
    return reply.headers({ "cache-control": "public, max-age=300" }).send(await connect(sql, q));
  });
}
