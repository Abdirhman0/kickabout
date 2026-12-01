import type { FastifyInstance } from "fastify";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { Meilisearch } from "meilisearch";
import { amTeams, fixtures, pitches, replayRuns, type DbOrTx } from "@pw/db";
import { hideDemo } from "../../lib/settings.ts";
import { GROUP_TYPES, LIVE_STATUSES, SEARCH_GROUPS, SearchQuery, err, parsePrefix, type SearchDoc, type SearchGroup, type SearchHit, type SearchResponse, type SearchType } from "@pw/contracts";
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

/**
 * Of the given fixture ids, those that are live right now (live status, and not frozen in a stopped replay run).
 * The index follows ev:fixture with a few seconds of lag; the palette must never offer a fixture that is gone.
 */
export async function liveFixtureIds(db: DbOrTx, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db
    .select({ id: fixtures.id })
    .from(fixtures)
    .leftJoin(replayRuns, eq(replayRuns.id, fixtures.replayRunId))
    .where(and(inArray(fixtures.id, ids), inArray(fixtures.status, LIVE_STATUSES), or(isNull(fixtures.replayRunId), eq(replayRuns.status, "running"))));
  return new Set(rows.map((r) => r.id));
}

/** Of the given pitch / amateur-team hits, the ids that are demo rows. */
async function demoIds(db: DbOrTx, hits: SearchHit[]): Promise<Set<string>> {
  const uuid = /^[0-9a-f-]{36}$/i;
  const p = hits.filter((h) => h.type === "pitch" && uuid.test(h.id)).map((h) => h.id);
  const t = hits.filter((h) => h.type === "am_team" && uuid.test(h.id)).map((h) => h.id);
  const out = new Set<string>();
  if (p.length) for (const r of await db.select({ id: pitches.id }).from(pitches).where(and(inArray(pitches.id, p), eq(pitches.isDemo, true)))) out.add(r.id);
  if (t.length) for (const r of await db.select({ id: amTeams.id }).from(amTeams).where(and(inArray(amTeams.id, t), eq(amTeams.isDemo, true)))) out.add(r.id);
  return out;
}

/** GET /search —Meilisearch proxy returning grouped results in palette order (§11.5, §13). */
export default async function searchRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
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
    // "Hide demo content": the index still holds demo pitches/teams, so drop them here
    if (out.some((g) => g.group === "pitches" || g.group === "amTeams") && (await hideDemo(deps.db))) {
      const demo = await demoIds(deps.db, out.flatMap((g) => (g.group === "pitches" || g.group === "amTeams" ? g.hits : [])));
      for (const g of out) g.hits = g.hits.filter((h) => !demo.has(h.id));
      for (let i = out.length - 1; i >= 0; i--) if (!out[i]!.hits.length) out.splice(i, 1);
    }
    const live = out.find((g) => g.group === "live");
    if (live) {
      const ok = await liveFixtureIds(deps.db, live.hits.map((h) => h.id));
      live.hits = live.hits.filter((h) => ok.has(h.id));
      if (!live.hits.length) out.splice(out.indexOf(live), 1);
    }
    return reply.header("cache-control", "no-store").send({ q: parsed.q, types, groups: out, tookMs: Math.round((performance.now() - t0) * 10) / 10 } satisfies SearchResponse);
  });
}
