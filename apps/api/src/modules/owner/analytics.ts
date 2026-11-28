import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { addDays, type AnalyticsDTO } from "@pw/contracts";
import { amTeams, pitchFields, pitches, pitchReservations, searchDemandLog, type DbOrTx } from "@pw/db";
import { loadSlotData, pointSql, slotsForDay, windowFor } from "../play/common.ts";

/** Missed demand radius (§8.5). */
export const MISSED_DEMAND_KM = 5;

const overlaps = (aS: number, aE: number, bS: number, bE: number) => aS < bE && bS < aE;

/**
 * Owner analytics for business days [from, to] in the pitch timezone:
 * occupancy % per weekday × hour (confirmed/completed/no-show reservations + blocks + recurring vs. scheduled slots),
 * revenue estimate (quoted prices of confirmed + completed), no-show rate, missed demand within 5 km, top requesting teams.
 */
export async function ownerAnalytics(db: DbOrTx, p: typeof pitches.$inferSelect, from: string, to: string, now = new Date()): Promise<AnalyticsDTO> {
  const fields = await db.select().from(pitchFields).where(eq(pitchFields.pitchId, p.id));
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400e3) + 1);
  const w = windowFor(from, days);
  const data = await loadSlotData(db, fields.map((f) => f.id), w.start, w.end);

  const cells = new Map<string, { weekday: number; hour: number; available: number; used: number }>();
  let revenue = 0;
  let confirmedCount = 0;
  let noShow = 0;
  let completed = 0;
  const rangeStart = w.start.getTime();
  const rangeEnd = w.end.getTime();
  for (const f of fields) {
    const d = data.get(f.id)!;
    const held = d.reservations.filter((r) => ["confirmed", "completed", "no_show"].includes(r.status));
    for (let i = 0; i < days; i++) {
      const date = addDays(from, i);
      for (const s of slotsForDay(d, date, p.timezone, p.currency, now, true)) {
        const hour = Number(s.localTime.slice(0, 2));
        const key = `${s.weekday}:${hour}`;
        const c = cells.get(key) ?? { weekday: s.weekday, hour, available: 0, used: 0 };
        c.available++;
        const used =
          s.cause === "block" || s.cause === "recurring" || s.cause === "confirmed" ||
          held.some((r) => overlaps(s.startAt.getTime(), s.endAt.getTime(), r.startAt.getTime(), r.endAt.getTime()));
        if (used) c.used++;
        cells.set(key, c);
      }
    }
    for (const r of d.reservations) {
      const t = r.startAt.getTime();
      if (t < rangeStart || t > rangeEnd) continue;
      if (r.status === "confirmed" || r.status === "completed") {
        revenue += r.quotedPriceMinor;
        confirmedCount++;
      }
      if (r.status === "no_show") noShow++;
      if (r.status === "completed") completed++;
    }
  }
  const occupancy = [...cells.values()]
    .map((c) => ({ ...c, pct: c.available ? Math.round((c.used / c.available) * 1000) / 10 : 0 }))
    .sort((a, b) => a.weekday - b.weekday || a.hour - b.hour);
  const totAvail = occupancy.reduce((s, c) => s + c.available, 0);
  const totUsed = occupancy.reduce((s, c) => s + c.used, 0);

  const near = sql`ST_DWithin(${searchDemandLog.geom}, ${pointSql(p.geom)}, ${MISSED_DEMAND_KM * 1000})`;
  const missedWhere = and(near, eq(searchDemandLog.hadFreeSlot, false), gte(searchDemandLog.wantedDate, from), lte(searchDemandLog.wantedDate, to));
  const byDay = await db
    .select({ date: searchDemandLog.wantedDate, count: sql<number>`count(*)::int` })
    .from(searchDemandLog)
    .where(missedWhere)
    .groupBy(searchDemandLog.wantedDate)
    .orderBy(searchDemandLog.wantedDate);
  const points = await db
    .select({
      lat: sql<number>`round(ST_Y(${searchDemandLog.geom}::geometry)::numeric, 2)::float8`,
      lng: sql<number>`round(ST_X(${searchDemandLog.geom}::geometry)::numeric, 2)::float8`,
      count: sql<number>`count(*)::int`,
    })
    .from(searchDemandLog)
    .where(missedWhere)
    .groupBy(sql`1`, sql`2`)
    .orderBy(desc(sql`3`))
    .limit(50);

  const fieldIds = fields.map((f) => f.id);
  const top = fieldIds.length
    ? await db
        .select({ teamId: pitchReservations.amTeamId, count: sql<number>`count(*)::int`, name: amTeams.name, shortCode: amTeams.shortCode, crestSeed: amTeams.crestSeed })
        .from(pitchReservations)
        .innerJoin(amTeams, eq(amTeams.id, pitchReservations.amTeamId))
        .where(and(inArray(pitchReservations.fieldId, fieldIds), isNotNull(pitchReservations.amTeamId), gte(pitchReservations.startAt, w.start), lte(pitchReservations.startAt, w.end)))
        .groupBy(pitchReservations.amTeamId, amTeams.name, amTeams.shortCode, amTeams.crestSeed)
        .orderBy(desc(sql`count(*)`))
        .limit(5)
    : [];

  return {
    pitchId: p.id,
    from,
    to,
    currency: p.currency,
    occupancy,
    overallOccupancyPct: totAvail ? Math.round((totUsed / totAvail) * 1000) / 10 : 0,
    revenueMinor: revenue,
    confirmedCount,
    noShowRate: noShow + completed ? Math.round((noShow / (noShow + completed)) * 1000) / 1000 : 0,
    noShowCount: noShow,
    missedDemand: { total: byDay.reduce((s, r) => s + Number(r.count), 0), byDay: byDay.map((r) => ({ date: r.date, count: Number(r.count) })), points: points.map((r) => ({ lat: Number(r.lat), lng: Number(r.lng), count: Number(r.count) })) },
    topTeams: top.map((t) => ({ teamId: t.teamId!, name: t.name, shortCode: t.shortCode, crestSeed: t.crestSeed, count: Number(t.count) })),
  };
}
