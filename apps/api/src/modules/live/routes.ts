import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { err, FixturesQuery, FollowBody, LiveFixturesQuery, PushSubscribeBody, PushUnsubscribeBody, type FollowItem } from "@pw/contracts";
import { competitionsFromEnv } from "@pw/providers";
import { fixtures, follows, leagues, players, pushSubscriptions, teams, type DbOrTx } from "@pw/db";
import {
  competitionList, fixtureDetail, fixturePulse, fixturesByDate, liveSummaries, resolveCompetitionIds, summariesForRows, zonedToday,
} from "@pw/providers/readmodel";
import type { Deps } from "../../lib/deps.ts";
import { body, IdParam, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";

/** Resolves display labels for follow targets; returns null label when the entity does not exist. */
async function labels(db: DbOrTx, items: { entityType: string; entityId: string }[], useRealCrests: boolean) {
  const ids = (t: string) => items.filter((i) => i.entityType === t).map((i) => i.entityId);
  const out = new Map<string, { label: string; shortLabel: string | null }>();
  const tIds = ids("team");
  if (tIds.length) for (const r of await db.select().from(teams).where(inArray(teams.id, tIds))) out.set(r.id, { label: r.name, shortLabel: r.shortName });
  const lIds = ids("league");
  if (lIds.length) for (const r of await db.select().from(leagues).where(inArray(leagues.id, lIds))) out.set(r.id, { label: r.name, shortLabel: r.shortName });
  const pIds = ids("player");
  if (pIds.length) for (const r of await db.select().from(players).where(inArray(players.id, pIds))) out.set(r.id, { label: r.knownAs, shortLabel: null });
  const fIds = ids("fixture");
  if (fIds.length) {
    const rows = await db.select().from(fixtures).where(inArray(fixtures.id, fIds));
    for (const s of await summariesForRows(db, rows, { useRealCrests }))
      out.set(s.id, { label: `${s.home.name} – ${s.away.name}`, shortLabel: `${s.home.shortName}–${s.away.shortName}` });
  }
  return out;
}

/** Live / reference fixture routes, follows and push subscriptions (§8.4). */
export default async function liveRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const ro = { useRealCrests: deps.config.useRealCrests };

  const tracked = competitionsFromEnv();
  const tzOk = (tz: string | undefined) => {
    if (!tz) return "UTC";
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    } catch {
      throw err("VALIDATION", `Unknown time zone ${tz}`);
    }
  };
  /** null = no filter; [] = filter matched nothing */
  const leagueFilter = async (competition: string | undefined, leagueId: string | undefined): Promise<string[] | null> => {
    if (!competition && !leagueId) return null;
    const ids = competition ? await resolveCompetitionIds(deps.db, competition) : [];
    if (leagueId) ids.push(leagueId);
    return ids;
  };

  // v2: real matches only; replay fixtures only with ?replay=1 (then ONLY replay rows, still tagged source="replay")
  app.get("/fixtures/live", async (req) => {
    const q = query(req, LiveFixturesQuery);
    const leagueIds = await leagueFilter(q.competition, undefined);
    if (leagueIds && !leagueIds.length) return [];
    return liveSummaries(deps.db, { ...ro, replay: q.replay ? "only" : "exclude", leagueIds: leagueIds ?? undefined });
  });

  app.get("/fixtures", async (req) => {
    const q = query(req, FixturesQuery);
    const tz = tzOk(q.tz);
    const followedBy = q.followed ? requireUser(req).id : null;
    const leagueIds = await leagueFilter(q.competition, q.leagueId);
    if (leagueIds && !leagueIds.length) return [];
    return fixturesByDate(deps.db, { ...ro, date: q.date ?? zonedToday(tz), tz, leagueIds: leagueIds ?? undefined, followedBy, replay: q.replay });
  });

  app.get("/competitions", async (req) => {
    const q = query(req, z.object({ tz: z.string().max(64).optional() }));
    return competitionList(deps.db, tracked, { ...ro, tz: tzOk(q.tz) });
  });

  app.get("/fixtures/:id", async (req) => {
    const { id } = params(req, IdParam);
    const d = await fixtureDetail(deps.db, id, ro);
    if (!d) throw err("NOT_FOUND", "Fixture not found");
    return d;
  });

  app.get("/fixtures/:id/pulse", async (req) => {
    const { id } = params(req, IdParam);
    const [f] = await deps.db.select({ id: fixtures.id }).from(fixtures).where(eq(fixtures.id, id)).limit(1);
    if (!f) throw err("NOT_FOUND", "Fixture not found");
    return fixturePulse(deps.db, id);
  });

  // ── follows ──────────────────────────────────────────────────────────────
  app.get("/follows", async (req): Promise<FollowItem[]> => {
    const u = requireUser(req);
    const rows = await deps.db.select().from(follows).where(eq(follows.userId, u.id)).orderBy(desc(follows.createdAt));
    const l = await labels(deps.db, rows, deps.config.useRealCrests);
    return rows.map((r) => ({
      entityType: r.entityType, entityId: r.entityId, createdAt: r.createdAt.toISOString(),
      label: l.get(r.entityId)?.label ?? null, shortLabel: l.get(r.entityId)?.shortLabel ?? null,
    }));
  });

  app.post("/follows", { config: writeLimit }, async (req, reply) => {
    const u = requireUser(req);
    const b = body(req, FollowBody);
    const l = await labels(deps.db, [b], deps.config.useRealCrests);
    if (!l.has(b.entityId)) throw err("NOT_FOUND", `${b.entityType} not found`);
    const [row] = await deps.db.insert(follows).values({ userId: u.id, entityType: b.entityType, entityId: b.entityId }).onConflictDoNothing().returning();
    const createdAt = row?.createdAt ?? new Date();
    return reply.code(201).send({ ...b, createdAt: createdAt.toISOString(), label: l.get(b.entityId)!.label, shortLabel: l.get(b.entityId)!.shortLabel });
  });

  app.delete("/follows", { config: writeLimit }, async (req, reply) => {
    const u = requireUser(req);
    const b = body(req, FollowBody);
    await deps.db
      .delete(follows)
      .where(and(eq(follows.userId, u.id), eq(follows.entityType, b.entityType), eq(follows.entityId, b.entityId)));
    return reply.code(204).send();
  });

  // ── Web Push subscriptions ────────────────────────────────────────────────
  app.get("/push/public-key", async () => ({ publicKey: process.env.VAPID_PUBLIC_KEY || null }));

  app.post("/push/subscribe", { config: writeLimit }, async (req, reply) => {
    const u = requireUser(req);
    const b = body(req, PushSubscribeBody);
    await deps.db
      .insert(pushSubscriptions)
      .values({ userId: u.id, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: u.id, p256dh: b.keys.p256dh, auth: b.keys.auth } });
    return reply.code(201).send({ ok: true });
  });

  app.delete("/push/subscribe", { config: writeLimit }, async (req, reply) => {
    const u = requireUser(req);
    const b = body(req, PushUnsubscribeBody);
    await deps.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, u.id), eq(pushSubscriptions.endpoint, b.endpoint)));
    return reply.code(204).send();
  });
}
