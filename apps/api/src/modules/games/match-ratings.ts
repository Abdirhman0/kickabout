// Post-match ratings (brief §5, Phase 2). Rules:
//  - only after the game has ended, for 14 days; cancelled games can't be rated;
//  - only players who were "in" the game; you may rate yourself and your teammates
//    (same side when sides were set, otherwise everyone in the game);
//  - 1–10 in steps of 0.5; you can change your rating while the window is open.
// The final number = computeFinalRating (20% self + 80% teammates) from @pw/league.
import type { FastifyInstance } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { MatchRatingBody, err, type GameRatingsDTO, type PlayerMatchRatingDTO } from "@pw/contracts";
import { computeFinalRating } from "@pw/league";
import { gameMatchRatings, gamePlayers, games, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, IdParam, params, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";

export const RATING_WINDOW_DAYS = 14;
const avatarSeed = (id: string) => [...id].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

type Played = { userId: string; side: "A" | "B" | null };

/** Can `rater` rate `target` in a game with these players? (self, or teammate = same side if both have one) */
export function mayRate(rater: Played, target: Played): boolean {
  if (rater.userId === target.userId) return true;
  if (rater.side && target.side) return rater.side === target.side;
  return true;
}

export function ratingWindow(g: { startsAt: Date; durationMin: number }, now = new Date()) {
  const opensAt = new Date(g.startsAt.getTime() + g.durationMin * 60e3);
  const closesAt = new Date(opensAt.getTime() + RATING_WINDOW_DAYS * 86400e3);
  return { opensAt, closesAt, open: now >= opensAt && now <= closesAt };
}

async function playedIn(db: DbOrTx, gameId: string): Promise<(Played & { displayName: string })[]> {
  return db
    .select({ userId: gamePlayers.userId, side: gamePlayers.side, displayName: users.displayName })
    .from(gamePlayers)
    .innerJoin(users, eq(users.id, gamePlayers.userId))
    .where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.status, "in")));
}

/** Season summary for the player card: overall, self average, teammates' average. */
export async function playerMatchRating(db: DbOrTx, userId: string): Promise<PlayerMatchRatingDTO> {
  const rows = await db
    .select({ gameId: gameMatchRatings.gameId, raterId: gameMatchRatings.raterUserId, value: gameMatchRatings.value })
    .from(gameMatchRatings)
    .where(eq(gameMatchRatings.targetUserId, userId));
  const byGame = new Map<string, { raterId: string; value: number; isSelfRating: boolean }[]>();
  for (const r of rows) {
    const list = byGame.get(r.gameId) ?? [];
    list.push({ raterId: r.raterId, value: Number(r.value), isSelfRating: r.raterId === userId });
    byGame.set(r.gameId, list);
  }
  const finals = [...byGame.values()].map((rs) => computeFinalRating(rs)!).filter(Boolean);
  const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  return {
    average: avg(finals.map((f) => f.value)),
    selfAverage: avg(finals.flatMap((f) => (f.selfValue != null ? [f.selfValue] : []))),
    teamAverage: avg(finals.flatMap((f) => (f.teammateAverage != null ? [f.teammateAverage] : []))),
    games: finals.length,
  };
}

const RateParams = z.object({ id: z.string().uuid(), userId: z.string().uuid() });

export default async function matchRatingRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  async function view(gameId: string, viewerId: string | null): Promise<GameRatingsDTO> {
    const [g] = await db.select({ id: games.id, startsAt: games.startsAt, durationMin: games.durationMin, status: games.status }).from(games).where(eq(games.id, gameId));
    if (!g) throw err("NOT_FOUND", "Game not found");
    const w = ratingWindow(g);
    const open = w.open && g.status !== "cancelled";
    const players = await playedIn(db, gameId);
    const all = players.length
      ? await db.select().from(gameMatchRatings).where(and(eq(gameMatchRatings.gameId, gameId), inArray(gameMatchRatings.targetUserId, players.map((p) => p.userId))))
      : [];
    const me = players.find((p) => p.userId === viewerId);
    return {
      gameId,
      opensAt: w.opensAt.toISOString(),
      closesAt: w.closesAt.toISOString(),
      open,
      canRate: open && !!me,
      players: players.map((p) => {
        const rs = all.filter((r) => r.targetUserId === p.userId).map((r) => ({ raterId: r.raterUserId, value: Number(r.value), isSelfRating: r.raterUserId === p.userId }));
        const mine = viewerId ? all.find((r) => r.targetUserId === p.userId && r.raterUserId === viewerId) : undefined;
        return {
          userId: p.userId,
          displayName: p.displayName,
          avatarSeed: avatarSeed(p.userId),
          side: p.side,
          final: computeFinalRating(rs),
          myValue: mine ? Number(mine.value) : null,
          canRate: open && !!me && mayRate(me, p),
          isMe: p.userId === viewerId,
        };
      }),
    };
  }

  // signed-in only, like the game page itself (the roster of invite-only games is not public)
  app.get("/games/:id/ratings", async (req) => view(params(req, IdParam).id, requireUser(req).id));

  app.put("/games/:id/ratings/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id, userId } = params(req, RateParams);
    const { value } = body(req, MatchRatingBody);
    await retryTx(db, async (tx) => {
      const [g] = await tx.select({ startsAt: games.startsAt, durationMin: games.durationMin, status: games.status }).from(games).where(eq(games.id, id));
      if (!g) throw err("NOT_FOUND", "Game not found");
      const w = ratingWindow(g);
      if (g.status === "cancelled" || !w.open) throw err("INVALID_STATE", new Date() < w.opensAt ? "Ratings open when the game ends" : "The rating window for this game has closed");
      const players = await playedIn(tx, id);
      const rater = players.find((p) => p.userId === me.id);
      const target = players.find((p) => p.userId === userId);
      if (!rater) throw err("FORBIDDEN", "Only players who played this game can rate");
      if (!target) throw err("NOT_FOUND", "That player didn't play this game");
      if (!mayRate(rater, target)) throw err("FORBIDDEN", "You can rate yourself and your teammates only");
      await tx
        .insert(gameMatchRatings)
        .values({ gameId: id, raterUserId: me.id, targetUserId: userId, value })
        .onConflictDoUpdate({ target: [gameMatchRatings.gameId, gameMatchRatings.raterUserId, gameMatchRatings.targetUserId], set: { value, updatedAt: new Date() } });
      await emitPlay(tx, { kind: "game.ratings", userIds: players.map((p) => p.userId), gameId: id });
    });
    return view(id, me.id);
  });
}
