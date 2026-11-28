import { and, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  addDays, candidateBusinessDays, computeFieldDaySlots, err, localDateOf, localTimeOf, playNotifyKeys, weekdayOf,
  type AmTeamRef, type ComputedSlot, type FieldRef, type LocalDate, type PitchRef, type PlayNotifyKind, type PublicSlot,
  type ReservationDTO,
} from "@pw/contracts";
import {
  amSlotApplications, amOpenSlots, amTeamMembers, amTeams, pitchBlocks, pitchDeals, pitchFields, pitches, pitchRecurring,
  pitchReservations, pitchScheduleRules, users, type DbOrTx,
} from "@pw/db";
import { emitPlay } from "../../lib/events.ts";

export const pointSql = (p: { lat: number; lng: number }) => sql`ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography`;

// ── refs ────────────────────────────────────────────────────────────────────
export async function teamRefs(db: DbOrTx, ids: string[]): Promise<Map<string, AmTeamRef>> {
  const out = new Map<string, AmTeamRef>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const rows = await db
    .select({ id: amTeams.id, name: amTeams.name, shortCode: amTeams.shortCode, crestSeed: amTeams.crestSeed })
    .from(amTeams)
    .where(inArray(amTeams.id, uniq));
  for (const r of rows) out.set(r.id, r);
  return out;
}

export type FieldWithPitch = FieldRef & {
  pitch: PitchRef & { ownerUserId: string | null; isClaimed: boolean };
  active: boolean;
};

export async function fieldsWithPitch(db: DbOrTx, fieldIds: string[]): Promise<Map<string, FieldWithPitch>> {
  const out = new Map<string, FieldWithPitch>();
  const uniq = [...new Set(fieldIds)];
  if (!uniq.length) return out;
  const rows = await db
    .select({
      id: pitchFields.id, name: pitchFields.name, format: pitchFields.format, active: pitchFields.active,
      pitchId: pitches.id, pitchName: pitches.name, areaLabel: pitches.areaLabel, timezone: pitches.timezone, currency: pitches.currency,
      ownerUserId: pitches.ownerUserId, isClaimed: pitches.isClaimed,
    })
    .from(pitchFields)
    .innerJoin(pitches, eq(pitches.id, pitchFields.pitchId))
    .where(inArray(pitchFields.id, uniq));
  for (const r of rows) {
    out.set(r.id, {
      id: r.id, name: r.name, format: r.format, active: r.active,
      pitch: { id: r.pitchId, name: r.pitchName, areaLabel: r.areaLabel, timezone: r.timezone, currency: r.currency, ownerUserId: r.ownerUserId, isClaimed: r.isClaimed },
    });
  }
  return out;
}

export const stripPitch = (p: FieldWithPitch["pitch"]): PitchRef => ({ id: p.id, name: p.name, areaLabel: p.areaLabel, timezone: p.timezone, currency: p.currency });
export const stripField = (f: FieldWithPitch): FieldRef => ({ id: f.id, name: f.name, format: f.format });

// ── membership ──────────────────────────────────────────────────────────────
export async function myMembership(db: DbOrTx, userId: string) {
  const [m] = await db
    .select({ teamId: amTeamMembers.teamId, role: amTeamMembers.role })
    .from(amTeamMembers)
    .innerJoin(amTeams, eq(amTeams.id, amTeamMembers.teamId))
    .where(and(eq(amTeamMembers.userId, userId), isNull(amTeams.deletedAt)));
  return m ?? null;
}

export async function requireLeader(db: DbOrTx, userId: string, teamId?: string) {
  const m = await myMembership(db, userId);
  if (!m || (teamId && m.teamId !== teamId)) throw err("NOT_LEADER", "Only the team leader can do this");
  if (m.role !== "leader") throw err("NOT_LEADER", "Only the team leader can do this");
  return m;
}

export async function teamMemberIds(db: DbOrTx, teamIds: string[]): Promise<string[]> {
  const uniq = [...new Set(teamIds)];
  if (!uniq.length) return [];
  const rows = await db.select({ userId: amTeamMembers.userId }).from(amTeamMembers).where(inArray(amTeamMembers.teamId, uniq));
  return rows.map((r) => r.userId);
}

export async function teamLeaderIds(db: DbOrTx, teamIds: string[]): Promise<string[]> {
  const uniq = [...new Set(teamIds)];
  if (!uniq.length) return [];
  const rows = await db.select({ userId: amTeamMembers.userId }).from(amTeamMembers).where(and(inArray(amTeamMembers.teamId, uniq), eq(amTeamMembers.role, "leader")));
  return rows.map((r) => r.userId);
}

/** Accepted guests of a match (any team). */
export async function matchGuestIds(db: DbOrTx, matchId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: amSlotApplications.userId })
    .from(amSlotApplications)
    .innerJoin(amOpenSlots, eq(amOpenSlots.id, amSlotApplications.openSlotId))
    .where(and(eq(amOpenSlots.matchId, matchId), eq(amSlotApplications.status, "accepted")));
  return rows.map((r) => r.userId);
}

export async function displayNames(db: DbOrTx, ids: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids)];
  const out = new Map<string, string>();
  if (!uniq.length) return out;
  for (const r of await db.select({ id: users.id, n: users.displayName }).from(users).where(inArray(users.id, uniq))) out.set(r.id, r.n);
  return out;
}

// ── notifications ───────────────────────────────────────────────────────────
/** Short wall-clock label in the pitch timezone with Latin digits ("2026-12-03 21:00"). */
export const whenLabel = (at: Date, tz: string) => `${localDateOf(at.getTime(), tz)} ${localTimeOf(at.getTime(), tz)}`;

export function notifyOf(kind: PlayNotifyKind, userIds: string[], vars: Record<string, string | number>, url: string) {
  return { userIds: [...new Set(userIds)], kind, ...playNotifyKeys(kind), vars, url };
}

export { emitPlay };

// ── slots ───────────────────────────────────────────────────────────────────
type FieldSlotData = {
  rules: (typeof pitchScheduleRules.$inferSelect)[];
  blocks: (typeof pitchBlocks.$inferSelect)[];
  reservations: (typeof pitchReservations.$inferSelect)[];
  recurring: (typeof pitchRecurring.$inferSelect)[];
  deals: (typeof pitchDeals.$inferSelect)[];
};

/** Loads everything the free-slot algorithm needs for `fieldIds` over [from, to). */
export async function loadSlotData(db: DbOrTx, fieldIds: string[], from: Date, to: Date): Promise<Map<string, FieldSlotData>> {
  const out = new Map<string, FieldSlotData>();
  for (const id of fieldIds) out.set(id, { rules: [], blocks: [], reservations: [], recurring: [], deals: [] });
  if (!fieldIds.length) return out;
  const [rules, blocks, res, rec, deals] = await Promise.all([
    db.select().from(pitchScheduleRules).where(inArray(pitchScheduleRules.fieldId, fieldIds)),
    db.select().from(pitchBlocks).where(and(inArray(pitchBlocks.fieldId, fieldIds), lt(pitchBlocks.startAt, to), gte(pitchBlocks.endAt, from))),
    db.select().from(pitchReservations).where(and(inArray(pitchReservations.fieldId, fieldIds), lt(pitchReservations.startAt, to), gte(pitchReservations.endAt, from))),
    db.select().from(pitchRecurring).where(inArray(pitchRecurring.fieldId, fieldIds)),
    db.select().from(pitchDeals).where(and(inArray(pitchDeals.fieldId, fieldIds), lt(pitchDeals.startAt, to), gte(pitchDeals.endAt, from))),
  ]);
  for (const r of rules) out.get(r.fieldId)?.rules.push(r);
  for (const r of blocks) out.get(r.fieldId)?.blocks.push(r);
  for (const r of res) out.get(r.fieldId)?.reservations.push(r);
  for (const r of rec) out.get(r.fieldId)?.recurring.push(r);
  for (const r of deals) out.get(r.fieldId)?.deals.push(r);
  return out;
}

export function slotsForDay(data: FieldSlotData, date: LocalDate, tz: string, currency: string, now: Date, includePast = false): ComputedSlot[] {
  return computeFieldDaySlots({
    date,
    timezone: tz,
    currency,
    now,
    includePast,
    rules: data.rules.map((r) => ({ weekday: r.weekday, openTime: r.openTime, closeTime: r.closeTime, slotMinutes: r.slotMinutes, priceMinor: r.priceMinor, peak: r.peak })),
    blocks: data.blocks.map((b) => ({ id: b.id, startAt: b.startAt, endAt: b.endAt })),
    reservations: data.reservations.map((r) => ({ id: r.id, startAt: r.startAt, endAt: r.endAt, status: r.status })),
    recurring: data.recurring.map((r) => ({ id: r.id, weekday: r.weekday, startTime: r.startTime, durationMin: r.durationMin, fromDate: r.fromDate, toDate: r.toDate, status: r.status })),
    deals: data.deals.map((d) => ({ id: d.id, startAt: d.startAt, endAt: d.endAt, discountPct: d.discountPct })),
  });
}

/** UTC window that covers business days [from, from+days) in any timezone (with margin). */
export function windowFor(from: LocalDate, days: number): { start: Date; end: Date } {
  return { start: new Date(Date.parse(`${from}T00:00:00Z`) - 36 * 3600e3), end: new Date(Date.parse(`${addDays(from, days)}T00:00:00Z`) + 48 * 3600e3) };
}

export const toPublicSlot = (s: ComputedSlot): PublicSlot => ({
  startAt: s.startAt.toISOString(),
  endAt: s.endAt.toISOString(),
  localDate: s.localDate,
  localTime: s.localTime,
  status: s.status,
  priceMinor: s.priceMinor,
  basePriceMinor: s.basePriceMinor,
  currency: s.currency,
  peak: s.peak,
  dealPct: s.dealPct,
});

/** Finds the scheduled slot of `fieldId` that starts exactly at `start` (or throws). */
export async function findSlot(db: DbOrTx, field: FieldWithPitch, start: Date, now: Date): Promise<ComputedSlot> {
  if (start.getTime() < now.getTime()) throw err("SLOT_IN_PAST", "This slot has already started");
  const days = candidateBusinessDays(start, field.pitch.timezone);
  const w = windowFor(days[0]!, 2);
  const data = (await loadSlotData(db, [field.id], w.start, w.end)).get(field.id)!;
  for (const d of days) {
    const hit = slotsForDay(data, d, field.pitch.timezone, field.pitch.currency, now).find((s) => s.startAt.getTime() === start.getTime());
    if (hit) return hit;
  }
  throw err("BAD_REQUEST", "No scheduled slot starts at this time");
}

export function todayIn(tz: string, now = new Date()): LocalDate {
  return localDateOf(now.getTime(), tz);
}

export { weekdayOf };

// ── reservation DTO ─────────────────────────────────────────────────────────
export async function reservationDTOs(db: DbOrTx, rows: (typeof pitchReservations.$inferSelect)[]): Promise<ReservationDTO[]> {
  const fields = await fieldsWithPitch(db, rows.map((r) => r.fieldId));
  const teams = await teamRefs(db, rows.flatMap((r) => (r.amTeamId ? [r.amTeamId] : [])));
  const names = await displayNames(db, rows.flatMap((r) => (r.requesterUserId ? [r.requesterUserId] : [])));
  return rows.flatMap((r) => {
    const f = fields.get(r.fieldId);
    if (!f) return [];
    return [{
      id: r.id,
      status: r.status,
      startAt: r.startAt.toISOString(),
      endAt: r.endAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      priceMinor: r.quotedPriceMinor,
      currency: r.currency,
      contactNote: r.contactNote,
      pitch: stripPitch(f.pitch),
      field: stripField(f),
      team: r.amTeamId ? teams.get(r.amTeamId) ?? null : null,
      matchId: r.amMatchId,
      requester: r.requesterUserId ? { id: r.requesterUserId, displayName: names.get(r.requesterUserId) ?? "" } : null,
    }];
  });
}

/** Users affected by a reservation change: requester, team members of the linked match (or team), pitch owner, guests. */
export async function reservationAudience(db: DbOrTx, r: typeof pitchReservations.$inferSelect, ownerUserId: string | null, matchTeams: string[] = []) {
  const teamIds = matchTeams.length ? matchTeams : r.amTeamId ? [r.amTeamId] : [];
  const members = await teamMemberIds(db, teamIds);
  const guests = r.amMatchId ? await matchGuestIds(db, r.amMatchId) : [];
  return {
    teamIds,
    members: [...new Set([...members, ...(r.requesterUserId ? [r.requesterUserId] : [])])],
    all: [...new Set([...members, ...guests, ...(r.requesterUserId ? [r.requesterUserId] : []), ...(ownerUserId ? [ownerUserId] : [])])],
  };
}


