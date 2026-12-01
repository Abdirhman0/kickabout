import { retryTx } from "../../lib/tx.ts";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  PitchAvailabilityQuery, PitchesQuery, ReservationCancelBody, ReservationRequestBody, addDays, err, reservationExpiresAt, roundDistanceKm,
  weekdayOf, type FieldDTO, type MatchFormat, type PitchAvailabilityDTO, type PitchDetailDTO, type PitchSummaryDTO,
} from "@pw/contracts";
import { amTeamMembers, pitchFields, pitches, pitchReservations, searchDemandLog, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireUser } from "../../lib/session.ts";
import { hideDemo, notDemo } from "../../lib/settings.ts";
import {
  displayNames, emitPlay, fieldsWithPitch, findSlot, loadSlotData, myMembership, notifyOf, pointSql, reservationDTOs, slotsForDay, teamMemberIds,
  teamRefs, toPublicSlot, todayIn, whenLabel, windowFor,
} from "./common.ts";
import { applyReservationAction } from "./reservations.ts";

export const RESERVATIONS_PER_DAY = 10;

type PitchRow = typeof pitches.$inferSelect;

const fieldDTO = (f: typeof pitchFields.$inferSelect): FieldDTO => ({ id: f.id, name: f.name, format: f.format, surface: f.surface, indoor: f.indoor, active: f.active });

/** Summaries with freeSlotCount for the business day `date` (default: today in each pitch's timezone). */
export async function pitchSummaries(
  db: DbOrTx,
  rows: (PitchRow & { dist: number | null })[],
  opts: { date?: string; format?: MatchFormat; now?: Date },
): Promise<PitchSummaryDTO[]> {
  const now = opts.now ?? new Date();
  if (!rows.length) return [];
  const fields = await db.select().from(pitchFields).where(and(inArray(pitchFields.pitchId, rows.map((p) => p.id)), eq(pitchFields.active, true)));
  const dates = rows.map((p) => opts.date ?? todayIn(p.timezone, now)).sort();
  const w = windowFor(dates[0]!, 1 + Math.max(0, (Date.parse(dates.at(-1)!) - Date.parse(dates[0]!)) / 86400e3));
  const data = await loadSlotData(db, fields.map((f) => f.id), w.start, w.end);
  return rows.map((p) => {
    const date = opts.date ?? todayIn(p.timezone, now);
    const pf = fields.filter((f) => f.pitchId === p.id);
    const counted = pf.filter((f) => !opts.format || f.format === opts.format);
    let free = 0;
    let minPrice: number | null = null;
    let hasDeal = false;
    let anyRules = false;
    for (const f of counted) {
      const d = data.get(f.id)!;
      if (d.rules.length) anyRules = true;
      for (const s of slotsForDay(d, date, p.timezone, p.currency, now)) {
        if (s.status !== "free") continue;
        free++;
        if (s.dealPct) hasDeal = true;
        minPrice = minPrice === null ? s.priceMinor : Math.min(minPrice, s.priceMinor);
      }
    }
    return {
      id: p.id, name: p.name, areaLabel: p.areaLabel, timezone: p.timezone, currency: p.currency,
      location: { lat: p.geom.lat, lng: p.geom.lng }, addressText: p.addressText, distanceKm: p.dist === null ? 0 : roundDistanceKm(p.dist),
      isClaimed: p.isClaimed, formats: [...new Set(pf.map((f) => f.format))].sort() as MatchFormat[], amenities: p.amenities, paymentMethods: p.paymentMethods,
      freeSlotCount: p.isClaimed && anyRules ? free : null, minPriceMinor: minPrice, hasDeal, date,
    };
  });
}

async function loadPitch(db: DbOrTx, id: string): Promise<PitchRow> {
  const [p] = await db.select().from(pitches).where(eq(pitches.id, id));
  if (!p) throw err("NOT_FOUND", "Pitch not found");
  return p;
}

export async function pitchAvailability(db: DbOrTx, p: PitchRow, from: string, days: number, fieldId?: string, now = new Date()): Promise<PitchAvailabilityDTO> {
  const fields = (await db.select().from(pitchFields).where(and(eq(pitchFields.pitchId, p.id), eq(pitchFields.active, true)))).filter((f) => !fieldId || f.id === fieldId);
  const w = windowFor(from, days);
  const data = await loadSlotData(db, fields.map((f) => f.id), w.start, w.end);
  return {
    pitchId: p.id,
    timezone: p.timezone,
    currency: p.currency,
    from,
    days,
    fields: fields
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({
        field: fieldDTO(f),
        days: Array.from({ length: days }, (_, i) => {
          const date = addDays(from, i);
          return { date, weekday: weekdayOf(date), slots: slotsForDay(data.get(f.id)!, date, p.timezone, p.currency, now).map(toPublicSlot) };
        }),
      })),
  };
}

export default async function pitchRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  app.get("/pitches", async (req) => {
    requireUser(req);
    const q = query(req, PitchesQuery);
    const origin = pointSql(q);
    const hide = await hideDemo(db);
    const rows = await db
      .select({ p: pitches, dist: sql<number>`ST_Distance(${pitches.geom}, ${origin}) / 1000` })
      .from(pitches)
      .where(
        and(
          sql`ST_DWithin(${pitches.geom}, ${origin}, ${q.radiusKm * 1000})`,
          notDemo(hide, pitches.isDemo),
          q.format ? sql`exists (select 1 from pitch_fields f where f.pitch_id = ${pitches.id} and f.active and f.format = ${q.format})` : undefined,
        ),
      )
      .orderBy(sql`ST_Distance(${pitches.geom}, ${origin})`)
      .limit(100);
    const out = await pitchSummaries(db, rows.map((r) => ({ ...r.p, dist: Number(r.dist) })), { date: q.date, format: q.format });
    if (q.date) {
      // missed-demand log (§8.5): every dated search
      await db.insert(searchDemandLog).values({
        geom: { lat: q.lat, lng: q.lng },
        radiusKm: q.radiusKm,
        wantedDate: q.date,
        format: q.format ?? null,
        resultPitchIds: out.map((p) => p.id),
        hadFreeSlot: out.some((p) => (p.freeSlotCount ?? 0) > 0),
      });
    }
    return out;
  });

  app.get("/pitches/:id", async (req): Promise<PitchDetailDTO> => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const p = await loadPitch(db, id);
    const [summary] = await pitchSummaries(db, [{ ...p, dist: null }], {});
    const fields = await db.select().from(pitchFields).where(and(eq(pitchFields.pitchId, id), eq(pitchFields.active, true)));
    return {
      ...summary!,
      description: p.description,
      phone: p.phone,
      whatsapp: p.whatsapp,
      fields: fields.map(fieldDTO).sort((a, b) => a.name.localeCompare(b.name)),
      isMine: p.ownerUserId === me.id,
    };
  });

  app.get("/pitches/:id/availability", async (req) => {
    requireUser(req);
    const { id } = params(req, IdParam);
    const q = query(req, PitchAvailabilityQuery);
    const p = await loadPitch(db, id);
    return pitchAvailability(db, p, q.from ?? todayIn(p.timezone), q.days, q.fieldId);
  });

  app.post("/pitches/:id/reservations", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    const b = body(req, ReservationRequestBody);
    const now = new Date();
    const row = await retryTx(db, async (tx) => {
      const p = await loadPitch(tx, id);
      if (!p.isClaimed || !p.ownerUserId) throw err("PITCH_UNCLAIMED", "This pitch takes bookings by phone or WhatsApp only");
      const field = (await fieldsWithPitch(tx, [b.fieldId])).get(b.fieldId);
      if (!field || field.pitch.id !== id || !field.active) throw err("NOT_FOUND", "Field not found");
      if (b.amTeamId) {
        const mine = await myMembership(tx, me.id);
        if (mine?.teamId !== b.amTeamId) throw err("FORBIDDEN", "You can only book for your own team");
      }
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(pitchReservations)
        .where(and(eq(pitchReservations.requesterUserId, me.id), isNull(pitchReservations.amMatchId), gt(pitchReservations.createdAt, new Date(now.getTime() - 86400e3))));
      if (n >= RESERVATIONS_PER_DAY) throw err("RATE_LIMITED", "You can send 10 reservation requests per day");
      const slot = await findSlot(tx, field, new Date(b.startAt), now);
      if (slot.status !== "free") throw err("SLOT_TAKEN", "This slot is no longer free");
      const expiresAt = reservationExpiresAt(now, slot.startAt);
      if (expiresAt.getTime() <= now.getTime()) throw err("SLOT_IN_PAST", "Too close to kickoff — call the venue instead");
      const [r] = await tx
        .insert(pitchReservations)
        .values({
          fieldId: field.id, startAt: slot.startAt, endAt: slot.endAt, requesterUserId: me.id, amTeamId: b.amTeamId ?? null, status: "requested",
          quotedPriceMinor: slot.priceMinor, currency: slot.currency, contactNote: b.contactNote, createdAt: now, expiresAt,
        })
        .returning();
      const teamMembers = b.amTeamId ? await teamMemberIds(tx, [b.amTeamId]) : [];
      const who = b.amTeamId ? (await teamRefs(tx, [b.amTeamId])).get(b.amTeamId)?.name ?? "" : (await displayNames(tx, [me.id])).get(me.id) ?? "";
      await emitPlay(tx, {
        kind: "reservation.requested",
        userIds: [me.id, p.ownerUserId, ...teamMembers],
        teamIds: b.amTeamId ? [b.amTeamId] : [],
        reservationId: r!.id,
        pitchId: id,
        notify: notifyOf("reservation.requested", [p.ownerUserId], { team: who, when: whenLabel(slot.startAt, p.timezone), pitch: p.name }, `/owner/pitches/${id}/requests`),
      });
      return r!;
    });
    return reply.code(201).send((await reservationDTOs(db, [row]))[0]);
  });

  app.get("/reservations/mine", async (req) => {
    const me = requireUser(req);
    const mine = await myMembership(db, me.id);
    const rows = await db
      .select()
      .from(pitchReservations)
      .where(
        and(
          gt(pitchReservations.endAt, new Date(Date.now() - 7 * 86400e3)),
          mine
            ? sql`(${pitchReservations.requesterUserId} = ${me.id} or ${pitchReservations.amTeamId} = ${mine.teamId})`
            : eq(pitchReservations.requesterUserId, me.id),
        ),
      )
      .orderBy(desc(pitchReservations.startAt))
      .limit(50);
    return reservationDTOs(db, rows);
  });

  app.patch("/reservations/:id", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const { id } = params(req, IdParam);
    body(req, ReservationCancelBody);
    const row = await retryTx(db, async (tx) => {
      const [r] = await tx.select().from(pitchReservations).where(eq(pitchReservations.id, id));
      if (!r) throw err("NOT_FOUND", "Reservation not found");
      let allowed = r.requesterUserId === me.id;
      if (!allowed && r.amTeamId) {
        const [lead] = await tx.select().from(amTeamMembers).where(and(eq(amTeamMembers.teamId, r.amTeamId), eq(amTeamMembers.userId, me.id), eq(amTeamMembers.role, "leader")));
        allowed = !!lead;
      }
      if (!allowed) throw err("FORBIDDEN", "Only the requester can cancel");
      return applyReservationAction(tx, id, "cancel");
    });
    return (await reservationDTOs(db, [row]))[0];
  });
}
