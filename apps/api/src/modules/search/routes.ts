import type { FastifyInstance } from "fastify";
import { Meilisearch } from "meilisearch";
import { GROUP_TYPES, SEARCH_GROUPS, SearchQuery, err, parsePrefix, type SearchDoc, type SearchGroup, type SearchHit, type SearchResponse, type SearchType } from "@pw/contracts";
import { env } from "@pw/runtime";
import type { Deps } from "../../lib/deps.ts";
import { query } from "../../lib/http.ts";

export const searchIndexName = () => env.str("MEILI_INDEX", "entities");

let client: Meilisearch | null = null;
const meili = () =>
  (client ??= new Meilisearch({ host: env.str("MEILI_URL", "http://localhost:7700"), apiKey: process.env.MEILI_MASTER_KEY || undefined }));

const GEO_GROUPS: SearchGroup[] = ["pitches", "amTeams"];

/** Groups to query: all (palette order) or those containing the requested types. */
export function groupsFor(types: SearchType[] | null): Array<{ group: SearchGroup; types: SearchType[] }> {
  return SEARCH_GROUPS.map((g) => ({ group: g, types: GROUP_TYPES[g].filter((t) => !types || types.includes(t)) })).filter((g) => g.types.length);
}

/** GET /search — Meilisearch proxy returning grouped results in palette order (§11.5, §13). */
export default async function searchRoutes(app: FastifyInstance, _deps: Deps): Promise<void> {
  app.get("/search", async (req, reply) => {
    const t0 = performance.now();
    const input = query(req, SearchQuery);
    const parsed = parsePrefix(input.q);
    const types = parsed.types ?? input.types ?? null;
    const groups = groupsFor(types);
    const hasGeo = input.lat !== undefined && input.lng !== undefined;
    if (!parsed.q && !hasGeo) return reply.send({ q: parsed.q, types, groups: [], tookMs: 0 } satisfies SearchResponse);
    const queries = groups
      .filter((g) => parsed.q || GEO_GROUPS.includes(g.group))
      .map((g) => ({
        group: g.group,
        req: {
          indexUid: searchIndexName(),
          q: parsed.q,
          filter: [`type IN [${g.types.join(", ")}]`],
          limit: input.limit,
          attributesToRetrieve: ["id", "type", "name", "subtitle", "countryIso2", "isLive"],
          ...(hasGeo && GEO_GROUPS.includes(g.group) ? { sort: [`_geoPoint(${input.lat}, ${input.lng}):asc`] } : {}),
        },
      }));
    let results;
    try {
      results = await meili().multiSearch({ queries: queries.map((x) => x.req) });
    } catch (e) {
      req.log.warn({ e }, "meilisearch unavailable");
      throw err("UNAVAILABLE", "Search is temporarily unavailable");
    }
    const out: SearchResponse["groups"] = [];
    results.results.forEach((r, i) => {
      const hits = (r.hits as Array<Partial<SearchDoc> & { _geoDistance?: number }>).map(
        (h): SearchHit => ({
          id: String(h.id),
          type: h.type as SearchType,
          name: String(h.name),
          subtitle: h.subtitle ?? null,
          countryIso2: h.countryIso2 ?? null,
          isLive: !!h.isLive,
          distanceKm: typeof h._geoDistance === "number" ? Math.round(h._geoDistance / 100) / 10 : null,
        }),
      );
      if (hits.length) out.push({ group: queries[i]!.group, hits });
    });
    return reply.header("cache-control", "no-store").send({ q: parsed.q, types, groups: out, tookMs: Math.round((performance.now() - t0) * 10) / 10 } satisfies SearchResponse);
  });
}
