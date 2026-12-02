// "Need a player" posts: a game manager says the game is short (positions, count, note) until kickoff. Nearby guests
// (availableAsGuest, the game inside their guestRadiusKm, not blocked either way, not attached to the game, never alerted
// for this game) get one notification — at most NEED_MAX_RECIPIENTS per post; one open post per game; a few posts per
// manager per hour. "I'm in" is the normal join (POST /games/:id/join), so capacity and approval rules apply.
import type { FastifyInstance } from "fastify";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { NEED_MAX_RECIPIENTS, NEED_POSTS_PER_HOUR, PostNeedBody, err, type GameDetail, type NeededGameDTO } from "@pw/contracts";
import { gameNeedAlerts, gameNeeds, games, users } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { pointSql } from "../play/common.ts";
import { notifyOf } from "../groups/service.ts";
import { assertOpen, countIn, gameAudience, gameDetail, gameUrl, gameVars, loadGame, loadGameSummaries, requireGameManager } from "./service.ts";

const blockedWith = (ids: string[]) =>
  ids.length
    ? sql`exists(select 1 from user_blocks b where (b.blocker_id = "users"."id" and b.blocked_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})) or (b.blocked_id = "users"."id" and b.blocker_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})))`
    : sql`false`;

export default async function gameNeedRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db, redis } = deps;

  app.post("/games/:id/need", { config: writeLimit }, async (req, reply): Promise<GameDetail> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PostNeedBody);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      await requireGameManager(tx, g, me.id);
      assertOpen(g);
      if ((await countIn(tx, id)) >= g.maxPlayers) throw err("GAME_FULL", "The game is full");
      const now = new Date();
      // an expired post no longer blocks a new one
      await tx.update(gameNeeds).set({ status: "closed", closedAt: now }).where(and(eq(gameNeeds.gameId, id), eq(gameNeeds.status, "open"), sql`${gameNeeds.expiresAt} <= ${now.toISOString()}::timestamptz`));
      const [open] = await tx.select({ id: gameNeeds.id }).from(gameNeeds).where(and(eq(gameNeeds.gameId, id), eq(gameNeeds.status, "open")));
      if (open) throw err("CONFLICT", "This game already has an open post — close it first");
      const bucket = `games:need:rate:${me.id}:${Math.floor(now.getTime() / 3600e3)}`;
      const n = await redis.incr(bucket);
      if (n === 1) await redis.expire(bucket, 3600);
      if (n > NEED_POSTS_PER_HOUR) throw err("RATE_LIMITED", "Too many posts — try again later");

      const at = pointSql(g.geom);
      const exclude = [me.id, ...(g.organizerUserId && g.organizerUserId !== me.id ? [g.organizerUserId] : [])];
      const prefer = b.positions.filter((p) => p !== "ANY");
      const recipients = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.availableAsGuest, true),
            sql`${users.homeGeom} is not null`,
            sql`ST_DWithin(${users.homeGeom}, ${at}, ${users.guestRadiusKm}::float8 * 1000)`,
            sql`"users"."id" not in (${sql.join(exclude.map((u) => sql`${u}::uuid`), sql`, `)})`,
            sql`not ${blockedWith(exclude)}`,
            sql`not exists(select 1 from game_players p where p.game_id = ${id} and p.user_id = "users"."id" and p.status in ('in','waitlist','requested','invited','removed'))`,
            sql`not exists(select 1 from game_need_alerts a where a.game_id = ${id} and a.user_id = "users"."id")`,
          ),
        )
        .orderBy(
          prefer.length
            ? sql`coalesce((select pp.preferred_positions && array[${sql.join(prefer.map((p) => sql`${p}`), sql`, `)}]::position_hint[] from player_profiles pp where pp.user_id = "users"."id"), false) desc`
            : sql`1`,
          sql`ST_Distance(${users.homeGeom}, ${at})`,
          asc(users.id),
        )
        .limit(NEED_MAX_RECIPIENTS);
      const ids = recipients.map((r) => r.id);
      await tx.insert(gameNeeds).values({ gameId: id, createdBy: me.id, positions: b.positions, count: b.count, note: b.note, expiresAt: g.startsAt, notified: ids.length });
      if (ids.length) await tx.insert(gameNeedAlerts).values(ids.map((userId) => ({ gameId: id, userId }))).onConflictDoNothing();
      const need = b.positions.length ? `${b.count} · ${b.positions.join("/")}` : String(b.count);
      await emitPlay(tx, {
        kind: "game.need", userIds: [...(await gameAudience(tx, g)), ...ids], gameId: id, groupIds: g.groupId ? [g.groupId] : [],
        notify: ids.length ? notifyOf("game.playersNeeded", ids, { ...gameVars(g), need }, gameUrl(id)) : null,
      });
    });
    return reply.code(201).send(await gameDetail(db, id, me.id));
  });

  app.delete("/games/:id/need", { config: writeLimit }, async (req): Promise<GameDetail> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      await requireGameManager(tx, g, me.id);
      const closed = await tx.update(gameNeeds).set({ status: "closed", closedAt: new Date() }).where(and(eq(gameNeeds.gameId, id), eq(gameNeeds.status, "open"))).returning({ id: gameNeeds.id });
      if (!closed.length) throw err("NOT_FOUND", "No open post for this game");
      await emitPlay(tx, { kind: "game.need", userIds: await gameAudience(tx, g), gameId: id, groupIds: g.groupId ? [g.groupId] : [] });
    });
    return gameDetail(db, id, me.id);
  });

  /** Play home strip: open posts the viewer was alerted about, or public games inside their guest radius. */
  app.get("/games/needed", async (req): Promise<NeededGameDTO[]> => {
    const me = requireUser(req);
    const [u] = await db.select({ home: users.homeGeom, radius: users.guestRadiusKm }).from(users).where(eq(users.id, me.id));
    const now = new Date();
    const near = u?.home
      ? sql`(${games.visibility} = 'public' and not ${games.hidden} and ST_DWithin(${games.geom}, ${pointSql(u.home)}, ${u.radius}::float8 * 1000)
          and (${games.groupId} is null or exists(select 1 from groups gr where gr.id = ${games.groupId} and gr.deleted_at is null and not gr.hidden and gr.visibility = 'public')))`
      : sql`false`;
    const rows = await db
      .select({ id: games.id })
      .from(gameNeeds)
      .innerJoin(games, eq(games.id, gameNeeds.gameId))
      .where(
        and(
          eq(gameNeeds.status, "open"),
          gt(gameNeeds.expiresAt, now),
          eq(games.status, "scheduled"),
          sql`(exists(select 1 from game_need_alerts a where a.game_id = ${games.id} and a.user_id = ${me.id}) or ${near})`,
          sql`not exists(select 1 from game_players p where p.game_id = ${games.id} and p.user_id = ${me.id} and p.status in ('in','waitlist','requested','removed'))`,
          sql`(${games.organizerUserId} is null or ${games.organizerUserId} <> ${me.id})`,
          sql`not exists(select 1 from user_blocks b where (b.blocker_id = ${me.id} and b.blocked_id = ${gameNeeds.createdBy}) or (b.blocked_id = ${me.id} and b.blocker_id = ${gameNeeds.createdBy}))`,
        ),
      )
      .orderBy(asc(games.startsAt))
      .limit(10);
    const list = await loadGameSummaries(db, rows.map((r) => r.id), me.id);
    return list.flatMap((g) => (g.need && g.counts.freeSpots > 0 && !g.canManage && g.joinMode !== "closed" ? [{ ...g, need: g.need }] : []));
  });
}
