import { retryTx } from "../../lib/tx.ts";
import type { FastifyInstance } from "fastify";
import { and, asc, desc, eq, gt, gte, inArray, isNull, or, sql } from "drizzle-orm";
import {
  AvailabilityBody, ChallengeActionBody, CreateChallengeBody, ListChallengesQuery, ListMatchesQuery, OpenSlotBody, OpenSlotsNearbyQuery,
  SlotApplicationActionBody, availabilityLocked, challengeExpiresAt, err, playersPerSide, reservationExpiresAt, roundDistanceKm,
  type ChallengeDTO, type MatchDTO, type NearbyOpenSlotDTO, type OpenSlotDTO, type OpenSlotsNearbyResponse,
} from "@pw/contracts";
import {
  amAvailability, amBlocks, amChallenges, amMatches, amOpenSlots, amSlotApplications, amTeamMembers, amTeams, pitchFields, pitches,
  pitchReservations, users, type DbOrTx,
} from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import {
  displayNames, emitPlay, fieldsWithPitch, findSlot, matchGuestIds, myMembership, notifyOf, pointSql, requireLeader, stripField, stripPitch,
  teamLeaderIds, teamMemberIds, teamRefs, whenLabel,
} from "./common.ts";

export const CHALLENGES_PER_DAY = 5;

// ── DTO builders ────────────────────────────────────────────────────────────
export async function challengeDTOs(db: DbOrTx, rows: (typeof amChallenges.$inferSelect)[]): Promise<ChallengeDTO[]> {
  const teams = await teamRefs(db, rows.flatMap((r) => [r.fromTeamId, r.toTeamId]));
  const fields = await fieldsWithPitch(db, rows.map((r) => r.fieldId));
  const matchRows = rows.length
    ? await db.select({ id: amMatches.id, challengeId: amMatches.challengeId }).from(amMatches).where(inArray(amMatches.challengeId, rows.map((r) => r.id)))
    : [];
  const matchBy = new Map(matchRows.map((m) => [m.challengeId, m.id]));
  return rows.flatMap((r) => {
    const f = fields.get(r.fieldId);
    const from = teams.get(r.fromTeamId);
    const to = teams.get(r.toTeamId);
    if (!f || !from || !to) return [];
    return [{
      id: r.id, status: r.status, from, to, pitch: stripPitch(f.pitch), field: stripField(f), slotStart: r.slotStart.toISOString(), slotEnd: r.slotEnd.toISOString(),
      format: r.format, message: r.message, expiresAt: r.expiresAt.toISOString(), createdAt: r.createdAt.toISOString(), matchId: matchBy.get(r.id) ?? null,
    }];
  });
}

export async function matchDTOs(db: DbOrTx, rows: (typeof amMatches.$inferSelect)[], viewerId: string, now = new Date()): Promise<MatchDTO[]> {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const teams = await teamRefs(db, rows.flatMap((r) => [r.homeTeamId, r.awayTeamId]));
  const fields = await fieldsWithPitch(db, rows.map((r) => r.fieldId));
  const resIds = rows.flatMap((r) => (r.reservationId ? [r.reservationId] : []));
  const resRows = resIds.length ? await db.select().from(pitchReservations).where(inArray(pitchReservations.id, resIds)) : [];
  const resBy = new Map(resRows.map((r) => [r.id, r]));
  const avail = await db.select().from(amAvailability).where(inArray(amAvailability.matchId, ids));
  const slots = await db.select().from(amOpenSlots).where(inArray(amOpenSlots.matchId, ids));
  const apps = slots.length
    ? await db
        .select({ id: amSlotApplications.id, openSlotId: amSlotApplications.openSlotId, userId: amSlotApplications.userId, status: amSlotApplications.status, displayName: users.displayName })
        .from(amSlotApplications)
        .innerJoin(users, eq(users.id, amSlotApplications.userId))
        .where(inArray(amSlotApplications.openSlotId, slots.map((s) => s.id)))
    : [];
  const teamIds = [...new Set(rows.flatMap((r) => [r.homeTeamId, r.awayTeamId]))];
  const members = await db
    .select({ teamId: amTeamMembers.teamId, userId: amTeamMembers.userId, role: amTeamMembers.role, displayName: users.displayName })
    .from(amTeamMembers)
    .innerJoin(users, eq(users.id, amTeamMembers.userId))
    .where(inArray(amTeamMembers.teamId, teamIds));
  const myTeam = members.find((m) => m.userId === viewerId);

  return rows.flatMap((r) => {
    const f = fields.get(r.fieldId);
    const home = teams.get(r.homeTeamId);
    const away = teams.get(r.awayTeamId);
    if (!f || !home || !away) return [];
    const needed = playersPerSide(r.format);
    const ma = avail.filter((a) => a.matchId === r.id);
    const mSlots = slots.filter((s) => s.matchId === r.id);
    const accepted = apps.filter((a) => a.status === "accepted" && mSlots.some((s) => s.id === a.openSlotId));
    const side = (teamId: string) => {
      const memberIds = new Set(members.filter((m) => m.teamId === teamId).map((m) => m.userId));
      const going = ma.filter((a) => a.teamId === teamId && a.status === "going" && memberIds.has(a.userId)).length;
      const guests = accepted.filter((a) => mSlots.find((s) => s.id === a.openSlotId)?.teamId === teamId).length;
      return { going: going + guests, guests, needed };
    };
    const inMatch = myTeam && (myTeam.teamId === r.homeTeamId || myTeam.teamId === r.awayTeamId) ? myTeam : null;
    const isGuest = !inMatch && accepted.some((a) => a.userId === viewerId);
    const myRow = ma.find((a) => a.userId === viewerId);
    const res = r.reservationId ? resBy.get(r.reservationId) : undefined;
    const roster =
      inMatch || isGuest
        ? [
            ...members
              .filter((m) => m.teamId === r.homeTeamId || m.teamId === r.awayTeamId)
              .map((m) => ({ userId: m.userId, displayName: m.displayName, teamId: m.teamId, status: ma.find((a) => a.userId === m.userId)?.status ?? null, guest: false })),
            ...accepted.map((a) => ({ userId: a.userId, displayName: a.displayName, teamId: mSlots.find((s) => s.id === a.openSlotId)!.teamId, status: "going" as const, guest: true })),
          ]
        : [];
    const openSlots: OpenSlotDTO[] = mSlots.map((s) => {
      const leaderHere = inMatch?.teamId === s.teamId && inMatch.role === "leader";
      const sApps = apps.filter((a) => a.openSlotId === s.id);
      return {
        id: s.id, matchId: r.id, teamId: s.teamId, needed: s.needed, accepted: sApps.filter((a) => a.status === "accepted").length,
        positionHint: s.positionHint, status: s.status,
        applications: leaderHere ? sApps.map((a) => ({ id: a.id, userId: a.userId, displayName: a.displayName, status: a.status })) : [],
      };
    });
    return [{
      id: r.id, status: r.status, format: r.format, slotStart: r.slotStart.toISOString(), slotEnd: r.slotEnd.toISOString(), home, away,
      pitch: stripPitch(f.pitch), field: stripField(f),
      reservation: res ? { id: res.id, status: res.status, priceMinor: res.quotedPriceMinor, currency: res.currency, expiresAt: res.expiresAt.toISOString() } : null,
      availability: { home: side(r.homeTeamId), away: side(r.awayTeamId) },
      myTeamId: inMatch?.teamId ?? null,
      myStatus: isGuest ? "going" : (myRow?.status ?? null),
      myRole: inMatch ? inMatch.role : isGuest ? "guest" : null,
      locked: availabilityLocked(r.slotStart, now),
      roster,
      openSlots,
    }];
  });
}

/** Everyone whose open screens show this match: both teams' members + accepted guests. */
export async function matchAudience(db: DbOrTx, m: { id: string; homeTeamId: string; awayTeamId: string }) {
  return [...new Set([...(await teamMemberIds(db, [m.homeTeamId, m.awayTeamId])), ...(await matchGuestIds(db, m.id))])];
}

async function loadMatch(db: DbOrTx, id: string) {
  const [m] = await db.select().from(amMatches).where(eq(amMatches.id, id));
  if (!m) throw err("NOT_FOUND", "Match not found");
  return m;
}

async function isBlocked(db: DbOrTx, a: string, b: string) {
  const rows = await db
    .select()
    .from(amBlocks)
    .where(or(and(eq(amBlocks.teamId, a), eq(amBlocks.blockedTeamId, b)), and(eq(amBlocks.teamId, b), eq(amBlocks.blockedTeamId, a))));
  return rows.length > 0;
}

async function liveTeamRow(db: DbOrTx, id: string) {
  const [t] = await db.select().from(amTeams).where(and(eq(amTeams.id, id), isNull(amTeams.deletedAt)));
  if (!t) throw err("NOT_FOUND", "Team not found");
  return t;
}

export default async function matchRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  // ── challenges ────────────────────────────────────────────────────────────
  app.post("/am/challenges", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const b = body(req, CreateChallengeBody);
    const now = new Date();
    const start = new Date(b.slotStart);
    const row = await retryTx(db, async (tx) => {
      const from = await requireLeader(tx, me.id);
      if (b.toTeamId === from.teamId) throw err("BAD_REQUEST", "A team cannot challenge itself");
      const fromTeam = await liveTeamRow(tx, from.teamId);
      await liveTeamRow(tx, b.toTeamId);
      if (await isBlocked(tx, from.teamId, b.toTeamId)) throw err("TEAM_BLOCKED", "This team cannot be challenged");
      const field = (await fieldsWithPitch(tx, [b.fieldId])).get(b.fieldId);
      if (!field || !field.active) throw err("NOT_FOUND", "Field not found");
      if (!field.pitch.isClaimed) throw err("PITCH_UNCLAIMED", "This pitch takes bookings by phone only");
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(amChallenges)
        .where(and(eq(amChallenges.fromTeamId, from.teamId), gt(amChallenges.createdAt, new Date(now.getTime() - 86400e3))));
      if (n >= CHALLENGES_PER_DAY) throw err("RATE_LIMITED", "Teams can send 5 challenges per day");
      const slot = await findSlot(tx, field, start, now);
      if (slot.status !== "free") throw err("SLOT_TAKEN", "This slot is no longer free");
      const expiresAt = challengeExpiresAt(now, start);
      if (expiresAt.getTime() <= now.getTime()) throw err("CHALLENGE_EXPIRED", "Kickoff is too close to send a challenge");
      const [c] = await tx
        .insert(amChallenges)
        .values({
          fromTeamId: from.teamId, toTeamId: b.toTeamId, fieldId: b.fieldId, slotStart: slot.startAt, slotEnd: slot.endAt, format: b.format,
          message: b.message, createdBy: me.id, expiresAt, createdAt: now,
        })
        .returning();
      const toUsers = await teamMemberIds(tx, [b.toTeamId]);
      await emitPlay(tx, {
        kind: "challenge.created",
        userIds: [...(await teamMemberIds(tx, [from.teamId])), ...toUsers],
        teamIds: [from.teamId, b.toTeamId],
        notify: notifyOf("challenge.received", await teamLeaderIds(tx, [b.toTeamId]), { team: fromTeam.name, when: whenLabel(slot.startAt, field.pitch.timezone), pitch: field.pitch.name }, "/play"),
      });
      return c!;
    });
    return reply.code(201).send((await challengeDTOs(db, [row]))[0]);
  });

  app.get("/am/challenges", async (req) => {
    const me = requireUser(req);
    const q = query(req, ListChallengesQuery);
    const teamId = q.teamId ?? (await myMembership(db, me.id))?.teamId;
    if (!teamId) return { incoming: [], outgoing: [] };
    const since = new Date(Date.now() - 14 * 86400e3);
    const rows = await db
      .select()
      .from(amChallenges)
      .where(and(or(eq(amChallenges.fromTeamId, teamId), eq(amChallenges.toTeamId, teamId)), gte(amChallenges.createdAt, since)))
      .orderBy(desc(amChallenges.createdAt))
      .limit(50);
    const dtos = await challengeDTOs(db, rows);
    return { incoming: dtos.filter((c) => c.to.id === teamId), outgoing: dtos.filter((c) => c.from.id === teamId) };
  });

  app.patch("/am/challenges/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { action } = body(req, ChallengeActionBody);
    const now = new Date();
    const outcome = await retryTx(db, async (tx) => {
      const [c] = await tx.select().from(amChallenges).where(eq(amChallenges.id, id)).for("update");
      if (!c) throw err("NOT_FOUND", "Challenge not found");
      if (c.status === "expired") throw err("CHALLENGE_EXPIRED", "This challenge has expired");
      if (c.status !== "pending") throw err("INVALID_STATE", `Challenge is ${c.status}`);
      if (action === "cancel") await requireLeader(tx, me.id, c.fromTeamId);
      else await requireLeader(tx, me.id, c.toTeamId);
      if (action !== "cancel" && c.expiresAt.getTime() <= now.getTime()) return "expired" as const;
      const field = (await fieldsWithPitch(tx, [c.fieldId])).get(c.fieldId)!;
      const fromTeam = await liveTeamRow(tx, c.fromTeamId);
      const toTeam = await liveTeamRow(tx, c.toTeamId);
      const fromUsers = await teamMemberIds(tx, [c.fromTeamId]);
      const toUsers = await teamMemberIds(tx, [c.toTeamId]);
      const when = whenLabel(c.slotStart, field.pitch.timezone);

      if (action === "decline" || action === "cancel") {
        const status = action === "decline" ? "declined" : "cancelled";
        await tx.update(amChallenges).set({ status, respondedAt: now }).where(eq(amChallenges.id, id));
        await emitPlay(tx, {
          kind: `challenge.${status}`,
          userIds: [...fromUsers, ...toUsers],
          teamIds: [c.fromTeamId, c.toTeamId],
          notify:
            action === "decline"
              ? notifyOf("challenge.declined", fromUsers, { team: toTeam.name, when }, "/play")
              : notifyOf("challenge.cancelled", await teamLeaderIds(tx, [c.toTeamId]), { team: fromTeam.name, when }, "/play"),
        });
        return "done" as const;
      }

      // accept ⇒ ONE transaction: match(awaiting_pitch) + reservation(requested); exclusion violation ⇒ SLOT_TAKEN
      if (await isBlocked(tx, c.fromTeamId, c.toTeamId)) throw err("TEAM_BLOCKED", "These teams cannot play each other");
      if (!field.active) throw err("NOT_FOUND", "Field not found");
      if (!field.pitch.isClaimed) throw err("PITCH_UNCLAIMED", "This pitch takes bookings by phone only");
      const slot = await findSlot(tx, field, c.slotStart, now);
      if (slot.status !== "free") throw err("SLOT_TAKEN", "This slot was just taken");
      await tx.update(amChallenges).set({ status: "accepted", respondedAt: now }).where(eq(amChallenges.id, id));
      const [m] = await tx
        .insert(amMatches)
        .values({ challengeId: c.id, homeTeamId: c.fromTeamId, awayTeamId: c.toTeamId, fieldId: c.fieldId, format: c.format, slotStart: c.slotStart, slotEnd: c.slotEnd, status: "awaiting_pitch" })
        .returning();
      const [r] = await tx
        .insert(pitchReservations)
        .values({
          fieldId: c.fieldId, startAt: c.slotStart, endAt: c.slotEnd, requesterUserId: c.createdBy ?? me.id, amTeamId: c.fromTeamId, amMatchId: m!.id,
          status: "requested", quotedPriceMinor: slot.priceMinor, currency: slot.currency, contactNote: c.message, createdAt: now,
          expiresAt: reservationExpiresAt(now, c.slotStart),
        })
        .returning();
      await tx.update(amMatches).set({ reservationId: r!.id }).where(eq(amMatches.id, m!.id));
      const owner = field.pitch.ownerUserId;
      await emitPlay(tx, {
        kind: "challenge.accepted",
        userIds: [...fromUsers, ...toUsers, ...(owner ? [owner] : [])],
        teamIds: [c.fromTeamId, c.toTeamId],
        matchId: m!.id,
        reservationId: r!.id,
        pitchId: field.pitch.id,
        notify: notifyOf("challenge.accepted", fromUsers, { team: toTeam.name, when }, `/play/matches/${m!.id}`),
      });
      if (owner) {
        await emitPlay(tx, {
          kind: "reservation.requested",
          userIds: [owner],
          reservationId: r!.id,
          pitchId: field.pitch.id,
          notify: notifyOf("reservation.requested", [owner], { team: fromTeam.name, when, pitch: field.pitch.name }, `/owner/pitches/${field.pitch.id}/requests`),
        });
      }
      return m!.id;
    });
    if (outcome === "expired") {
      await retryTx(db, async (tx) => {
        const [c] = await tx.update(amChallenges).set({ status: "expired" }).where(and(eq(amChallenges.id, id), eq(amChallenges.status, "pending"))).returning();
        if (c) await emitPlay(tx, { kind: "challenge.expired", userIds: await teamMemberIds(tx, [c.fromTeamId, c.toTeamId]), teamIds: [c.fromTeamId, c.toTeamId] });
      });
      throw err("CHALLENGE_EXPIRED", "This challenge has expired");
    }
    const [c] = await db.select().from(amChallenges).where(eq(amChallenges.id, id));
    return (await challengeDTOs(db, [c!]))[0];
  });

  // ── matches & availability ────────────────────────────────────────────────
  app.get("/am/matches", async (req) => {
    const me = requireUser(req);
    const q = query(req, ListMatchesQuery);
    const teamId = q.teamId ?? (await myMembership(db, me.id))?.teamId;
    const since = new Date(Date.now() - 7 * 86400e3);
    const guestOf = await db
      .select({ matchId: amOpenSlots.matchId })
      .from(amSlotApplications)
      .innerJoin(amOpenSlots, eq(amOpenSlots.id, amSlotApplications.openSlotId))
      .where(and(eq(amSlotApplications.userId, me.id), eq(amSlotApplications.status, "accepted")));
    const conds = [
      ...(teamId ? [eq(amMatches.homeTeamId, teamId), eq(amMatches.awayTeamId, teamId)] : []),
      ...(guestOf.length && !q.teamId ? [inArray(amMatches.id, guestOf.map((g) => g.matchId))] : []),
    ];
    if (!conds.length) return [];
    const rows = await db.select().from(amMatches).where(and(or(...conds), gte(amMatches.slotEnd, since))).orderBy(asc(amMatches.slotStart)).limit(50);
    return matchDTOs(db, rows, me.id);
  });

  app.get("/am/matches/:id", async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    return (await matchDTOs(db, [await loadMatch(db, id)], me.id))[0];
  });

  app.put("/am/matches/:id/availability", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { status } = body(req, AvailabilityBody);
    await retryTx(db, async (tx) => {
      const m = await loadMatch(tx, id);
      const mine = await myMembership(tx, me.id);
      if (!mine || (mine.teamId !== m.homeTeamId && mine.teamId !== m.awayTeamId)) throw err("FORBIDDEN", "Only team members can answer");
      if (m.status !== "awaiting_pitch" && m.status !== "confirmed") throw err("INVALID_STATE", `Match is ${m.status}`);
      if (availabilityLocked(m.slotStart, new Date())) throw err("AVAILABILITY_LOCKED", "Availability locks 30 minutes before kickoff");
      await tx
        .insert(amAvailability)
        .values({ matchId: id, userId: me.id, teamId: mine.teamId, status, updatedAt: new Date() })
        .onConflictDoUpdate({ target: [amAvailability.matchId, amAvailability.userId], set: { status, teamId: mine.teamId, updatedAt: new Date() } });
      await emitPlay(tx, { kind: "availability.changed", userIds: await matchAudience(tx, m), teamIds: [m.homeTeamId, m.awayTeamId], matchId: id });
    });
    return (await matchDTOs(db, [await loadMatch(db, id)], me.id))[0];
  });

  // ── open slots (need players) ─────────────────────────────────────────────
  app.post("/am/matches/:id/open-slots", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, OpenSlotBody);
    await retryTx(db, async (tx) => {
      const m = await loadMatch(tx, id);
      const mine = await myMembership(tx, me.id);
      if (!mine || mine.role !== "leader" || (mine.teamId !== m.homeTeamId && mine.teamId !== m.awayTeamId)) throw err("NOT_LEADER", "Only a leader of this match can open slots");
      if (m.status !== "awaiting_pitch" && m.status !== "confirmed") throw err("INVALID_STATE", `Match is ${m.status}`);
      if (m.slotStart.getTime() <= Date.now()) throw err("SLOT_IN_PAST", "This match has started");
      const [existing] = await tx.select().from(amOpenSlots).where(and(eq(amOpenSlots.matchId, id), eq(amOpenSlots.teamId, mine.teamId), inArray(amOpenSlots.status, ["open", "filled"])));
      if (existing) {
        const acc = (await tx.select({ n: sql<number>`count(*)::int` }).from(amSlotApplications).where(and(eq(amSlotApplications.openSlotId, existing.id), eq(amSlotApplications.status, "accepted"))))[0]?.n ?? 0;
        await tx.update(amOpenSlots).set({ needed: b.needed, positionHint: b.positionHint, status: acc >= b.needed ? "filled" : "open" }).where(eq(amOpenSlots.id, existing.id));
      } else {
        await tx.insert(amOpenSlots).values({ matchId: id, teamId: mine.teamId, needed: b.needed, positionHint: b.positionHint });
      }
      await emitPlay(tx, { kind: "openSlot.changed", userIds: await matchAudience(tx, m), teamIds: [m.homeTeamId, m.awayTeamId], matchId: id });
    });
    return reply.code(201).send((await matchDTOs(db, [await loadMatch(db, id)], me.id))[0]);
  });

  app.delete("/am/open-slots/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    await retryTx(db, async (tx) => {
      const [s] = await tx.select().from(amOpenSlots).where(eq(amOpenSlots.id, id));
      if (!s) throw err("NOT_FOUND", "Open slot not found");
      await requireLeader(tx, me.id, s.teamId);
      await tx.update(amOpenSlots).set({ status: "closed" }).where(eq(amOpenSlots.id, id));
      const m = await loadMatch(tx, s.matchId);
      await emitPlay(tx, { kind: "openSlot.closed", userIds: await matchAudience(tx, m), teamIds: [m.homeTeamId, m.awayTeamId], matchId: m.id });
    });
    return { closed: true };
  });

  async function visibleOpenSlots(db: DbOrTx, userId: string, origin: { lat: number; lng: number } | null, radiusKm: number, onlySlotId?: string) {
    if (!origin) return [];
    const o = pointSql(origin);
    return db
      .select({
        id: amOpenSlots.id, needed: amOpenSlots.needed, positionHint: amOpenSlots.positionHint, teamId: amOpenSlots.teamId,
        matchId: amMatches.id, homeTeamId: amMatches.homeTeamId, awayTeamId: amMatches.awayTeamId, slotStart: amMatches.slotStart, slotEnd: amMatches.slotEnd,
        format: amMatches.format, matchStatus: amMatches.status, fieldId: amMatches.fieldId,
        dist: sql<number>`ST_Distance(${pitches.geom}, ${o}) / 1000`,
      })
      .from(amOpenSlots)
      .innerJoin(amMatches, eq(amMatches.id, amOpenSlots.matchId))
      .innerJoin(pitchFields, eq(pitchFields.id, amMatches.fieldId))
      .innerJoin(pitches, eq(pitches.id, pitchFields.pitchId))
      .where(
        and(
          onlySlotId ? eq(amOpenSlots.id, onlySlotId) : undefined,
          eq(amOpenSlots.status, "open"),
          inArray(amMatches.status, ["awaiting_pitch", "confirmed"]),
          gt(amMatches.slotStart, new Date()),
          sql`ST_DWithin(${pitches.geom}, ${o}, ${radiusKm * 1000})`,
          sql`not exists (select 1 from am_team_members tm where tm.user_id = ${userId} and tm.team_id in (${amMatches.homeTeamId}, ${amMatches.awayTeamId}))`,
        ),
      )
      .orderBy(asc(amMatches.slotStart))
      .limit(100);
  }

  async function guestProfile(db: DbOrTx, userId: string) {
    const [u] = await db.select({ home: users.homeGeom, guest: users.availableAsGuest, radius: users.guestRadiusKm }).from(users).where(eq(users.id, userId));
    return u!;
  }

  app.get("/am/open-slots/nearby", async (req): Promise<OpenSlotsNearbyResponse> => {
    const me = requireUser(req);
    const q = query(req, OpenSlotsNearbyQuery);
    const u = await guestProfile(db, me.id);
    const origin = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : u.home;
    const base = { availableAsGuest: u.guest, radiusKm: u.radius, hasHome: !!origin };
    if (!u.guest || !origin) return { ...base, slots: [] };
    const rows = await visibleOpenSlots(db, me.id, origin, u.radius);
    const teams = await teamRefs(db, rows.flatMap((r) => [r.homeTeamId, r.awayTeamId]));
    const fields = await fieldsWithPitch(db, rows.map((r) => r.fieldId));
    const ids = rows.map((r) => r.id);
    const apps = ids.length ? await db.select().from(amSlotApplications).where(inArray(amSlotApplications.openSlotId, ids)) : [];
    const slots: NearbyOpenSlotDTO[] = rows.flatMap((r) => {
      const team = teams.get(r.teamId);
      const opp = teams.get(r.teamId === r.homeTeamId ? r.awayTeamId : r.homeTeamId);
      const f = fields.get(r.fieldId);
      if (!team || !opp || !f) return [];
      const mine = apps.find((a) => a.openSlotId === r.id && a.userId === me.id);
      return [{
        id: r.id, needed: r.needed, accepted: apps.filter((a) => a.openSlotId === r.id && a.status === "accepted").length, positionHint: r.positionHint,
        team, opponent: opp, match: { id: r.matchId, slotStart: r.slotStart.toISOString(), slotEnd: r.slotEnd.toISOString(), format: r.format, status: r.matchStatus },
        pitch: stripPitch(f.pitch), distanceKm: roundDistanceKm(Number(r.dist)), myApplication: mine ? { id: mine.id, status: mine.status } : null,
      }];
    });
    return { ...base, slots };
  });

  app.post("/am/open-slots/:id/apply", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const out = await retryTx(db, async (tx) => {
      const u = await guestProfile(tx, me.id);
      if (!u.guest) throw err("FORBIDDEN", "Turn on 'available as guest' first");
      const [row] = await visibleOpenSlots(tx, me.id, u.home, u.radius, id);
      if (!row) throw err("NOT_FOUND", "Open slot not found nearby");
      const [existing] = await tx.select().from(amSlotApplications).where(and(eq(amSlotApplications.openSlotId, id), eq(amSlotApplications.userId, me.id)));
      let appId: string;
      if (existing) {
        if (existing.status === "pending" || existing.status === "accepted") return { id: existing.id, status: existing.status };
        if (existing.status === "declined") throw err("INVALID_STATE", "Your application was declined");
        await tx.update(amSlotApplications).set({ status: "pending" }).where(eq(amSlotApplications.id, existing.id));
        appId = existing.id;
      } else {
        const [a] = await tx.insert(amSlotApplications).values({ openSlotId: id, userId: me.id }).returning({ id: amSlotApplications.id });
        appId = a!.id;
      }
      const leaders = await teamLeaderIds(tx, [row.teamId]);
      const name = (await displayNames(tx, [me.id])).get(me.id) ?? "";
      await emitPlay(tx, {
        kind: "slot.application",
        userIds: [me.id, ...(await teamMemberIds(tx, [row.teamId]))],
        teamIds: [row.teamId],
        matchId: row.matchId,
        notify: notifyOf("slot.application", leaders, { name }, `/play/matches/${row.matchId}`),
      });
      return { id: appId, status: "pending" };
    });
    return reply.code(201).send(out);
  });

  app.patch("/am/slot-applications/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const { action } = body(req, SlotApplicationActionBody);
    return retryTx(db, async (tx) => {
      const [a] = await tx.select().from(amSlotApplications).where(eq(amSlotApplications.id, id)).for("update");
      if (!a) throw err("NOT_FOUND", "Application not found");
      const [s] = await tx.select().from(amOpenSlots).where(eq(amOpenSlots.id, a.openSlotId)).for("update");
      const m = await loadMatch(tx, s!.matchId);
      if (action === "withdraw") {
        if (a.userId !== me.id) throw err("FORBIDDEN", "Not your application");
        if (a.status !== "pending" && a.status !== "accepted") throw err("INVALID_STATE", `Application is ${a.status}`);
        await tx.update(amSlotApplications).set({ status: "withdrawn" }).where(eq(amSlotApplications.id, id));
        if (a.status === "accepted" && s!.status === "filled") await tx.update(amOpenSlots).set({ status: "open" }).where(eq(amOpenSlots.id, s!.id));
      } else {
        await requireLeader(tx, me.id, s!.teamId);
        if (a.status !== "pending") throw err("INVALID_STATE", `Application is ${a.status}`);
        if (action === "accept") {
          if (s!.status !== "open") throw err("INVALID_STATE", "All guest places are filled");
          const acc = (await tx.select({ n: sql<number>`count(*)::int` }).from(amSlotApplications).where(and(eq(amSlotApplications.openSlotId, s!.id), eq(amSlotApplications.status, "accepted"))))[0]?.n ?? 0;
          await tx.update(amSlotApplications).set({ status: "accepted" }).where(eq(amSlotApplications.id, id));
          if (acc + 1 >= s!.needed) await tx.update(amOpenSlots).set({ status: "filled" }).where(eq(amOpenSlots.id, s!.id));
        } else {
          await tx.update(amSlotApplications).set({ status: "declined" }).where(eq(amSlotApplications.id, id));
        }
      }
      const status = action === "withdraw" ? "withdrawn" : action === "accept" ? "accepted" : "declined";
      const [team] = await tx.select({ name: amTeams.name }).from(amTeams).where(eq(amTeams.id, s!.teamId));
      await emitPlay(tx, {
        kind: `slot.${status}`,
        userIds: [a.userId, ...(await matchAudience(tx, m))],
        teamIds: [m.homeTeamId, m.awayTeamId],
        matchId: m.id,
        notify: action === "withdraw" ? null : notifyOf(action === "accept" ? "slot.accepted" : "slot.declined", [a.userId], { team: team?.name ?? "" }, `/play/matches/${m.id}`),
      });
      return { id, status };
    });
  });
}
