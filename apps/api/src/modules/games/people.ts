// v2 Phase B — "people near you" (opt-in available_as_guest only), people search for adding players, play profile & FIFA-style player card.
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  computeCardStats, err, PeopleNearbyQuery, PeopleSearchQuery, PlayProfileBody, RatePlayerBody, roundDistanceKm, toCardPosition,
  type PersonNearbyDTO, type PersonSearchDTO, type PlayerCardDTO, type PlayProfileDTO, type PositionHint,
} from "@pw/contracts";
import { gamePlayers, games, groupMembers, groups, playerProfiles, playerRatings, users } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import { pointSql } from "../play/common.ts";
import { avatarSeed } from "../groups/service.ts";
import { playerMatchRating, ratingWindow } from "./match-ratings.ts";
import { personSocial } from "../social/service.ts";
import { careerStats } from "./stats.ts";

const UserIdParam = z.object({ userId: z.string().uuid() });

export default async function peopleRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  /**
   * Opted-in players around a point. A person is listed only within BOTH the query radius and their own
   * guest radius; output is display name + area label + distance rounded to 0.5 km (never coordinates).
   */
  app.get("/people/nearby", async (req): Promise<PersonNearbyDTO[]> => {
    const me = requireUser(req);
    const q = query(req, PeopleNearbyQuery);
    const origin = pointSql(q);
    const hide = await hideDemo(db);
    const rows = await db
      .select({
        id: users.id, name: users.displayName, label: users.homeLabel,
        dist: sql<number>`ST_Distance(${users.homeGeom}, ${origin}) / 1000`,
        positions: sql<PositionHint[] | null>`(select p.preferred_positions::text[] from player_profiles p where p.user_id = "users"."id")`,
      })
      .from(users)
      .where(
        and(
          eq(users.availableAsGuest, true),
          ne(users.id, me.id),
          notDemo(hide, users.isDemo),
          sql`${users.homeGeom} is not null`,
          sql`ST_DWithin(${users.homeGeom}, ${origin}, least(${q.radiusKm}::float8, ${users.guestRadiusKm}::float8) * 1000)`,
          q.position ? sql`exists(select 1 from player_profiles p where p.user_id = "users"."id" and ${q.position}::position_hint = any(p.preferred_positions))` : undefined,
        ),
      )
      .orderBy(sql`ST_Distance(${users.homeGeom}, ${origin})`, asc(users.displayName))
      .limit(q.limit);
    return rows.map((r) => ({
      userId: r.id, displayName: r.name, avatarSeed: avatarSeed(r.id), areaLabel: r.label, distanceKm: roundDistanceKm(Number(r.dist)),
      preferredPositions: (r.positions ?? []) as PositionHint[],
    }));
  });

  /**
   * Name search for "add player". Privacy: only people the searcher already plays with (shared group or game) or
   * who opted in as available to play are searchable.
   */
  app.get("/people/search", async (req): Promise<PersonSearchDTO[]> => {
    const me = requireUser(req);
    const q = query(req, PeopleSearchQuery);
    const like = `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const hide = await hideDemo(db);
    const rows = await db
      .select({ id: users.id, name: users.displayName, label: users.homeLabel, guest: users.availableAsGuest })
      .from(users)
      .where(
        and(
          ne(users.id, me.id),
          notDemo(hide, users.isDemo),
          // an exact email always finds the person (e.g. inviting a coach); a name finds people you play with,
          // people open to games, and coaches
          sql`(lower(${users.email}) = lower(${q.q.trim()}) or (${users.displayName} ilike ${like} and (${users.availableAsGuest} or ${users.role} = 'coach'
            or exists(select 1 from group_members a join group_members b on a.group_id = b.group_id where a.user_id = ${me.id} and b.user_id = "users"."id")
            or exists(select 1 from game_players a join game_players b on a.game_id = b.game_id where a.user_id = ${me.id} and b.user_id = "users"."id"))))`,
        ),
      )
      .orderBy(asc(users.displayName))
      .limit(q.limit);
    // home area only for people open to games (same rule as the player card)
    return rows.map((r) => ({ userId: r.id, displayName: r.name, avatarSeed: avatarSeed(r.id), areaLabel: r.guest ? r.label : null }));
  });

  app.get("/people/me/profile", async (req): Promise<PlayProfileDTO> => {
    const me = requireUser(req);
    return profileOf(me.id);
  });

  app.put("/people/me/profile", { config: writeLimit }, async (req): Promise<PlayProfileDTO> => {
    const me = requireUser(req);
    const b = body(req, PlayProfileBody);
    await db.transaction(async (tx) => {
      const set = {
        updatedAt: new Date(),
        ...(b.preferredPositions !== undefined ? { preferredPositions: [...new Set(b.preferredPositions)] } : {}),
        ...(b.selfLevel !== undefined ? { selfLevel: b.selfLevel } : {}),
      };
      await tx.insert(playerProfiles).values({ userId: me.id, ...set }).onConflictDoUpdate({ target: playerProfiles.userId, set });
      await emitPlay(tx, { kind: "profile.updated", userIds: [me.id] });
    });
    return profileOf(me.id);
  });

  async function profileOf(userId: string): Promise<PlayProfileDTO> {
    const [p] = await db.select().from(playerProfiles).where(eq(playerProfiles.userId, userId));
    const [u] = await db.select({ g: users.availableAsGuest }).from(users).where(eq(users.id, userId));
    return { preferredPositions: p?.preferredPositions ?? [], selfLevel: p?.selfLevel ?? null, availableAsGuest: !!u?.g };
  }

  async function cardOf(targetId: string, viewerId: string | null): Promise<PlayerCardDTO> {
    const [u] = await db
      .select({ id: users.id, name: users.displayName, label: users.homeLabel, availableAsGuest: users.availableAsGuest })
      .from(users)
      .where(eq(users.id, targetId));
    if (!u) throw err("NOT_FOUND", "Player not found");

    const [prof] = await db.select().from(playerProfiles).where(eq(playerProfiles.userId, targetId));
    const preferredPositions = (prof?.preferredPositions ?? []) as PositionHint[];
    const position = toCardPosition(preferredPositions);

    const ratings = await db
      .select({ pac: playerRatings.pac, sho: playerRatings.sho, pas: playerRatings.pas, dri: playerRatings.dri, def: playerRatings.def, phy: playerRatings.phy })
      .from(playerRatings)
      .where(eq(playerRatings.targetUserId, targetId));
    const { stats, ovr } = computeCardStats(position, ratings);

    const memberGroups = await db
      .select({ id: groups.id, name: groups.name, shortCode: groups.shortCode, crestSeed: groups.crestSeed, visibility: groups.visibility })
      .from(groupMembers)
      .innerJoin(groups, eq(groups.id, groupMembers.groupId))
      .where(and(eq(groupMembers.userId, targetId), isNull(groups.deletedAt)))
      .orderBy(asc(groupMembers.joinedAt));

    const visibleGroups = memberGroups.filter((g) => g.visibility === "public" || viewerId === targetId);
    let primaryGroup = visibleGroups[0] ? { id: visibleGroups[0].id, name: visibleGroups[0].name, shortCode: visibleGroups[0].shortCode, crestSeed: visibleGroups[0].crestSeed } : null;
    if (!primaryGroup && viewerId && memberGroups.length > 0) {
      const sharedGroup = await db
        .select({ id: groups.id, name: groups.name, shortCode: groups.shortCode, crestSeed: groups.crestSeed })
        .from(groupMembers)
        .innerJoin(groups, eq(groups.id, groupMembers.groupId))
        .where(
          and(
            eq(groupMembers.userId, targetId),
            isNull(groups.deletedAt),
            sql`exists(select 1 from group_members vm where vm.group_id = ${groups.id} and vm.user_id = ${viewerId})`,
          ),
        )
        .limit(1);
      primaryGroup = sharedGroup[0] ?? null;
    }

    const playedGames = await db
      .select({ id: games.id, title: games.title, startsAt: games.startsAt, placeName: games.placeName, visibility: games.visibility })
      .from(gamePlayers)
      .innerJoin(games, eq(games.id, gamePlayers.gameId))
      .where(
        and(
          eq(gamePlayers.userId, targetId),
          eq(gamePlayers.status, "in"),
          ne(games.status, "cancelled"),
          sql`(${games.status} = 'done' or ${games.startsAt} <= now())`,
        ),
      )
      .orderBy(desc(games.startsAt));

    const visibleRecentGames = playedGames.filter((g) => g.visibility === "public" || viewerId === targetId);

    let eligibleGameId: string | null = null;
    let alreadyRated = false;
    const canRateBase = Boolean(viewerId && viewerId !== targetId);

    if (canRateBase && viewerId) {
      // Find the most recent non-cancelled shared game that the viewer hasn't rated this player for yet
      const shared = await db
        .select({ gameId: gamePlayers.gameId })
        .from(gamePlayers)
        .innerJoin(games, eq(games.id, gamePlayers.gameId))
        .where(
          and(
            eq(gamePlayers.userId, targetId),
            eq(gamePlayers.status, "in"),
            ne(games.status, "cancelled"),
            // rating window: from the end of the game until 14 days later
            sql`${games.startsAt} + make_interval(mins => ${games.durationMin}) <= now()`,
            sql`${games.startsAt} + make_interval(mins => ${games.durationMin}) >= now() - interval '14 days'`,
            sql`exists(select 1 from game_players vp where vp.game_id = ${gamePlayers.gameId} and vp.user_id = ${viewerId} and vp.status = 'in')`,
          ),
        )
        .orderBy(desc(games.startsAt));

      const existing = await db
        .select({ gameId: playerRatings.gameId })
        .from(playerRatings)
        .where(and(eq(playerRatings.targetUserId, targetId), eq(playerRatings.raterUserId, viewerId)));
      const ratedGameIds = new Set(existing.map((e) => e.gameId ?? "profile"));

      const unratedShared = shared.find((s) => !ratedGameIds.has(s.gameId));
      if (unratedShared) {
        eligibleGameId = unratedShared.gameId;
      } else if (shared.length > 0 || ratedGameIds.size > 0) {
        alreadyRated = true;
      }
    }

    const career = await careerStats(db, targetId);
    return {
      userId: u.id,
      displayName: u.name,
      avatarSeed: avatarSeed(u.id),
      areaLabel: viewerId === targetId || u.availableAsGuest ? u.label : null,
      position,
      preferredPositions,
      primaryGroup,
      ovr,
      stats,
      ratingsCount: ratings.length,
      matchRating: await playerMatchRating(db, targetId),
      gamesPlayed: playedGames.length,
      goalsScored: (prof?.goalsScored ?? 0) + career.goals,
      groupsCount: visibleGroups.length,
      canRate: canRateBase && !alreadyRated,
      alreadyRated,
      eligibleGameId,
      recentGames: visibleRecentGames.slice(0, 5).map((g) => ({
        id: g.id,
        title: g.title || g.placeName || "Pickup game",
        startsAt: g.startsAt.toISOString(),
        placeName: g.placeName ?? "",
      })),
      social: await personSocial(db, targetId, viewerId),
      career,
    };
  }

  /** Public FIFA-style player card + career summary for any user. */
  app.get("/people/:userId/card", async (req): Promise<PlayerCardDTO> => {
    const { userId } = params(req, UserIdParam);
    const viewerId = req.user?.id ?? null;
    return cardOf(userId, viewerId);
  });

  /** Submit a post-match (or profile) peer rating for another player. */
  app.post("/people/:userId/ratings", { config: writeLimit }, async (req): Promise<PlayerCardDTO> => {
    const me = requireUser(req);
    const { userId } = params(req, UserIdParam);
    if (me.id === userId) throw err("VALIDATION", "You cannot rate yourself");
    const b = body(req, RatePlayerBody);

    const [target] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!target) throw err("NOT_FOUND", "Player not found");

    // Skill votes need a finished game both players were in (no rating strangers, no rating before kick-off).
    if (!b.gameId) throw err("VALIDATION", "Rate players after a game you played together");
    {
      const [g] = await db.select({ id: games.id, status: games.status, startsAt: games.startsAt, durationMin: games.durationMin }).from(games).where(eq(games.id, b.gameId));
      if (!g || g.status === "cancelled") throw err("NOT_FOUND", "Game not found");
      if (!ratingWindow(g).open) throw err("INVALID_STATE", "Players can be rated from the end of the game until 14 days after");
      const participants = await db
        .select({ userId: gamePlayers.userId })
        .from(gamePlayers)
        .where(and(eq(gamePlayers.gameId, b.gameId), eq(gamePlayers.status, "in"), sql`${gamePlayers.userId} in (${me.id}, ${userId})`));
      if (participants.length < 2) throw err("FORBIDDEN", "You can only rate players you played this game with");
    }

    try {
      await db.insert(playerRatings).values({
        targetUserId: userId,
        raterUserId: me.id,
        gameId: b.gameId ?? null,
        pac: b.pac,
        sho: b.sho,
        pas: b.pas,
        dri: b.dri,
        def: b.def,
        phy: b.phy,
      });
    } catch (e) {
      const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
      if (code === "23505") throw err("CONFLICT", "You already rated this player for this match");
      throw e;
    }

    return cardOf(userId, me.id);
  });
}
