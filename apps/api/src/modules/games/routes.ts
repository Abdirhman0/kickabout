// v2 Phase B — pickup games (docs/API_GROUPS_GAMES.md). Every write: one transaction (game row locked) + emitPlay.
import { randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, gte, inArray, lt, lte, or, sql } from "drizzle-orm";
import {
  AddGamePlayerBody, CancelGameBody, CreateGameBody, GamePlayerParams, InviteGameBody, JoinGameBody, MakeGroupBody, MyGamesQuery,
  NearbyGamesQuery, PatchGameBody, PatchGamePlayerBody, RequestActionBody, SplitTeamsBody, defaultMaxPlayers, defaultMinPlayers,
  deriveShortCode, err, hashSeed, localDateOf, round3, round4, splitTeams, type GamePlace, type GamePlayerStatus, type GameSummary,
  type PositionHint, type SplitTeamsDTO,
} from "@pw/contracts";
import { gamePlayers, games, groupMembers, groups, pitches, pitchReservations, places, userBlocks, users, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { emitPlay } from "../../lib/events.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { retryTx } from "../../lib/tx.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import { fieldsWithPitch, pointSql } from "../play/common.ts";
import {
  generateGroupInviteCode, groupDetail, groupMemberIds, groupOrganizerIds, liveGroup, notifyOf, profilePositions, requireGroupOrganizer, userRefs,
} from "../groups/service.ts";
import {
  ACTIVE_STATUSES, assertOpen, canManageGame, countIn, gameAudience, gameDetail, gameManagerIds, gameUrl, gameVars, groupSideOf,
  loadGame, loadGameSummaries, needsApproval, playerDTOs, promoteWaitlist, refreshFull, requireGameManager, type GameRow,
} from "./service.ts";

type ResolvedPlace = {
  placeId: string | null;
  pitchFieldId: string | null;
  reservationId: string | null;
  geom: { lat: number; lng: number };
  placeName: string;
  timezone: string;
  startsAt?: Date;
  durationMin?: number;
  currency?: string;
};

async function resolvePlace(tx: DbOrTx, place: GamePlace, userId: string, tz: string | undefined): Promise<ResolvedPlace> {
  if (place.kind === "custom") {
    if (!tz) throw err("VALIDATION", "timezone is required for a custom place");
    return {
      placeId: null, pitchFieldId: null, reservationId: null, geom: { lat: round4(place.location.lat), lng: round4(place.location.lng) }, placeName: place.name, timezone: tz,
    };
  }
  if (place.kind === "place") {
    if (!tz) throw err("VALIDATION", "timezone is required for a place");
    const [pl] = await tx.select().from(places).where(eq(places.id, place.placeId));
    if (!pl || pl.hidden) throw err("NOT_FOUND", "Place not found");
    return { placeId: pl.id, pitchFieldId: null, reservationId: null, geom: { lat: round4(pl.geom.lat), lng: round4(pl.geom.lng) }, placeName: pl.name, timezone: tz };
  }
  const f = (await fieldsWithPitch(tx, [place.fieldId])).get(place.fieldId);
  if (!f) throw err("NOT_FOUND", "Pitch field not found");
  if (!f.active) throw err("BAD_REQUEST", "This field is not available");
  const [p] = await tx.select({ geom: pitches.geom }).from(pitches).where(eq(pitches.id, f.pitch.id));
  const out: ResolvedPlace = {
    placeId: null, pitchFieldId: f.id, reservationId: null, geom: p!.geom, placeName: `${f.pitch.name} · ${f.name}`, timezone: f.pitch.timezone, currency: f.pitch.currency,
  };
  if (place.reservationId) {
    const [r] = await tx.select().from(pitchReservations).where(eq(pitchReservations.id, place.reservationId));
    if (!r || r.fieldId !== f.id) throw err("BAD_REQUEST", "Reservation does not belong to this field");
    if (r.requesterUserId !== userId) throw err("FORBIDDEN", "Not your reservation");
    if (r.status !== "requested" && r.status !== "confirmed") throw err("INVALID_STATE", "Reservation is not active");
    out.reservationId = r.id;
    out.startsAt = r.startAt;
    out.durationMin = Math.round((r.endAt.getTime() - r.startAt.getTime()) / 60e3);
  }
  return out;
}

async function myName(tx: DbOrTx, id: string) {
  return (await userRefs(tx, [id])).get(id)?.displayName ?? "";
}

async function playerRow(tx: DbOrTx, gameId: string, userId: string) {
  const [r] = await tx.select().from(gamePlayers).where(and(eq(gamePlayers.gameId, gameId), eq(gamePlayers.userId, userId)));
  return r ?? null;
}

async function upsertPlayer(
  tx: DbOrTx,
  gameId: string,
  userId: string,
  v: { status: GamePlayerStatus; side?: "A" | "B" | null; position?: PositionHint; selfLevel?: number | null; message?: string; addedBy?: string | null },
) {
  const now = new Date();
  const set = {
    status: v.status, queuedAt: now, updatedAt: now,
    ...(v.side !== undefined ? { side: v.side } : {}),
    ...(v.position !== undefined ? { position: v.position } : {}),
    ...(v.selfLevel !== undefined ? { selfLevel: v.selfLevel } : {}),
    ...(v.message !== undefined ? { message: v.message } : {}),
    ...(v.addedBy !== undefined ? { addedBy: v.addedBy } : {}),
  };
  await tx.insert(gamePlayers).values({ gameId, userId, ...set }).onConflictDoUpdate({ target: [gamePlayers.gameId, gamePlayers.userId], set });
}

/** Emits the "game full" note to managers and "you're in" to promoted waitlisters (inside the same tx). */
async function emitSideEffects(tx: DbOrTx, g: GameRow, actor: string, becameFull: boolean, promoted: string[]) {
  if (becameFull) {
    const managers = (await gameManagerIds(tx, g)).filter((u) => u !== actor);
    await emitPlay(tx, { kind: "game.full", userIds: await gameAudience(tx, g), gameId: g.id, groupIds: g.groupId ? [g.groupId] : [], notify: managers.length ? notifyOf("game.full", managers, gameVars(g), gameUrl(g.id)) : null });
  }
  if (promoted.length) {
    await emitPlay(tx, { kind: "game.waitlistPromoted", userIds: await gameAudience(tx, g), gameId: g.id, groupIds: g.groupId ? [g.groupId] : [], notify: notifyOf("game.waitlistPromoted", promoted, gameVars(g), gameUrl(g.id)) });
  }
}

const groupIdsOf = (g: GameRow) => [g.groupId, g.opponentGroupId].filter((x): x is string => !!x);


/** A block in either direction between two users. */
async function blockedEitherWay(tx: DbOrTx, a: string, b: string): Promise<boolean> {
  const rows = await tx
    .select({ x: userBlocks.blockerId })
    .from(userBlocks)
    .where(or(and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)), and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a))))
    .limit(1);
  return rows.length > 0;
}

/**
 * Who an organizer may put straight into a game: themselves, or someone not blocked either way who shares a group
 * with them or is open to games (available as guest). Stops strangers being forced into "played together".
 */
async function assertCanAdd(tx: DbOrTx, managerId: string, targetId: string): Promise<void> {
  if (targetId === managerId) return;
  if (await blockedEitherWay(tx, managerId, targetId)) throw err("BLOCKED", "You can't add this person");
  const [ok] = await tx.execute<{ ok: boolean }>(sql`select (
      exists(select 1 from users where id = ${targetId} and available_as_guest)
      or exists(select 1 from group_members a join group_members b on a.group_id = b.group_id where a.user_id = ${managerId} and b.user_id = ${targetId})
    ) as ok`);
  if (!ok?.ok) throw err("FORBIDDEN", "Invite them instead — they can join from the invite");
}

/** Join (or request / waitlist) as `userId` under the normal rules. Locks the game row; call inside a transaction. */
export async function joinGameTx(tx: DbOrTx, id: string, userId: string, b: { position?: PositionHint; selfLevel?: number | null; message?: string }): Promise<GamePlayerStatus> {
  const g = await loadGame(tx, id, true); // row lock: concurrent joins for the last spot serialize here
  assertOpen(g);
  const row = await playerRow(tx, id, userId);
  if (row && (row.status === "in" || row.status === "waitlist" || row.status === "requested")) return row.status;
  const side = await groupSideOf(tx, g, userId);
  const manager = await canManageGame(tx, g, userId);
  const approval = needsApproval(g, { inGroup: !!side, invited: row?.status === "invited", removed: row?.status === "removed", manager });
  const next: GamePlayerStatus = approval ? "requested" : (await countIn(tx, id)) < g.maxPlayers ? "in" : "waitlist";
  await upsertPlayer(tx, id, userId, {
    status: next, side: g.type === "vs_group" && next !== "requested" ? side : null, position: b.position ?? row?.position ?? "ANY",
    selfLevel: b.selfLevel ?? row?.selfLevel ?? null, message: b.message, addedBy: row?.status === "invited" ? row.addedBy : null,
  });
  const becameFull = await refreshFull(tx, g);
  const managers = await gameManagerIds(tx, g);
  await emitPlay(tx, {
    kind: next === "requested" ? "game.requested" : "game.joined", userIds: await gameAudience(tx, g, [userId]), gameId: id, groupIds: groupIdsOf(g),
    notify: next === "requested" ? notifyOf("game.joinRequest", managers, { ...gameVars(g), name: await myName(tx, userId) }, gameUrl(id)) : null,
  });
  await emitSideEffects(tx, g, userId, becameFull, []);
  return next;
}

/** Leave (or decline an invite) as `userId`; promotes the waitlist. Locks the game row; call inside a transaction. */
export async function leaveGameTx(tx: DbOrTx, id: string, userId: string): Promise<GamePlayerStatus> {
  const g = await loadGame(tx, id, true);
  assertOpen(g);
  const row = await playerRow(tx, id, userId);
  if (!row || !ACTIVE_STATUSES.includes(row.status)) throw err("NOT_FOUND", "You are not in this game");
  const next: GamePlayerStatus = row.status === "invited" ? "declined" : "left";
  await upsertPlayer(tx, id, userId, { status: next, side: null });
  const promoted = row.status === "in" ? await promoteWaitlist(tx, g) : [];
  await refreshFull(tx, g);
  await emitPlay(tx, { kind: "game.left", userIds: await gameAudience(tx, g, [userId]), gameId: id, groupIds: groupIdsOf(g) });
  await emitSideEffects(tx, g, userId, false, promoted);
  return next;
}

export default async function gameRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.post("/games", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreateGameBody);
    const id = await retryTx(db, async (tx) => {
      const now = new Date();
      const group = b.groupId ? await liveGroup(tx, b.groupId) : null;
      if (group) await requireGroupOrganizer(tx, group.id, me.id);
      const type = b.type ?? (group ? "internal" : "open");
      if (type !== "open" && !group) throw err("VALIDATION", "internal and vs_group games need a groupId");
      let opponent = null;
      if (type === "vs_group") {
        if (!b.opponentGroupId) throw err("VALIDATION", "vs_group games need an opponentGroupId");
        if (b.opponentGroupId === b.groupId) throw err("BAD_REQUEST", "A group cannot play against itself");
        opponent = await liveGroup(tx, b.opponentGroupId);
      } else if (b.opponentGroupId) throw err("VALIDATION", "opponentGroupId is only for vs_group games");
      const place = await resolvePlace(tx, b.place, me.id, b.timezone);
      const startsAt = place.startsAt ?? new Date(b.startsAt);
      if (startsAt.getTime() <= now.getTime()) throw err("SLOT_IN_PAST", "The game must start in the future");
      const maxPlayers = b.maxPlayers ?? defaultMaxPlayers(b.format);
      const minPlayers = b.minPlayers ?? Math.min(maxPlayers, defaultMinPlayers(maxPlayers));
      if (minPlayers > maxPlayers) throw err("VALIDATION", "minPlayers cannot exceed maxPlayers");
      const startDate = localDateOf(startsAt.getTime(), place.timezone);
      if (b.recurrence?.until && b.recurrence.until < startDate) throw err("VALIDATION", "recurrence.until is before the first game");
      const gameId = randomUUID();
      const [g] = await tx
        .insert(games)
        .values({
          id: gameId, groupId: group?.id ?? null, opponentGroupId: opponent?.id ?? null, organizerUserId: me.id, title: b.title, startsAt,
          durationMin: place.durationMin ?? b.durationMin, timezone: place.timezone, placeId: place.placeId, pitchFieldId: place.pitchFieldId, reservationId: place.reservationId,
          geom: place.geom, placeName: place.placeName, format: b.format, maxPlayers, minPlayers,
          costPerPlayerMinor: b.costPerPlayerMinor ?? null, currency: b.costPerPlayerMinor !== undefined ? b.currency ?? place.currency ?? null : null,
          level: b.level, type, visibility: b.visibility, recurrence: b.recurrence ? "weekly" : "none", recurrenceUntil: b.recurrence?.until ?? null,
          seriesId: b.recurrence ? gameId : null, note: b.note,
        })
        .returning();
      if (b.organizerPlays) {
        await upsertPlayer(tx, gameId, me.id, { status: "in", side: type === "vs_group" ? "A" : null, position: b.position ?? "ANY", addedBy: me.id });
        await refreshFull(tx, g!);
      }
      const members = (await groupMemberIds(tx, [group?.id])).filter((u) => u !== me.id);
      await emitPlay(tx, {
        kind: "game.created", userIds: [me.id, ...members], gameId, groupIds: groupIdsOf(g!),
        notify: members.length ? notifyOf("game.new", members, { ...gameVars(g!), group: group?.name ?? "" }, gameUrl(gameId)) : null,
      });
      if (opponent) {
        const oppOrganizers = await groupOrganizerIds(tx, [opponent.id]);
        await emitPlay(tx, {
          kind: "game.vsGroup", userIds: await groupMemberIds(tx, [opponent.id]), gameId, groupIds: [opponent.id],
          notify: notifyOf("game.vsGroup", oppOrganizers, { ...gameVars(g!), group: group?.name ?? "" }, gameUrl(gameId)),
        });
      }
      return gameId;
    });
    return reply.code(201).send(await gameDetail(db, id, me.id));
  });

  app.get("/games/nearby", async (req): Promise<GameSummary[]> => {
    const me = requireUser(req);
    const q = query(req, NearbyGamesQuery);
    const origin = pointSql(q);
    const from = q.from ? new Date(q.from) : new Date();
    const to = q.to ? new Date(q.to) : new Date(from.getTime() + 14 * 86400e3);
    const nIn = sql`(select count(*) from game_players p where p.game_id = "games"."id" and p.status = 'in')`;
    const hide = await hideDemo(db);
    const rows = await db
      .select({ id: games.id })
      .from(games)
      .where(
        and(
          eq(games.visibility, "public"),
          eq(games.hidden, false),
          notDemo(hide, games.isDemo),
          q.freeSpots ? eq(games.status, "scheduled") : inArray(games.status, ["scheduled", "full"]),
          q.freeSpots ? sql`${nIn} < ${games.maxPlayers}` : undefined,
          gte(games.startsAt, from),
          lte(games.startsAt, to),
          sql`ST_DWithin(${games.geom}, ${origin}, ${q.radiusKm * 1000})`,
          q.format ? eq(games.format, q.format) : undefined,
          q.level ? eq(games.level, q.level) : undefined,
          q.type ? eq(games.type, q.type) : undefined,
          // games of deleted or invite-only groups stay hidden from strangers
          sql`("games"."group_id" is null or exists(select 1 from groups gr where gr.id = "games"."group_id" and gr.deleted_at is null and not gr.hidden and gr.visibility = 'public'))`,
        ),
      )
      .orderBy(asc(games.startsAt), sql`ST_Distance(${games.geom}, ${origin})`)
      .limit(q.limit);
    return loadGameSummaries(db, rows.map((r) => r.id), me.id, { lat: q.lat, lng: q.lng });
  });

  app.get("/games/mine", async (req): Promise<GameSummary[]> => {
    const me = requireUser(req);
    const { past } = query(req, MyGamesQuery);
    const now = Date.now();
    const time = past ? lt(games.startsAt, new Date(now)) : gte(games.startsAt, new Date(now - 3 * 3600e3));
    const rows = await db
      .select({ id: games.id })
      .from(games)
      .where(
        and(
          time,
          or(
            eq(games.organizerUserId, me.id),
            sql`exists(select 1 from game_players p where p.game_id = "games"."id" and p.user_id = ${me.id} and p.status in ('in','waitlist','requested','invited'))`,
            sql`(${games.status} in ('scheduled','full') and exists(select 1 from group_members m where m.user_id = ${me.id} and (m.group_id = "games"."group_id" or m.group_id = "games"."opponent_group_id")))`,
          ),
        ),
      )
      .orderBy(past ? desc(games.startsAt) : asc(games.startsAt))
      .limit(50);
    return loadGameSummaries(db, rows.map((r) => r.id), me.id);
  });

  app.get("/games/:id", async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return gameDetail(db, id, me.id);
  });

  app.patch("/games/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchGameBody);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      await requireGameManager(tx, g, me.id);
      if (g.status === "cancelled" || g.status === "done") throw err("GAME_CLOSED", "This game is closed");
      const patch: Partial<typeof games.$inferInsert> = { updatedAt: new Date() };
      let changed = false;
      if (b.title !== undefined) patch.title = b.title;
      if (b.note !== undefined) patch.note = b.note;
      if (b.level !== undefined) patch.level = b.level;
      if (b.visibility !== undefined) patch.visibility = b.visibility;
      if (b.format !== undefined) patch.format = b.format;
      if (b.place !== undefined) {
        const p = await resolvePlace(tx, b.place, me.id, b.timezone ?? g.timezone);
        Object.assign(patch, { placeId: p.placeId, pitchFieldId: p.pitchFieldId, reservationId: p.reservationId, geom: p.geom, placeName: p.placeName, timezone: p.timezone });
        if (p.startsAt) patch.startsAt = p.startsAt;
        if (p.durationMin) patch.durationMin = p.durationMin;
        changed = true;
      } else if (b.timezone !== undefined && !g.pitchFieldId) {
        patch.timezone = b.timezone;
        changed = true;
      }
      if (b.startsAt !== undefined && !patch.startsAt) {
        const s = new Date(b.startsAt);
        if (s.getTime() <= Date.now()) throw err("SLOT_IN_PAST", "The game must start in the future");
        if (s.getTime() !== g.startsAt.getTime()) changed = true;
        patch.startsAt = s;
      }
      if (b.durationMin !== undefined && !patch.durationMin) {
        if (b.durationMin !== g.durationMin) changed = true;
        patch.durationMin = b.durationMin;
      }
      const maxPlayers = b.maxPlayers ?? g.maxPlayers;
      const minPlayers = b.minPlayers ?? Math.min(g.minPlayers, maxPlayers);
      if (minPlayers > maxPlayers) throw err("VALIDATION", "minPlayers cannot exceed maxPlayers");
      if ((await countIn(tx, id)) > maxPlayers) throw err("INVALID_STATE", "More players are in than the new maximum — remove players first");
      patch.maxPlayers = maxPlayers;
      patch.minPlayers = minPlayers;
      if (b.costPerPlayerMinor !== undefined) {
        if (b.costPerPlayerMinor === null) Object.assign(patch, { costPerPlayerMinor: null, currency: null });
        else {
          const currency = b.currency ?? g.currency;
          if (!currency) throw err("VALIDATION", "currency is required with a cost");
          Object.assign(patch, { costPerPlayerMinor: b.costPerPlayerMinor, currency });
        }
      } else if (b.currency && g.costPerPlayerMinor !== null) patch.currency = b.currency;
      if (b.recurrence !== undefined) {
        if (b.recurrence === null) Object.assign(patch, { recurrence: "none", recurrenceUntil: null });
        else Object.assign(patch, { recurrence: "weekly", recurrenceUntil: b.recurrence.until ?? null, seriesId: g.seriesId ?? g.id });
      }
      const [updated] = await tx.update(games).set(patch).where(eq(games.id, id)).returning();
      const promoted = await promoteWaitlist(tx, updated!);
      const becameFull = await refreshFull(tx, updated!);
      const audience = await gameAudience(tx, updated!);
      await emitPlay(tx, {
        kind: "game.updated", userIds: audience, gameId: id, groupIds: groupIdsOf(updated!),
        notify: changed ? notifyOf("game.changed", audience.filter((u) => u !== me.id), gameVars(updated!), gameUrl(id)) : null,
      });
      await emitSideEffects(tx, updated!, me.id, becameFull, promoted);
    });
    return gameDetail(db, id, me.id);
  });

  app.post("/games/:id/cancel", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { reason } = body(req, CancelGameBody);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      await requireGameManager(tx, g, me.id);
      if (g.status === "cancelled") return;
      if (g.status === "done") throw err("GAME_CLOSED", "This game is over");
      const audience = await gameAudience(tx, g);
      await tx.update(games).set({ status: "cancelled", updatedAt: new Date() }).where(eq(games.id, id));
      await emitPlay(tx, {
        kind: "game.cancelled", userIds: audience, gameId: id, groupIds: groupIdsOf(g),
        notify: notifyOf("game.cancelled", audience.filter((u) => u !== me.id), { ...gameVars(g), reason }, gameUrl(id)),
      });
    });
    return gameDetail(db, id, me.id);
  });

  // ── joining ───────────────────────────────────────────────────────────────
  app.post("/games/:id/join", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, JoinGameBody);
    const status = await retryTx(db, (tx) => joinGameTx(tx, id, me.id, b));
    return { status, game: await gameDetail(db, id, me.id) };
  });

  app.post("/games/:id/leave", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const status = await retryTx(db, (tx) => leaveGameTx(tx, id, me.id));
    return { status, game: await gameDetail(db, id, me.id) };
  });

  app.post("/games/:id/requests/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, GamePlayerParams);
    const { action } = body(req, RequestActionBody);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, p.id, true);
      await requireGameManager(tx, g, me.id);
      assertOpen(g);
      const row = await playerRow(tx, p.id, p.userId);
      if (!row) throw err("NOT_FOUND", "Request not found");
      if (row.status !== "requested") throw err("INVALID_STATE", "Request already answered");
      let next: GamePlayerStatus = "declined";
      if (action === "accept") next = (await countIn(tx, p.id)) < g.maxPlayers ? "in" : "waitlist";
      const side = g.type === "vs_group" && action === "accept" ? await groupSideOf(tx, g, p.userId) : null;
      await upsertPlayer(tx, p.id, p.userId, { status: next, side });
      const becameFull = await refreshFull(tx, g);
      await emitPlay(tx, {
        kind: `game.request.${action}`, userIds: await gameAudience(tx, g, [p.userId]), gameId: p.id, groupIds: groupIdsOf(g),
        notify: notifyOf(action === "accept" ? "game.requestApproved" : "game.requestDeclined", [p.userId], { ...gameVars(g), status: next }, gameUrl(p.id)),
      });
      await emitSideEffects(tx, g, me.id, becameFull, []);
    });
    return gameDetail(db, p.id, me.id);
  });

  app.post("/games/:id/players", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, AddGamePlayerBody);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      await requireGameManager(tx, g, me.id);
      assertOpen(g);
      const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, b.userId));
      if (!u) throw err("NOT_FOUND", "User not found");
      await assertCanAdd(tx, me.id, b.userId);
      const row = await playerRow(tx, id, b.userId);
      if (row?.status === "in") throw err("ALREADY_MEMBER", "Already in this game");
      if ((await countIn(tx, id)) >= g.maxPlayers) throw err("GAME_FULL", "The game is full — raise the maximum or remove someone first");
      const side = b.side ?? (g.type === "vs_group" ? await groupSideOf(tx, g, b.userId) : null);
      await upsertPlayer(tx, id, b.userId, { status: "in", side, position: b.position ?? row?.position ?? "ANY", addedBy: me.id });
      const becameFull = await refreshFull(tx, g);
      await emitPlay(tx, {
        kind: "game.playerAdded", userIds: await gameAudience(tx, g, [b.userId]), gameId: id, groupIds: groupIdsOf(g),
        notify: b.userId === me.id ? null : notifyOf("game.added", [b.userId], { ...gameVars(g), name: await myName(tx, me.id) }, gameUrl(id)),
      });
      await emitSideEffects(tx, g, me.id, becameFull, []);
    });
    return reply.code(201).send(await gameDetail(db, id, me.id));
  });

  app.delete("/games/:id/players/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, GamePlayerParams);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, p.id, true);
      await requireGameManager(tx, g, me.id);
      if (p.userId === g.organizerUserId) throw err("LAST_ORGANIZER", "The organizer cannot be removed from their own game");
      const row = await playerRow(tx, p.id, p.userId);
      if (!row || !ACTIVE_STATUSES.includes(row.status)) throw err("NOT_FOUND", "Not in this game");
      const audience = await gameAudience(tx, g);
      await upsertPlayer(tx, p.id, p.userId, { status: "removed", side: null });
      const promoted = row.status === "in" && g.status !== "cancelled" && g.status !== "done" ? await promoteWaitlist(tx, g) : [];
      await refreshFull(tx, g);
      await emitPlay(tx, {
        kind: "game.playerRemoved", userIds: audience, gameId: p.id, groupIds: groupIdsOf(g),
        notify: notifyOf("game.removed", [p.userId], gameVars(g), gameUrl(p.id)),
      });
      await emitSideEffects(tx, g, me.id, false, promoted);
    });
    return gameDetail(db, p.id, me.id);
  });

  app.post("/games/:id/invite", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { userIds } = body(req, InviteGameBody);
    return retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      await requireGameManager(tx, g, me.id);
      assertOpen(g);
      const existing = new Set((await tx.select({ id: users.id }).from(users).where(inArray(users.id, userIds))).map((r) => r.id));
      const invited: string[] = [];
      const skipped: string[] = [];
      for (const u of new Set(userIds)) {
        const row = await playerRow(tx, id, u);
        if (!existing.has(u) || (row && ACTIVE_STATUSES.includes(row.status)) || (await blockedEitherWay(tx, me.id, u))) {
          skipped.push(u);
          continue;
        }
        await upsertPlayer(tx, id, u, { status: "invited", side: null, addedBy: me.id, message: "" });
        invited.push(u);
      }
      if (invited.length) {
        await emitPlay(tx, {
          kind: "game.invited", userIds: await gameAudience(tx, g), gameId: id, groupIds: groupIdsOf(g),
          notify: notifyOf("game.invited", invited, { ...gameVars(g), name: await myName(tx, me.id) }, gameUrl(id)),
        });
      }
      return { invited, skipped };
    });
  });

  app.patch("/games/:id/players/:userId", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const p = params(req, GamePlayerParams);
    const b = body(req, PatchGamePlayerBody);
    await retryTx(db, async (tx) => {
      const g = await loadGame(tx, p.id, true);
      const manager = await canManageGame(tx, g, me.id);
      const self = p.userId === me.id;
      if (!manager && !self) throw err("NOT_ORGANIZER", "Only organizers can change other players");
      if (b.side !== undefined && !manager) throw err("NOT_ORGANIZER", "Only organizers set sides");
      if (b.selfLevel !== undefined && !self) throw err("FORBIDDEN", "Players rate only themselves");
      const row = await playerRow(tx, p.id, p.userId);
      if (!row || !ACTIVE_STATUSES.includes(row.status)) throw err("NOT_FOUND", "Not in this game");
      const set: Partial<typeof gamePlayers.$inferInsert> = { updatedAt: new Date() };
      if (b.side !== undefined) set.side = b.side;
      if (b.position !== undefined) set.position = b.position;
      if (b.selfLevel !== undefined) set.selfLevel = b.selfLevel;
      await tx.update(gamePlayers).set(set).where(and(eq(gamePlayers.gameId, p.id), eq(gamePlayers.userId, p.userId)));
      await emitPlay(tx, { kind: "game.playerUpdated", userIds: await gameAudience(tx, g), gameId: p.id, groupIds: groupIdsOf(g) });
    });
    return gameDetail(db, p.id, me.id);
  });

  // ── internal split ────────────────────────────────────────────────────────
  app.post("/games/:id/split", { config: writeLimit }, async (req): Promise<SplitTeamsDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, SplitTeamsBody);
    return retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, b.save);
      if (g.type === "vs_group") throw err("INVALID_STATE", "Sides of a vs-group game are the two groups");
      const manager = await canManageGame(tx, g, me.id);
      if (b.save && !manager) throw err("NOT_ORGANIZER", "Only organizers can save the teams");
      const seed = b.seed ?? g.splitSeed ?? hashSeed(g.id);
      const rows = await tx.select().from(gamePlayers).where(and(eq(gamePlayers.gameId, id), eq(gamePlayers.status, "in")));
      const prof = await profilePositions(tx, rows.map((r) => r.userId));
      const result = splitTeams(
        rows.map((r) => ({
          userId: r.userId,
          position: r.position !== "ANY" ? r.position : prof.get(r.userId)?.positions[0] ?? "ANY",
          level: r.selfLevel ?? prof.get(r.userId)?.level ?? null,
        })),
        seed,
      );
      if (b.save) {
        assertOpen(g);
        if (result.A.length) await tx.update(gamePlayers).set({ side: "A", updatedAt: new Date() }).where(and(eq(gamePlayers.gameId, id), inArray(gamePlayers.userId, result.A)));
        if (result.B.length) await tx.update(gamePlayers).set({ side: "B", updatedAt: new Date() }).where(and(eq(gamePlayers.gameId, id), inArray(gamePlayers.userId, result.B)));
        await tx.update(games).set({ splitSeed: seed, updatedAt: new Date() }).where(eq(games.id, id));
        const ins = rows.map((r) => r.userId);
        await emitPlay(tx, {
          kind: "game.teams", userIds: await gameAudience(tx, g), gameId: id, groupIds: groupIdsOf(g),
          notify: notifyOf("game.teams", ins.filter((u) => u !== me.id), gameVars(g), gameUrl(id)),
        });
      }
      const dtos = new Map((await playerDTOs(tx, g, ["in"], me.id, manager)).map((d) => [d.userId, d]));
      const pick = (ids: string[], side: "A" | "B") => ids.flatMap((u) => {
        const d = dtos.get(u);
        return d ? [{ ...d, side: b.save ? side : d.side }] : [];
      });
      return { seed, saved: b.save, sides: { A: pick(result.A, "A"), B: pick(result.B, "B") }, balance: result.balance };
    });
  });

  // ── promote to group ──────────────────────────────────────────────────────
  app.post("/games/:id/make-group", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, MakeGroupBody);
    const groupId = await retryTx(db, async (tx) => {
      const g = await loadGame(tx, id, true);
      if (g.organizerUserId !== me.id) throw err("NOT_ORGANIZER", "Only the game's organizer can make a group from it");
      if (g.groupId) throw err("INVALID_STATE", "This game already belongs to a group");
      let homeLabel = g.placeName;
      if (g.pitchFieldId) homeLabel = (await fieldsWithPitch(tx, [g.pitchFieldId])).get(g.pitchFieldId)?.pitch.areaLabel || g.placeName;
      const [grp] = await tx
        .insert(groups)
        .values({
          name: b.name, shortCode: b.shortCode ?? deriveShortCode(b.name), crestSeed: randomInt(1, 2 ** 31 - 1),
          homeGeom: { lat: round3(g.geom.lat), lng: round3(g.geom.lng) }, homeLabel: homeLabel.slice(0, 80), visibility: b.visibility, kind: "casual",
          description: b.description, inviteCode: generateGroupInviteCode(), createdBy: me.id,
        })
        .returning();
      const players = (await tx.select({ userId: gamePlayers.userId }).from(gamePlayers).where(and(eq(gamePlayers.gameId, id), inArray(gamePlayers.status, b.includeWaitlist ? ["in", "waitlist"] : ["in"]))))
        .map((r) => r.userId)
        .filter((u) => u !== me.id);
      await tx.insert(groupMembers).values([{ groupId: grp!.id, userId: me.id, role: "organizer" as const }, ...players.map((u) => ({ groupId: grp!.id, userId: u, role: "player" as const }))]);
      await tx.update(games).set({ groupId: grp!.id, updatedAt: new Date() }).where(eq(games.id, id));
      await emitPlay(tx, {
        kind: "group.createdFromGame", userIds: [me.id, ...players, ...(await gameAudience(tx, g))], groupIds: [grp!.id], gameId: id,
        notify: players.length ? notifyOf("group.added", players, { group: grp!.name }, `/play/groups/${grp!.id}`) : null,
      });
      return grp!.id;
    });
    return reply.code(201).send(await groupDetail(db, groupId, me.id, deps.config.publicBaseUrl));
  });

}
