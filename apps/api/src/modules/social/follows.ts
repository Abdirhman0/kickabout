// Follow people: follow / unfollow, followers & following lists, remove a follower, block, the follow privacy setting
// and the "following" feed (recent games, match ratings and clips of the people you follow).
import type { FastifyInstance } from "fastify";
import { and, asc, count, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  FeedQuery, FollowListQuery, FollowSettingsBody, err,
  type FeedGameRef, type FeedItemDTO, type FeedPage, type FollowPage, type FollowPersonDTO, type FollowSettingsDTO, type FollowStateDTO, type PersonSocialDTO,
} from "@pw/contracts";
import { computeFinalRating } from "@pw/league";
import { clips, clipTags, gameMatchRatings, gamePlayers, games, userBlocks, userFollows, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { emitNotification } from "../../lib/events.ts";
import { avatarSeed, userRefs } from "../groups/service.ts";
import { ClipAccess, finishedGame, followCounts, followDenied, personSocial, toClipDTOs } from "./service.ts";

const UserIdParam = z.object({ userId: z.string().uuid() });

async function requireUserExists(db: DbOrTx, id: string) {
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, id));
  if (!u) throw err("NOT_FOUND", "Player not found");
}

export default async function followRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  async function state(me: string, target: string): Promise<FollowStateDTO> {
    const [f] = await db.select({ x: userFollows.followerId }).from(userFollows).where(and(eq(userFollows.followerId, me), eq(userFollows.followeeId, target)));
    return { userId: target, isFollowing: !!f, followers: (await followCounts(db, target)).followers };
  }

  /** People rows with the viewer's relationship flags. */
  async function people(rows: { id: string; name: string; label: string | null; since: Date }[], viewerId: string | null): Promise<FollowPersonDTO[]> {
    const ids = rows.map((r) => r.id);
    const mine = viewerId && ids.length
      ? await db
          .select({ a: userFollows.followerId, b: userFollows.followeeId })
          .from(userFollows)
          .where(or(and(eq(userFollows.followerId, viewerId), inArray(userFollows.followeeId, ids)), and(eq(userFollows.followeeId, viewerId), inArray(userFollows.followerId, ids))))
      : [];
    return rows.map((r) => ({
      userId: r.id, displayName: r.name, avatarSeed: avatarSeed(r.id), areaLabel: r.label, since: r.since.toISOString(),
      isFollowing: mine.some((m) => m.a === viewerId && m.b === r.id),
      followsYou: mine.some((m) => m.a === r.id && m.b === viewerId),
    }));
  }

  app.get("/people/:userId/social", async (req): Promise<PersonSocialDTO> => {
    const { userId } = params(req, UserIdParam);
    await requireUserExists(db, userId);
    return personSocial(db, userId, req.user?.id ?? null);
  });

  app.post("/people/:userId/follow", { config: writeLimit }, async (req): Promise<FollowStateDTO> => {
    const me = requireUser(req);
    const { userId } = params(req, UserIdParam);
    await requireUserExists(db, userId);
    const denied = await followDenied(db, me.id, userId);
    if (denied === "self") throw err("VALIDATION", "You cannot follow yourself");
    if (denied === "blocked") throw err("BLOCKED", "You cannot follow this player");
    if (denied === "privacy") throw err("FOLLOW_NOT_ALLOWED", "This player only accepts followers they have played with");
    await db.transaction(async (tx) => {
      const added = await tx.insert(userFollows).values({ followerId: me.id, followeeId: userId }).onConflictDoNothing().returning({ id: userFollows.followeeId });
      // one "new follower" notification per pair per day (follow → unfollow → follow does not spam)
      if (added.length && (await deps.redis.set(`notify:follow:${me.id}:${userId}`, "1", "EX", 86400, "NX")) === "OK") {
        await emitNotification(tx, {
          kind: "user.followed", userIds: [userId], titleKey: "notify:follow.title", bodyKey: "notify:follow.body",
          vars: { name: me.displayName }, url: `/play/players/${me.id}`,
        });
      }
    });
    return state(me.id, userId);
  });

  app.delete("/people/:userId/follow", { config: writeLimit }, async (req): Promise<FollowStateDTO> => {
    const me = requireUser(req);
    const { userId } = params(req, UserIdParam);
    await db.delete(userFollows).where(and(eq(userFollows.followerId, me.id), eq(userFollows.followeeId, userId)));
    return state(me.id, userId);
  });

  /** Remove someone from my followers (they are not told; they can follow again unless blocked or not allowed). */
  app.delete("/people/:userId/follower", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { userId } = params(req, UserIdParam);
    await db.delete(userFollows).where(and(eq(userFollows.followerId, userId), eq(userFollows.followeeId, me.id)));
    return { removed: true, followers: (await followCounts(db, me.id)).followers };
  });

  app.post("/people/:userId/block", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { userId } = params(req, UserIdParam);
    if (userId === me.id) throw err("VALIDATION", "You cannot block yourself");
    await requireUserExists(db, userId);
    await retryTx(db, async (tx) => {
      await tx.insert(userBlocks).values({ blockerId: me.id, blockedId: userId }).onConflictDoNothing();
      // the blocked person leaves my followers, and I stop following them
      await tx
        .delete(userFollows)
        .where(or(and(eq(userFollows.followerId, userId), eq(userFollows.followeeId, me.id)), and(eq(userFollows.followerId, me.id), eq(userFollows.followeeId, userId))));
    });
    return { blocked: true };
  });

  app.delete("/people/:userId/block", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { userId } = params(req, UserIdParam);
    await db.delete(userBlocks).where(and(eq(userBlocks.blockerId, me.id), eq(userBlocks.blockedId, userId)));
    return { blocked: false };
  });

  const list = (dir: "followers" | "following") =>
    app.get(`/people/:userId/${dir}`, async (req): Promise<FollowPage> => {
      const { userId } = params(req, UserIdParam);
      const q = query(req, FollowListQuery);
      await requireUserExists(db, userId);
      const where = dir === "followers" ? eq(userFollows.followeeId, userId) : eq(userFollows.followerId, userId);
      const other = dir === "followers" ? userFollows.followerId : userFollows.followeeId;
      const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(userFollows).where(where);
      const rows = await db
        .select({ id: users.id, name: users.displayName, label: users.homeLabel, since: userFollows.createdAt })
        .from(userFollows)
        .innerJoin(users, eq(users.id, other))
        .where(where)
        .orderBy(desc(userFollows.createdAt), asc(users.id))
        .limit(q.limit)
        .offset(q.offset);
      const total = Number(n);
      const next = q.offset + rows.length;
      return { items: await people(rows, req.user?.id ?? null), total, nextOffset: next < total && rows.length ? next : null };
    });
  list("followers");
  list("following");

  /** Every id I follow (one request feeds every FollowButton on a screen). */
  app.get("/people/me/following/ids", async (req, reply) => {
    const me = requireUser(req);
    const rows = await db.select({ id: userFollows.followeeId }).from(userFollows).where(eq(userFollows.followerId, me.id)).orderBy(desc(userFollows.createdAt)).limit(5000);
    return reply.header("cache-control", "private, no-store").send(rows.map((r) => r.id));
  });

  async function settings(userId: string): Promise<FollowSettingsDTO> {
    const [u] = await db.select({ p: users.followPrivacy }).from(users).where(eq(users.id, userId));
    const blocked = await db.select({ id: userBlocks.blockedId }).from(userBlocks).where(eq(userBlocks.blockerId, userId)).orderBy(desc(userBlocks.createdAt));
    const refs = await userRefs(db, blocked.map((b) => b.id));
    return { followPrivacy: u?.p ?? "everyone", blocked: blocked.flatMap((b) => (refs.get(b.id) ? [refs.get(b.id)!] : [])) };
  }

  app.get("/people/me/follow-settings", async (req): Promise<FollowSettingsDTO> => settings(requireUser(req).id));

  app.put("/people/me/follow-settings", { config: writeLimit }, async (req): Promise<FollowSettingsDTO> => {
    const me = requireUser(req);
    const b = body(req, FollowSettingsBody);
    await db.update(users).set({ followPrivacy: b.followPrivacy }).where(eq(users.id, me.id));
    return settings(me.id);
  });

  // ── feed ──────────────────────────────────────────────────────────────────
  app.get("/feed", async (req, reply): Promise<FeedPage> => {
    const me = requireUser(req);
    const q = query(req, FeedQuery);
    const before = q.before ? new Date(q.before) : new Date(Date.now() + 1000);
    const followees = (await db.select({ id: userFollows.followeeId }).from(userFollows).where(eq(userFollows.followerId, me.id))).map((r) => r.id);
    reply.header("cache-control", "private, no-store");
    if (!followees.length) return { items: [], nextCursor: null };
    const L = q.limit;
    const items: FeedItemDTO[] = [];
    const gameRef = (g: { id: string; title: string; placeName: string; startsAt: Date }): FeedGameRef => ({
      id: g.id, title: g.title || g.placeName, placeName: g.placeName, startsAt: g.startsAt.toISOString(),
    });
    // a game is visible when public and not hidden, or when I played in it
    const visibleGame = sql`((${games.visibility} = 'public' and not ${games.hidden}) or exists(select 1 from game_players vp where vp.game_id = ${games.id} and vp.user_id = ${me.id}))`;

    // 1) finished games they played in
    const endAt = sql<Date>`${games.startsAt} + make_interval(mins => ${games.durationMin})`;
    const playedRows = await db
      .select({ id: games.id, title: games.title, placeName: games.placeName, startsAt: games.startsAt, at: sql<string>`max(${endAt})`, uids: sql<string[]>`array_agg(${gamePlayers.userId})` })
      .from(games)
      .innerJoin(gamePlayers, and(eq(gamePlayers.gameId, games.id), eq(gamePlayers.status, "in"), inArray(gamePlayers.userId, followees)))
      .where(and(finishedGame(games), visibleGame, sql`${endAt} < ${before.toISOString()}::timestamptz`))
      .groupBy(games.id)
      .orderBy(desc(sql`max(${endAt})`))
      .limit(L);
    const refs = await userRefs(db, playedRows.flatMap((r) => r.uids));
    for (const r of playedRows) {
      items.push({ kind: "game", id: `game:${r.id}`, at: new Date(r.at).toISOString(), users: r.uids.flatMap((u) => (refs.get(u) ? [refs.get(u)!] : [])), game: gameRef(r) });
    }

    // 2) match ratings they received (one per game, once rated)
    const rated = await db
      .select({ gameId: gameMatchRatings.gameId, target: gameMatchRatings.targetUserId, at: sql<string>`max(${gameMatchRatings.createdAt})` })
      .from(gameMatchRatings)
      .innerJoin(games, eq(games.id, gameMatchRatings.gameId))
      .where(and(inArray(gameMatchRatings.targetUserId, followees), visibleGame))
      .groupBy(gameMatchRatings.gameId, gameMatchRatings.targetUserId)
      .having(sql`max(${gameMatchRatings.createdAt}) < ${before.toISOString()}::timestamptz`)
      .orderBy(desc(sql`max(${gameMatchRatings.createdAt})`))
      .limit(L);
    if (rated.length) {
      const gameIds = [...new Set(rated.map((r) => r.gameId))];
      const values = await db
        .select({ gameId: gameMatchRatings.gameId, target: gameMatchRatings.targetUserId, rater: gameMatchRatings.raterUserId, value: gameMatchRatings.value })
        .from(gameMatchRatings)
        .where(and(inArray(gameMatchRatings.gameId, gameIds), inArray(gameMatchRatings.targetUserId, followees)));
      const gs = new Map((await db.select().from(games).where(inArray(games.id, gameIds))).map((g) => [g.id, g]));
      const rrefs = await userRefs(db, rated.map((r) => r.target));
      for (const r of rated) {
        const vs = values.filter((v) => v.gameId === r.gameId && v.target === r.target).map((v) => ({ raterId: v.rater, value: Number(v.value), isSelfRating: v.rater === r.target }));
        const fin = computeFinalRating(vs);
        const g = gs.get(r.gameId);
        const u = rrefs.get(r.target);
        if (!fin || !g || !u) continue;
        items.push({ kind: "rating", id: `rating:${r.gameId}:${r.target}`, at: new Date(r.at).toISOString(), user: u, game: gameRef(g), rating: fin.value });
      }
    }

    // 3) public clips they posted or are tagged in
    const clipRows = await db
      .select()
      .from(clips)
      .where(
        and(
          eq(clips.status, "public"),
          lt(clips.createdAt, before),
          or(inArray(clips.createdBy, followees), sql`exists(select 1 from ${clipTags} t where t.clip_id = ${clips.id} and t.user_id in ${followees})`),
        ),
      )
      .orderBy(desc(clips.createdAt))
      .limit(L);
    for (const c of await toClipDTOs(db, clipRows, new ClipAccess(db, { id: me.id, role: me.role }))) {
      items.push({ kind: "clip", id: `clip:${c.id}`, at: c.createdAt, clip: c });
    }

    items.sort((a, b) => b.at.localeCompare(a.at));
    const page = items.slice(0, L);
    return { items: page, nextCursor: page.length === L ? page[page.length - 1]!.at : null };
  });
}
