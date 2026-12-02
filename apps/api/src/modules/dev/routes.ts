import type { FastifyInstance, FastifyRequest } from "fastify";
import { Queue } from "bullmq";
import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import {
  DevFetchBody, err, HistoricalReplayBody, QUEUES, ReplayBody, ShowcaseBody, type IngestManualJob, type ReplaySources,
} from "@pw/contracts";
import { ingestSnapshots, showcaseWindows } from "@pw/db";
import {
  budgetConfigFromEnv, buildBudgetStatus, Ledger, listBundleDates, loadHistoricalBundle, providerConfigFromEnv, REPLAY_SPEEDS,
  startReplayRun, stopReplayRun,
} from "@pw/providers";
import type { Deps } from "../../lib/deps.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireRole } from "../../lib/session.ts";

const CALLS: Record<FetchKind, number> = { live: 2, scores: 1, details: 1, reference: 1 };
type FetchKind = "live" | "scores" | "details" | "reference";

/** Dev Panel routes (§8.4): fetch/showcase need DEV_TOOLS=true AND admin; replay (live demo) needs admin only. */
export default async function devRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const ledger = new Ledger(deps.db, budgetConfigFromEnv());
  const providerCfg = providerConfigFromEnv();
  const configured = Boolean(providerCfg.keys[providerCfg.primary]);
  let queue: Queue | null = null;
  const q = () => (queue ??= new Queue(QUEUES.ingestManual, { connection: deps.redis, defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100, attempts: 1 } }));
  app.addHook("onClose", async () => {
    await queue?.close();
  });

  const guard = (req: FastifyRequest) => {
    if (!deps.config.devTools) throw err("DEV_TOOLS_DISABLED", "Dev tools are disabled");
    return requireRole(req, "admin");
  };
  /** Replays (the live demo) and their status: admins only, even with DEV_TOOLS off — replays use no provider calls. */
  const adminOnly = (req: FastifyRequest) => requireRole(req, "admin");
  const enqueue = async (job: IngestManualJob) => (await q().add(job.kind, job)).id ?? null;
  const speedOk = (s: number) => {
    if (!(REPLAY_SPEEDS as readonly number[]).includes(s)) throw err("VALIDATION", `speed must be one of ${REPLAY_SPEEDS.join(", ")}`);
    return s;
  };

  app.get("/dev/budget", async (req) => {
    adminOnly(req);
    return buildBudgetStatus(deps.db, deps.redis, ledger, configured);
  });

  app.post("/dev/fetch", { config: writeLimit }, async (req, reply) => {
    const u = guard(req);
    const b = body(req, DevFetchBody);
    if (!configured) throw err("UNAVAILABLE", "No provider API key configured (APIFOOTBALL_KEY); use historical replay instead");
    if ((await ledger.available("manual")) < CALLS[b.kind]) throw err("BUDGET_EXHAUSTED", "Manual pool has not enough calls left today");
    if (b.kind === "details" && !b.params.ids?.length) throw err("VALIDATION", "params.ids required for details");
    const jobId = await enqueue({ kind: b.kind, params: b.params, requestedBy: u.id });
    return reply.code(202).send({ queued: true, jobId, calls: CALLS[b.kind] });
  });

  // ── showcase windows ─────────────────────────────────────────────────────
  app.post("/dev/showcase", { config: writeLimit }, async (req, reply) => {
    guard(req);
    const b = body(req, ShowcaseBody);
    const reserved = await ledger.reserveShowcase(ledger.cfg.showcaseReserve);
    const start = new Date(b.startUtc);
    const [w] = await deps.db
      .insert(showcaseWindows)
      .values({ startUtc: start, durationMin: b.durationMin, reserveCalls: reserved, usedCalls: 0, status: start.getTime() <= Date.now() ? "active" : "scheduled" })
      .returning();
    return reply.code(201).send({ id: w!.id, startUtc: w!.startUtc.toISOString(), durationMin: w!.durationMin, reserveCalls: w!.reserveCalls, usedCalls: 0, status: w!.status });
  });

  app.delete("/dev/showcase/:id", { config: writeLimit }, async (req, reply) => {
    guard(req);
    const { id } = params(req, IdParam);
    const [w] = await deps.db
      .update(showcaseWindows)
      .set({ status: "cancelled" })
      .where(and(eq(showcaseWindows.id, id), inArray(showcaseWindows.status, ["scheduled", "active"])))
      .returning();
    if (!w) throw err("NOT_FOUND", "No open showcase window with this id");
    await ledger.releaseShowcase(w.reserveCalls - w.usedCalls);
    return reply.code(204).send();
  });

  // ── replay ───────────────────────────────────────────────────────────────
  async function historical(date: string, speed: number, fixtureIds: number[] | undefined, userId: string) {
    const bundle = loadHistoricalBundle(date, fixtureIds);
    if (bundle?.fixtures.length) {
      const runId = await startReplayRun(deps.db, deps.redis, { kind: "historical", date, speed, fixtureIds });
      return { status: 201, body: { runId, kind: "historical", date, speed, fixtures: bundle.fixtures.length, source: "bundle", attribution: bundle.meta.attribution ?? null } };
    }
    if (!configured) throw err("NOT_FOUND", `No historical bundle for ${date} and no provider key to build one. Available: ${listBundleDates().join(", ") || "none"}`);
    if ((await ledger.available("manual")) < 2) throw err("BUDGET_EXHAUSTED", "Building a historical day needs 2 manual calls");
    const jobId = await enqueue({ kind: "historical-build", params: { date, fixtureIds, speed }, requestedBy: userId });
    return { status: 202, body: { queued: true, jobId, kind: "historical", date, speed, source: "provider", calls: 2 } };
  }

  app.get("/dev/replay/sources", async (req): Promise<ReplaySources> => {
    adminOnly(req);
    const rec = await deps.db
      .select({ date: sql<string>`to_char(${ingestSnapshots.fetchedAt} at time zone 'UTC', 'YYYY-MM-DD')`, n: sql<number>`count(*)::int` })
      .from(ingestSnapshots)
      .where(and(eq(ingestSnapshots.httpStatus, 200), inArray(ingestSnapshots.endpoint, ["/fixtures", "/matches"])))
      .groupBy(sql`1`)
      .orderBy(sql`1`);
    return { historicalDates: listBundleDates(), recordedDates: rec.map((r) => ({ date: r.date, snapshots: r.n })), providerConfigured: configured };
  });

  app.post("/dev/replay", { config: writeLimit }, async (req, reply) => {
    const u = adminOnly(req);
    const b = body(req, ReplayBody);
    speedOk(b.speed);
    if (b.kind === "historical") {
      const r = await historical(b.date, b.speed, undefined, u.id);
      return reply.code(r.status).send(r.body);
    }
    const from = new Date(`${b.date}T00:00:00Z`);
    const [c] = await deps.db
      .select({ n: sql<number>`count(*)::int` })
      .from(ingestSnapshots)
      .where(and(gte(ingestSnapshots.fetchedAt, from), lt(ingestSnapshots.fetchedAt, new Date(from.getTime() + 86400e3)), eq(ingestSnapshots.httpStatus, 200)));
    if (!c?.n) throw err("NOT_FOUND", `No recorded snapshots for ${b.date}`);
    const runId = await startReplayRun(deps.db, deps.redis, { kind: "recorded", date: b.date, speed: b.speed });
    return reply.code(201).send({ runId, kind: "recorded", date: b.date, speed: b.speed, snapshots: c.n, source: "recorded" });
  });

  app.post("/dev/replay/historical", { config: writeLimit }, async (req, reply) => {
    const u = adminOnly(req);
    const b = body(req, HistoricalReplayBody);
    const r = await historical(b.date, speedOk(b.speed), b.fixtureIds, u.id);
    return reply.code(r.status).send(r.body);
  });

  app.delete("/dev/replay/:id", { config: writeLimit }, async (req, reply) => {
    adminOnly(req);
    const { id } = params(req, IdParam);
    if (!(await stopReplayRun(deps.db, id))) throw err("NOT_FOUND", "No running replay with this id");
    return reply.code(204).send();
  });
}
