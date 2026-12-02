// Live score for pickup games: from kickoff until LIVE_GRACE_MIN after the scheduled end a game manager starts live
// scoring, taps goals (side + optional scorer / assist among the players who are in) and can undo the last one.
// Players and group members follow it (play.changed → refetch; the page also polls while live). Finishing writes
// each scorer's goals / assists into game_player_stats as confirmed lines (career totals on player cards). A session
// left open is finished by the lifecycle job once the window has passed.
import type { FastifyInstance } from "fastify";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { LIVE_GRACE_MIN, LiveGoalBody, err, type GameLiveDTO, type LiveEventDTO } from "@pw/contracts";
import { gameLive, gameLiveEvents, gamePlayers, gamePlayerStats, games, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { avatarSeed, groupMemberIds } from "../groups/service.ts";
import { canManageGame, gameAudience, loadGame, type GameRow } from "./service.ts";

export const inLiveWindow = (g: Pick<GameRow, "status" | "startsAt" | "durationMin">, now = new Date()) =>
  g.status !== "cancelled" &&
  now.getTime() >= g.startsAt.getTime() &&
  now.getTime() <= g.startsAt.getTime() + (g.durationMin + LIVE_GRACE_MIN) * 60e3;

/** Everyone who should see the score move: attached players, managers, members of the game's group(s). */
async function liveAudience(tx: DbOrTx, g: GameRow): Promise<string[]> {
  return [...new Set([...(await gameAudience(tx, g)), ...(await groupMemberIds(tx, [g.groupId, g.opponentGroupId]))])];
}

async function emitLive(tx: DbOrTx, g: GameRow, kind: string) {
  await emitPlay(tx, { kind, userIds: await liveAudience(tx, g), gameId: g.id, groupIds: [g.groupId, g.opponentGroupId].filter((x): x is string => !!x) });
}

/** Closes a live session and writes the scorers' lines as confirmed stats. Call with the game row locked. */
export async function finishLive(tx: DbOrTx, g: GameRow, actorId: string | null): Promise<void> {
  const done = await tx.update(gameLive).set({ status: "finished", finishedAt: new Date() }).where(and(eq(gameLive.gameId, g.id), eq(gameLive.status, "live"))).returning();
  if (!done.length) return;
  const events = await tx.select().from(gameLiveEvents).where(eq(gameLiveEvents.gameId, g.id));
  const lines = new Map<string, { goals: number; assists: number }>();
  const add = (u: string | null, k: "goals" | "assists") => {
    if (!u) return;
    const l = lines.get(u) ?? { goals: 0, assists: 0 };
    l[k] = Math.min(50, l[k] + 1);
    lines.set(u, l);
  };
  for (const e of events) {
    add(e.scorerUserId, "goals");
    add(e.assistUserId, "assists");
  }
  // only players who were in (someone removed after scoring is skipped)
  const ins = new Set(
    (await tx.select({ u: gamePlayers.userId }).from(gamePlayers).where(and(eq(gamePlayers.gameId, g.id), eq(gamePlayers.status, "in")))).map((r) => r.u),
  );
  for (const [userId, l] of lines) {
    if (!ins.has(userId)) continue;
    const v = { goals: l.goals, assists: l.assists, status: "confirmed" as const, confirmedBy: actorId, updatedAt: new Date() };
    await tx.insert(gamePlayerStats).values({ gameId: g.id, userId, submittedBy: actorId, ...v }).onConflictDoUpdate({ target: [gamePlayerStats.gameId, gamePlayerStats.userId], set: v });
  }
  await emitLive(tx, g, "game.live.finished");
  await emitPlay(tx, { kind: "game.stats", userIds: await gameAudience(tx, g), gameId: g.id, groupIds: g.groupId ? [g.groupId] : [] });
}

/** Lifecycle job: finish sessions whose window has passed. Returns how many were finished. */
export async function finishStaleLive(db: DbOrTx, now = new Date()): Promise<number> {
  const rows = await db
    .select({ id: games.id })
    .from(gameLive)
    .innerJoin(games, eq(games.id, gameLive.gameId))
    .where(and(eq(gameLive.status, "live"), sql`(${games.status} = 'cancelled' or ${games.startsAt} + make_interval(mins => ${games.durationMin} + ${LIVE_GRACE_MIN}) < ${now.toISOString()}::timestamptz)`))
    .limit(50);
  for (const r of rows) {
    await db.transaction(async (tx) => {
      const g = await loadGame(tx, r.id, true);
      await finishLive(tx, g, null);
    });
  }
  return rows.length;
}

export default async function liveScoreRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  async function view(gameId: string, viewerId: string): Promise<GameLiveDTO> {
    const g = await loadGame(db, gameId);
    const [s] = await db.select().from(gameLive).where(eq(gameLive.gameId, gameId));
    const players = await db
      .select({ userId: gamePlayers.userId, side: gamePlayers.side, displayName: users.displayName })
      .from(gamePlayers)
      .innerJoin(users, eq(users.id, gamePlayers.userId))
      .where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.status, "in")))
      .orderBy(users.displayName);
    const events = s ? await db.select().from(gameLiveEvents).where(eq(gameLiveEvents.gameId, gameId)).orderBy(desc(gameLiveEvents.createdAt), desc(gameLiveEvents.id)) : [];
    const ids = [...new Set(events.flatMap((e) => [e.scorerUserId, e.assistUserId]).filter((x): x is string => !!x))];
    const names = new Map(players.map((p) => [p.userId, p.displayName]));
    const missing = ids.filter((i) => !names.has(i));
    if (missing.length) for (const r of await db.select({ id: users.id, n: users.displayName }).from(users).where(inArray(users.id, missing))) names.set(r.id, r.n);
    const ref = (u: string | null) => (u && names.has(u) ? { userId: u, displayName: names.get(u)!, avatarSeed: avatarSeed(u) } : null);
    const list: LiveEventDTO[] = events.map((e) => ({ id: e.id, side: e.side, scorer: ref(e.scorerUserId), assist: ref(e.assistUserId), createdAt: e.createdAt.toISOString() }));
    return {
      gameId,
      status: s ? s.status : "idle",
      window: inLiveWindow(g),
      canManage: await canManageGame(db, g, viewerId),
      score: { A: events.filter((e) => e.side === "A").length, B: events.filter((e) => e.side === "B").length },
      events: list,
      players: players.map((p) => ({ userId: p.userId, displayName: p.displayName, avatarSeed: avatarSeed(p.userId), side: p.side })),
    };
  }

  /** Loads + locks the game and checks the caller manages it. */
  async function managed(tx: DbOrTx, id: string, userId: string) {
    const g = await loadGame(tx, id, true);
    if (!(await canManageGame(tx, g, userId))) throw err("NOT_ORGANIZER", "Only the game's organizers can keep the score");
    const [s] = await tx.select().from(gameLive).where(eq(gameLive.gameId, id));
    return { g, s: s ?? null };
  }

  app.get("/games/:id/live", async (req) => view(params(req, IdParam).id, requireUser(req).id));

  app.post("/games/:id/live/start", { config: writeLimit }, async (req): Promise<GameLiveDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    await retryTx(db, async (tx) => {
      const { g, s } = await managed(tx, id, me.id);
      if (s?.status === "live") return;
      if (s?.status === "finished") throw err("INVALID_STATE", "Live scoring already finished for this game");
      if (!inLiveWindow(g)) throw err("INVALID_STATE", "Live scoring opens at kickoff and closes 30 minutes after the end");
      await tx.insert(gameLive).values({ gameId: id, startedBy: me.id });
      await emitLive(tx, g, "game.live.started");
    });
    return view(id, me.id);
  });

  app.post("/games/:id/live/goals", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, LiveGoalBody);
    await retryTx(db, async (tx) => {
      const { g, s } = await managed(tx, id, me.id);
      if (s?.status !== "live") throw err("INVALID_STATE", "Start live scoring first");
      if (!inLiveWindow(g)) throw err("INVALID_STATE", "The live window has closed");
      const want = [b.scorerUserId, b.assistUserId].filter((x): x is string => !!x);
      if (want.length) {
        const rows = await tx.select({ u: gamePlayers.userId }).from(gamePlayers).where(and(eq(gamePlayers.gameId, id), eq(gamePlayers.status, "in"), inArray(gamePlayers.userId, want)));
        if (rows.length !== new Set(want).size) throw err("VALIDATION", "Scorer and assist must be players who are in");
      }
      await tx.insert(gameLiveEvents).values({ gameId: id, side: b.side, scorerUserId: b.scorerUserId, assistUserId: b.assistUserId, createdBy: me.id });
      await emitLive(tx, g, "game.live.goal");
    });
    return reply.code(201).send(await view(id, me.id));
  });

  /** Undo the most recent goal. */
  app.delete("/games/:id/live/goals/last", { config: writeLimit }, async (req): Promise<GameLiveDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    await retryTx(db, async (tx) => {
      const { g, s } = await managed(tx, id, me.id);
      if (s?.status !== "live") throw err("INVALID_STATE", "Live scoring is not running");
      const [last] = await tx.select({ id: gameLiveEvents.id }).from(gameLiveEvents).where(eq(gameLiveEvents.gameId, id)).orderBy(desc(gameLiveEvents.createdAt), desc(gameLiveEvents.id)).limit(1);
      if (!last) throw err("NOT_FOUND", "No goal to undo");
      await tx.delete(gameLiveEvents).where(eq(gameLiveEvents.id, last.id));
      await emitLive(tx, g, "game.live.undo");
    });
    return view(id, me.id);
  });

  app.post("/games/:id/live/finish", { config: writeLimit }, async (req): Promise<GameLiveDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    await retryTx(db, async (tx) => {
      const { g, s } = await managed(tx, id, me.id);
      if (s?.status !== "live") throw err("INVALID_STATE", "Live scoring is not running");
      await finishLive(tx, g, me.id);
    });
    return view(id, me.id);
  });
}
