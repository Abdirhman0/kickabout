import type { FastifyInstance } from "fastify";
import { Queue } from "bullmq";
import {
  err,
  QUEUES,
  SimMomentsQuery,
  SimSourcesQuery,
  type SimBuildResponse,
  type SimClipResponse,
  type SimJob,
  type SimMoment,
  type SimSource,
} from "@pw/contracts";
import { orm, simClips, simMoments, simSources } from "@pw/db";
import { storage } from "@pw/runtime";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, params, query, writeLimit } from "../../lib/http.ts";

const { and, asc, count, eq, sql } = orm;

/** Presigned clip URLs are valid for 10 minutes (PLAN §8.4). */
export const CLIP_URL_TTL_S = 600;

type SourceRow = typeof simSources.$inferSelect;

function sourceDto(r: SourceRow, momentCount: number): SimSource {
  return {
    id: r.id,
    provider: r.provider,
    providerMatchId: r.providerMatchId,
    title: r.title,
    homeName: r.homeName,
    awayName: r.awayName,
    matchDate: r.matchDate ?? null,
    fps: r.fps,
    hasEvents: r.hasEvents,
    licenseNote: r.licenseNote,
    fixtureId: r.fixtureId ?? null,
    momentCount,
  };
}

/** One queue handle per Redis connection (the api shares a single connection per process / test harness). */
const queues = new WeakMap<object, Queue<SimJob>>();
export function simQueue(deps: Deps): Queue<SimJob> {
  let q = queues.get(deps.redis);
  if (!q) {
    q = new Queue<SimJob>(QUEUES.sim, { connection: deps.redis });
    queues.set(deps.redis, q);
  }
  return q;
}

/** sim routes — owned by the sim workstream (see docs/PLAN.md §8.4). */
export default async function simRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  const listMoments = async (
    where: ReturnType<typeof and> | undefined,
    limit: number,
  ): Promise<SimMoment[]> => {
    const rows = await db
      .select({
        m: simMoments,
        s: { provider: simSources.provider, title: simSources.title },
        c: { id: simClips.id, status: simClips.status },
      })
      .from(simMoments)
      .innerJoin(simSources, eq(simSources.id, simMoments.sourceId))
      .leftJoin(simClips, eq(simClips.momentId, simMoments.id))
      .where(where)
      .orderBy(
        asc(simSources.provider),
        sql`${simSources.matchDate} desc nulls last`,
        asc(simSources.title),
        asc(simMoments.sort),
      )
      .limit(limit);
    return rows.map(({ m, s, c }) => ({
      id: m.id,
      sourceId: m.sourceId,
      provider: s.provider,
      sourceTitle: s.title,
      kind: m.kind,
      period: m.period,
      tStartMs: m.tStartMs,
      tEndMs: m.tEndMs,
      label: m.label,
      teamSide: m.teamSide,
      sort: m.sort,
      clip: c?.id ? { id: c.id, status: c.status } : null,
    }));
  };

  app.get("/sim/sources", async (req) => {
    const q = query(req, SimSourcesQuery);
    const rows = await db
      .select({ s: simSources, n: count(simMoments.id) })
      .from(simSources)
      .leftJoin(simMoments, eq(simMoments.sourceId, simSources.id))
      .where(q.provider ? eq(simSources.provider, q.provider) : undefined)
      .groupBy(simSources.id)
      .orderBy(asc(simSources.provider), sql`${simSources.matchDate} desc nulls last`, asc(simSources.title));
    return rows.map((r) => sourceDto(r.s, Number(r.n)));
  });

  app.get("/sim/sources/:id/moments", async (req) => {
    const { id } = params(req, IdParam);
    const [src] = await db.select({ id: simSources.id }).from(simSources).where(eq(simSources.id, id));
    if (!src) throw err("NOT_FOUND", "Source not found");
    return listMoments(eq(simMoments.sourceId, id), 500);
  });

  /** Flat catalog for the Historic Moments page (additive to §8.4): filter by provider / kind / source. */
  app.get("/sim/moments", async (req) => {
    const q = query(req, SimMomentsQuery);
    const conds = [
      q.provider ? eq(simSources.provider, q.provider) : undefined,
      q.kind ? eq(simMoments.kind, q.kind) : undefined,
      q.sourceId ? eq(simMoments.sourceId, q.sourceId) : undefined,
    ].filter((c) => c !== undefined);
    return listMoments(conds.length ? and(...conds) : undefined, q.limit);
  });

  app.post("/sim/moments/:id/build", { config: writeLimit }, async (req): Promise<SimBuildResponse> => {
    const { id } = params(req, IdParam);
    const [moment] = await db.select({ id: simMoments.id }).from(simMoments).where(eq(simMoments.id, id));
    if (!moment) throw err("NOT_FOUND", "Moment not found");
    const requester = req.user?.id ?? null;

    // Insert-or-get in one statement; a ready clip is returned as-is (idempotent, no job).
    const [row] = await db
      .insert(simClips)
      .values({ momentId: id, status: "queued", requestedBy: requester })
      .onConflictDoUpdate({
        target: simClips.momentId,
        set: {
          status: sql`case when ${simClips.status} = 'failed' then 'queued'::sim_clip_status else ${simClips.status} end`,
          error: sql`case when ${simClips.status} = 'failed' then null else ${simClips.error} end`,
          requestedBy: requester ? sql`${requester}::uuid` : sql`${simClips.requestedBy}`,
        },
      })
      .returning({ id: simClips.id, status: simClips.status });
    if (!row) throw err("INTERNAL", "Clip row not created");
    if (row.status === "ready") return { clipId: row.id, status: "ready" };

    // jobId = clipId: BullMQ ignores duplicates while the job exists, so repeated clicks never double-build.
    await simQueue(deps).add(
      "build",
      { momentId: id },
      { jobId: row.id, attempts: 1, removeOnComplete: true, removeOnFail: true },
    );
    return { clipId: row.id, status: row.status };
  });

  app.get("/sim/clips/:id", async (req): Promise<SimClipResponse> => {
    const { id } = params(req, IdParam);
    const [c] = await db.select().from(simClips).where(eq(simClips.id, id));
    if (!c) throw err("NOT_FOUND", "Clip not found");
    const url =
      c.status === "ready" && c.objectKey ? await storage.presign(c.objectKey, CLIP_URL_TTL_S) : null;
    return {
      id: c.id,
      momentId: c.momentId,
      status: c.status,
      url,
      error: c.error ?? null,
      fps: c.fps,
      frameCount: c.frameCount ?? null,
    };
  });

  app.addHook("onClose", async () => {
    const q = queues.get(deps.redis);
    if (q) {
      queues.delete(deps.redis);
      await q.close();
    }
  });
}
