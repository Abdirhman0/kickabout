import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { and, asc, eq, gt, gte, inArray, lt, sql } from "drizzle-orm";
import {
  AnalyticsQuery, BlockBody, CalendarQuery, DealsBody, FieldBody, OwnerReservationActionBody, OwnerReservationsQuery, PatchDealBody, PatchFieldBody,
  PatchPitchBody, PatchRecurringBody, PitchIdQuery, PitchProfileBody, RangeQuery, RecurringBody, ReplaceRulesBody, RuleBody, addDays, err, weekdayOf,
  type BlockDTO, type CalendarCell, type DealDTO, type OwnerCalendarDTO, type OwnerPitchDTO, type RecurringDTO, type RuleDTO,
} from "@pw/contracts";
import {
  pitchBlocks, pitchDeals, pitchFields, pitches, pitchRecurring, pitchReservations, pitchScheduleRules, type DbOrTx,
} from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { IdParam, body, params, query, writeLimit } from "../../lib/http.ts";
import { requireRole, type SessionUser } from "../../lib/session.ts";
import { emitPlay, loadSlotData, reservationDTOs, slotsForDay, teamRefs, todayIn, windowFor } from "../play/common.ts";
import { applyReservationAction } from "../play/reservations.ts";
import { ownerAnalytics } from "./analytics.ts";

const ruleTime = (t: string) => t.slice(0, 5);
const ruleDTO = (r: typeof pitchScheduleRules.$inferSelect): RuleDTO => ({
  id: r.id, weekday: r.weekday, openTime: ruleTime(r.openTime), closeTime: ruleTime(r.closeTime), slotMinutes: r.slotMinutes, priceMinor: r.priceMinor, peak: r.peak,
});
const blockDTO = (b: typeof pitchBlocks.$inferSelect): BlockDTO => ({ id: b.id, fieldId: b.fieldId, startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString(), reason: b.reason, note: b.note });
const dealDTO = (d: typeof pitchDeals.$inferSelect): DealDTO => ({ id: d.id, fieldId: d.fieldId, startAt: d.startAt.toISOString(), endAt: d.endAt.toISOString(), discountPct: d.discountPct, createdAt: d.createdAt.toISOString() });
const recurringDTO = (r: typeof pitchRecurring.$inferSelect): RecurringDTO => ({
  id: r.id, fieldId: r.fieldId, weekday: r.weekday, startTime: ruleTime(r.startTime), durationMin: r.durationMin, label: r.label, contactNote: r.contactNote,
  fromDate: r.fromDate, toDate: r.toDate, status: r.status,
});

/** Owner (or admin) of the pitch, else FORBIDDEN/NOT_FOUND. */
async function ownPitch(db: DbOrTx, me: SessionUser, pitchId: string) {
  const [p] = await db.select().from(pitches).where(eq(pitches.id, pitchId));
  if (!p) throw err("NOT_FOUND", "Pitch not found");
  if (p.ownerUserId !== me.id && me.role !== "admin") throw err("FORBIDDEN", "Not your pitch");
  return p;
}
async function ownField(db: DbOrTx, me: SessionUser, fieldId: string) {
  const [f] = await db.select().from(pitchFields).where(eq(pitchFields.id, fieldId));
  if (!f) throw err("NOT_FOUND", "Field not found");
  const p = await ownPitch(db, me, f.pitchId);
  return { field: f, pitch: p };
}
const owner = (req: FastifyRequest) => requireRole(req, "owner", "admin");
const ChildParam = z.object({ id: z.string().uuid(), childId: z.string().uuid() });

async function ownerPitchDTO(db: DbOrTx, p: typeof pitches.$inferSelect): Promise<OwnerPitchDTO> {
  const fields = await db.select().from(pitchFields).where(eq(pitchFields.pitchId, p.id)).orderBy(asc(pitchFields.name));
  const rules = fields.length ? await db.select().from(pitchScheduleRules).where(inArray(pitchScheduleRules.fieldId, fields.map((f) => f.id))) : [];
  const [{ n } = { n: 0 }] = fields.length
    ? await db
        .select({ n: sql<number>`count(*)::int` })
        .from(pitchReservations)
        .where(and(inArray(pitchReservations.fieldId, fields.map((f) => f.id)), eq(pitchReservations.status, "requested"), sql`${pitchReservations.expiresAt} > now()`))
    : [];
  return {
    id: p.id, name: p.name, areaLabel: p.areaLabel, timezone: p.timezone, currency: p.currency, description: p.description,
    location: { lat: p.geom.lat, lng: p.geom.lng }, addressText: p.addressText, phone: p.phone, whatsapp: p.whatsapp, paymentMethods: p.paymentMethods,
    amenities: p.amenities, isClaimed: p.isClaimed,
    fields: fields.map((f) => ({
      id: f.id, name: f.name, format: f.format, surface: f.surface, indoor: f.indoor, active: f.active,
      rules: rules.filter((r) => r.fieldId === f.id).map(ruleDTO).sort((a, b) => a.weekday - b.weekday || a.openTime.localeCompare(b.openTime)),
    })),
    pendingRequests: n,
  };
}

/** Every owner write re-syncs the owner's other open screens (and tells affected players where relevant). */
const touched = (tx: DbOrTx, me: SessionUser, pitchId: string, kind: string) => emitPlay(tx, { kind, userIds: [me.id], pitchId });

async function assertNoBooking(db: DbOrTx, fieldId: string, start: Date, end: Date, exceptId?: string) {
  const rows = await db
    .select({ id: pitchReservations.id })
    .from(pitchReservations)
    .where(and(eq(pitchReservations.fieldId, fieldId), inArray(pitchReservations.status, ["requested", "confirmed"]), lt(pitchReservations.startAt, end), gt(pitchReservations.endAt, start)));
  if (rows.some((r) => r.id !== exceptId)) throw err("SLOT_TAKEN", "A reservation already holds this time");
}

export default async function ownerRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;

  // ── pitches ───────────────────────────────────────────────────────────────
  app.get("/owner/pitches", async (req) => {
    const me = owner(req);
    const rows = await db.select().from(pitches).where(me.role === "admin" ? undefined : eq(pitches.ownerUserId, me.id)).orderBy(asc(pitches.name));
    return Promise.all(rows.map((p) => ownerPitchDTO(db, p)));
  });

  /** Unclaimed listings an owner may claim (§15 business listings). */
  app.get("/owner/unclaimed", async (req) => {
    owner(req);
    const rows = await db.select().from(pitches).where(eq(pitches.isClaimed, false)).orderBy(asc(pitches.name)).limit(50);
    return rows.map((p) => ({ id: p.id, name: p.name, areaLabel: p.areaLabel, addressText: p.addressText, timezone: p.timezone, currency: p.currency }));
  });

  app.get("/owner/pitches/:id", async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    return ownerPitchDTO(db, await ownPitch(db, me, id));
  });

  app.post("/owner/pitches", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const b = body(req, PitchProfileBody);
    const p = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(pitches)
        .values({
          ownerUserId: me.id, name: b.name, description: b.description, geom: b.location, addressText: b.addressText, areaLabel: b.areaLabel, phone: b.phone,
          whatsapp: b.whatsapp, paymentMethods: b.paymentMethods, amenities: b.amenities, timezone: b.timezone, currency: b.currency, isClaimed: true,
        })
        .returning();
      await touched(tx, me, row!.id, "pitch.created");
      return row!;
    });
    return reply.code(201).send(await ownerPitchDTO(db, p));
  });

  app.patch("/owner/pitches/:id", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchPitchBody);
    await db.transaction(async (tx) => {
      await ownPitch(tx, me, id);
      const patch: Partial<typeof pitches.$inferInsert> = {};
      for (const k of ["name", "description", "addressText", "areaLabel", "phone", "whatsapp", "paymentMethods", "amenities", "timezone", "currency"] as const) {
        if (b[k] !== undefined) (patch as Record<string, unknown>)[k] = b[k];
      }
      if (b.location) patch.geom = b.location;
      if (Object.keys(patch).length) await tx.update(pitches).set(patch).where(eq(pitches.id, id));
      await touched(tx, me, id, "pitch.updated");
    });
    return ownerPitchDTO(db, await ownPitch(db, me, id));
  });

  app.post("/owner/pitches/:id/claim", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    await db.transaction(async (tx) => {
      const [p] = await tx.select().from(pitches).where(eq(pitches.id, id)).for("update");
      if (!p) throw err("NOT_FOUND", "Pitch not found");
      if (p.isClaimed) throw err("CONFLICT", "This pitch is already claimed");
      await tx.update(pitches).set({ isClaimed: true, ownerUserId: me.id }).where(eq(pitches.id, id));
      await touched(tx, me, id, "pitch.claimed");
    });
    return ownerPitchDTO(db, await ownPitch(db, me, id));
  });

  // ── fields ────────────────────────────────────────────────────────────────
  app.get("/owner/fields", async (req) => {
    const me = owner(req);
    const q = query(req, z.object({ pitchId: z.string().uuid() }));
    await ownPitch(db, me, q.pitchId);
    return (await ownerPitchDTO(db, (await ownPitch(db, me, q.pitchId)))).fields;
  });
  app.post("/owner/fields", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const b = body(req, FieldBody);
    const f = await db.transaction(async (tx) => {
      await ownPitch(tx, me, b.pitchId);
      const [row] = await tx.insert(pitchFields).values(b).returning();
      await touched(tx, me, b.pitchId, "field.created");
      return row!;
    });
    return reply.code(201).send({ ...f, rules: [] });
  });
  app.patch("/owner/fields/:id", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchFieldBody);
    return db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, id);
      const [row] = await tx.update(pitchFields).set(b).where(eq(pitchFields.id, id)).returning();
      await touched(tx, me, pitch.id, "field.updated");
      return row;
    });
  });
  /** Fields are deactivated, not deleted (matches/challenges reference them). */
  app.delete("/owner/fields/:id", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    await db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, id);
      await tx.update(pitchFields).set({ active: false }).where(eq(pitchFields.id, id));
      await touched(tx, me, pitch.id, "field.deactivated");
    });
    return { active: false };
  });

  // ── schedule rules (weekly prices) ────────────────────────────────────────
  app.get("/owner/fields/:id/rules", async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    await ownField(db, me, id);
    return (await db.select().from(pitchScheduleRules).where(eq(pitchScheduleRules.fieldId, id))).map(ruleDTO);
  });
  app.post("/owner/fields/:id/rules", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, RuleBody);
    const r = await db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, id);
      const [row] = await tx.insert(pitchScheduleRules).values({ ...b, fieldId: id }).returning();
      await touched(tx, me, pitch.id, "rules.changed");
      return row!;
    });
    return reply.code(201).send(ruleDTO(r));
  });
  /** Replace the whole weekly grid of a field (pricing grid editor). */
  app.put("/owner/fields/:id/rules", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, ReplaceRulesBody);
    return db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, id);
      await tx.delete(pitchScheduleRules).where(eq(pitchScheduleRules.fieldId, id));
      const rows = b.rules.length ? await tx.insert(pitchScheduleRules).values(b.rules.map((r) => ({ ...r, fieldId: id }))).returning() : [];
      await touched(tx, me, pitch.id, "rules.changed");
      return rows.map(ruleDTO);
    });
  });
  app.patch("/owner/fields/:id/rules/:childId", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const p = params(req, ChildParam);
    const b = body(req, RuleBody.partial());
    return db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, p.id);
      const [row] = await tx.update(pitchScheduleRules).set(b).where(and(eq(pitchScheduleRules.id, p.childId), eq(pitchScheduleRules.fieldId, p.id))).returning();
      if (!row) throw err("NOT_FOUND", "Rule not found");
      await touched(tx, me, pitch.id, "rules.changed");
      return ruleDTO(row);
    });
  });
  app.delete("/owner/fields/:id/rules/:childId", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const p = params(req, ChildParam);
    await db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, p.id);
      await tx.delete(pitchScheduleRules).where(and(eq(pitchScheduleRules.id, p.childId), eq(pitchScheduleRules.fieldId, p.id)));
      await touched(tx, me, pitch.id, "rules.changed");
    });
    return reply.code(204).send();
  });

  // ── blocks (phone bookings, maintenance) ──────────────────────────────────
  app.get("/owner/fields/:id/blocks", async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const q = query(req, RangeQuery);
    await ownField(db, me, id);
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 7 * 86400e3);
    const to = q.to ? new Date(q.to) : new Date(Date.now() + 60 * 86400e3);
    const rows = await db.select().from(pitchBlocks).where(and(eq(pitchBlocks.fieldId, id), lt(pitchBlocks.startAt, to), gte(pitchBlocks.endAt, from))).orderBy(asc(pitchBlocks.startAt));
    return rows.map(blockDTO);
  });
  app.post("/owner/fields/:id/blocks", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, BlockBody);
    const row = await db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, id);
      await assertNoBooking(tx, id, new Date(b.startAt), new Date(b.endAt));
      const [r] = await tx.insert(pitchBlocks).values({ fieldId: id, startAt: new Date(b.startAt), endAt: new Date(b.endAt), reason: b.reason, note: b.note }).returning();
      await touched(tx, me, pitch.id, "block.created");
      return r!;
    });
    return reply.code(201).send(blockDTO(row));
  });
  app.patch("/owner/fields/:id/blocks/:childId", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const p = params(req, ChildParam);
    const b = body(req, z.object({ startAt: z.string().datetime({ offset: true }), endAt: z.string().datetime({ offset: true }), reason: z.enum(["phone_booking", "maintenance", "private_event", "other"]), note: z.string().max(200).nullable() }).partial());
    return db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, p.id);
      const [cur] = await tx.select().from(pitchBlocks).where(and(eq(pitchBlocks.id, p.childId), eq(pitchBlocks.fieldId, p.id)));
      if (!cur) throw err("NOT_FOUND", "Block not found");
      const start = b.startAt ? new Date(b.startAt) : cur.startAt;
      const end = b.endAt ? new Date(b.endAt) : cur.endAt;
      if (end <= start) throw err("VALIDATION", "endAt must be after startAt");
      await assertNoBooking(tx, p.id, start, end);
      const [row] = await tx.update(pitchBlocks).set({ startAt: start, endAt: end, ...(b.reason ? { reason: b.reason } : {}), ...(b.note !== undefined ? { note: b.note } : {}) }).where(eq(pitchBlocks.id, p.childId)).returning();
      await touched(tx, me, pitch.id, "block.updated");
      return blockDTO(row!);
    });
  });
  app.delete("/owner/fields/:id/blocks/:childId", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const p = params(req, ChildParam);
    await db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, p.id);
      await tx.delete(pitchBlocks).where(and(eq(pitchBlocks.id, p.childId), eq(pitchBlocks.fieldId, p.id)));
      await touched(tx, me, pitch.id, "block.deleted");
    });
    return reply.code(204).send();
  });

  // ── calendar (week view per field) ────────────────────────────────────────
  app.get("/owner/calendar", async (req): Promise<OwnerCalendarDTO> => {
    const me = owner(req);
    const q = query(req, CalendarQuery);
    const p = await ownPitch(db, me, q.pitchId);
    const from = q.from ?? todayIn(p.timezone);
    const fields = await db.select().from(pitchFields).where(and(eq(pitchFields.pitchId, p.id), eq(pitchFields.active, true))).orderBy(asc(pitchFields.name));
    const w = windowFor(from, q.days);
    const data = await loadSlotData(db, fields.map((f) => f.id), w.start, w.end);
    const teamIds = [...data.values()].flatMap((d) => d.reservations.flatMap((r) => (r.amTeamId ? [r.amTeamId] : [])));
    const teams = await teamRefs(db, teamIds);
    const now = new Date();
    return {
      pitchId: p.id, timezone: p.timezone, currency: p.currency, from, days: q.days,
      fields: fields.map((f) => {
        const d = data.get(f.id)!;
        return {
          field: { id: f.id, name: f.name, format: f.format, surface: f.surface, indoor: f.indoor, active: f.active },
          days: Array.from({ length: q.days }, (_, i) => {
            const date = addDays(from, i);
            const cells: CalendarCell[] = slotsForDay(d, date, p.timezone, p.currency, now, true).map((s) => {
              let label: string | null = null;
              if (s.cause === "block") label = d.blocks.find((b) => b.id === s.refId)?.note ?? d.blocks.find((b) => b.id === s.refId)?.reason ?? null;
              if (s.cause === "recurring") label = d.recurring.find((r) => r.id === s.refId)?.label ?? null;
              if (s.cause === "requested" || s.cause === "confirmed") {
                const r = d.reservations.find((x) => x.id === s.refId);
                label = r?.amTeamId ? teams.get(r.amTeamId)?.name ?? null : r?.contactNote || null;
              }
              return {
                startAt: s.startAt.toISOString(), endAt: s.endAt.toISOString(), localDate: s.localDate, localTime: s.localTime,
                kind: s.cause ?? "free", refId: s.refId, label, priceMinor: s.priceMinor, dealPct: s.dealPct, past: s.startAt.getTime() < now.getTime(),
              };
            });
            return { date, weekday: weekdayOf(date), cells };
          }),
        };
      }),
    };
  });

  // ── reservations inbox ────────────────────────────────────────────────────
  app.get("/owner/reservations", async (req) => {
    const me = owner(req);
    const q = query(req, OwnerReservationsQuery);
    const mine = q.pitchId ? [await ownPitch(db, me, q.pitchId)] : await db.select().from(pitches).where(me.role === "admin" ? undefined : eq(pitches.ownerUserId, me.id));
    if (!mine.length) return [];
    const fields = await db.select({ id: pitchFields.id }).from(pitchFields).where(inArray(pitchFields.pitchId, mine.map((p) => p.id)));
    if (!fields.length) return [];
    const rows = await db
      .select()
      .from(pitchReservations)
      .where(and(inArray(pitchReservations.fieldId, fields.map((f) => f.id)), q.status ? eq(pitchReservations.status, q.status) : undefined))
      .orderBy(q.status === "requested" || !q.status ? asc(pitchReservations.expiresAt) : asc(pitchReservations.startAt))
      .limit(200);
    return reservationDTOs(db, rows);
  });

  app.patch("/owner/reservations/:id", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const { action } = body(req, OwnerReservationActionBody);
    const row = await db.transaction(async (tx) => {
      const [r] = await tx.select({ fieldId: pitchReservations.fieldId }).from(pitchReservations).where(eq(pitchReservations.id, id));
      if (!r) throw err("NOT_FOUND", "Reservation not found");
      await ownField(tx, me, r.fieldId);
      return applyReservationAction(tx, id, action);
    });
    return (await reservationDTOs(db, [row]))[0];
  });

  // ── deals ("fill empty slots") ────────────────────────────────────────────
  app.get("/owner/deals", async (req) => {
    const me = owner(req);
    const q = query(req, PitchIdQuery);
    const pitchIds = q.pitchId ? [(await ownPitch(db, me, q.pitchId)).id] : (await db.select({ id: pitches.id }).from(pitches).where(eq(pitches.ownerUserId, me.id))).map((p) => p.id);
    if (!pitchIds.length) return [];
    const rows = await db
      .select({ d: pitchDeals })
      .from(pitchDeals)
      .innerJoin(pitchFields, eq(pitchFields.id, pitchDeals.fieldId))
      .where(and(inArray(pitchFields.pitchId, pitchIds), sql`${pitchDeals.endAt} > now() - interval '1 day'`))
      .orderBy(asc(pitchDeals.startAt));
    return rows.map((r) => dealDTO(r.d));
  });
  app.post("/owner/deals", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const b = body(req, DealsBody);
    const rows = await db.transaction(async (tx) => {
      const pitchIds = new Set<string>();
      for (const it of b.items) {
        if (new Date(it.endAt) <= new Date(it.startAt)) throw err("VALIDATION", "endAt must be after startAt");
        pitchIds.add((await ownField(tx, me, it.fieldId)).pitch.id);
      }
      const out = await tx.insert(pitchDeals).values(b.items.map((it) => ({ fieldId: it.fieldId, startAt: new Date(it.startAt), endAt: new Date(it.endAt), discountPct: b.discountPct }))).returning();
      for (const pid of pitchIds) await touched(tx, me, pid, "deal.created");
      return out;
    });
    return reply.code(201).send(rows.map(dealDTO));
  });
  app.patch("/owner/deals/:id", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchDealBody);
    return db.transaction(async (tx) => {
      const [d] = await tx.select().from(pitchDeals).where(eq(pitchDeals.id, id));
      if (!d) throw err("NOT_FOUND", "Deal not found");
      const { pitch } = await ownField(tx, me, d.fieldId);
      const [row] = await tx
        .update(pitchDeals)
        .set({ ...(b.discountPct ? { discountPct: b.discountPct } : {}), ...(b.startAt ? { startAt: new Date(b.startAt) } : {}), ...(b.endAt ? { endAt: new Date(b.endAt) } : {}) })
        .where(eq(pitchDeals.id, id))
        .returning();
      await touched(tx, me, pitch.id, "deal.updated");
      return dealDTO(row!);
    });
  });
  app.delete("/owner/deals/:id", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    await db.transaction(async (tx) => {
      const [d] = await tx.select().from(pitchDeals).where(eq(pitchDeals.id, id));
      if (!d) throw err("NOT_FOUND", "Deal not found");
      const { pitch } = await ownField(tx, me, d.fieldId);
      await tx.delete(pitchDeals).where(eq(pitchDeals.id, id));
      await touched(tx, me, pitch.id, "deal.deleted");
    });
    return reply.code(204).send();
  });

  // ── recurring bookings ────────────────────────────────────────────────────
  app.get("/owner/recurring", async (req) => {
    const me = owner(req);
    const q = query(req, PitchIdQuery);
    const pitchIds = q.pitchId ? [(await ownPitch(db, me, q.pitchId)).id] : (await db.select({ id: pitches.id }).from(pitches).where(eq(pitches.ownerUserId, me.id))).map((p) => p.id);
    if (!pitchIds.length) return [];
    const rows = await db
      .select({ r: pitchRecurring })
      .from(pitchRecurring)
      .innerJoin(pitchFields, eq(pitchFields.id, pitchRecurring.fieldId))
      .where(inArray(pitchFields.pitchId, pitchIds))
      .orderBy(asc(pitchRecurring.weekday), asc(pitchRecurring.startTime));
    return rows.map((x) => recurringDTO(x.r));
  });
  app.post("/owner/recurring", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const b = body(req, RecurringBody);
    const row = await db.transaction(async (tx) => {
      const { pitch } = await ownField(tx, me, b.fieldId);
      const [r] = await tx.insert(pitchRecurring).values(b).returning();
      await touched(tx, me, pitch.id, "recurring.created");
      return r!;
    });
    return reply.code(201).send(recurringDTO(row));
  });
  app.patch("/owner/recurring/:id", { config: writeLimit }, async (req) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    const b = body(req, PatchRecurringBody);
    return db.transaction(async (tx) => {
      const [cur] = await tx.select().from(pitchRecurring).where(eq(pitchRecurring.id, id));
      if (!cur) throw err("NOT_FOUND", "Recurring booking not found");
      const { pitch } = await ownField(tx, me, cur.fieldId);
      const [row] = await tx.update(pitchRecurring).set(b).where(eq(pitchRecurring.id, id)).returning();
      await touched(tx, me, pitch.id, "recurring.updated");
      return recurringDTO(row!);
    });
  });
  app.delete("/owner/recurring/:id", { config: writeLimit }, async (req, reply) => {
    const me = owner(req);
    const { id } = params(req, IdParam);
    await db.transaction(async (tx) => {
      const [cur] = await tx.select().from(pitchRecurring).where(eq(pitchRecurring.id, id));
      if (!cur) throw err("NOT_FOUND", "Recurring booking not found");
      const { pitch } = await ownField(tx, me, cur.fieldId);
      await tx.delete(pitchRecurring).where(eq(pitchRecurring.id, id));
      await touched(tx, me, pitch.id, "recurring.deleted");
    });
    return reply.code(204).send();
  });

  // ── analytics ─────────────────────────────────────────────────────────────
  app.get("/owner/analytics", async (req) => {
    const me = owner(req);
    const q = query(req, AnalyticsQuery);
    const p = await ownPitch(db, me, q.pitchId);
    const today = todayIn(p.timezone);
    return ownerAnalytics(db, p, q.from ?? addDays(today, -28), q.to ?? addDays(today, 14));
  });
}
