/**
 * Pure time-zone helpers + the free-slot algorithm (PLAN §8.5). No I/O, no dependencies beyond Intl.
 * Shared by the api (availability, challenges, reservations), the seed and the web (week grids).
 *
 * Wall-clock rules (deterministic):
 *  - Schedule rules are wall-clock times in the pitch timezone; `close <= open` means "closes after midnight"
 *    (the slots still belong to the rule's business day / weekday).
 *  - A wall time that does not exist (DST spring-forward gap) produces no slot.
 *  - An ambiguous wall time (DST fall-back) resolves to the EARLIER instant.
 *  - A slot always lasts exactly `slotMinutes` real minutes (end = start + duration in UTC).
 */

// ── dates & zones ───────────────────────────────────────────────────────────
const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(utcMs: number, tz: string): { y: number; m: number; d: number; hh: number; mm: number; ss: number } {
  const parts = dtf(tz).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "0");
  return { y: get("year"), m: get("month"), d: get("day"), hh: get("hour") % 24, mm: get("minute"), ss: get("second") };
}

/** Offset (minutes east of UTC) of `tz` at the given instant. */
export function tzOffsetMinutes(utcMs: number, tz: string): number {
  const p = zonedParts(utcMs, tz);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60000);
}

export type LocalDate = string; // "YYYY-MM-DD"

const pad = (n: number) => String(n).padStart(2, "0");

export function parseLocalDate(d: LocalDate): { y: number; m: number; d: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) throw new Error(`invalid date ${d}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/** Adds whole days to a calendar date (no time zone involved). */
export function addDays(d: LocalDate, n: number): LocalDate {
  const p = parseLocalDate(d);
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 0 = Sunday … 6 = Saturday for a calendar date. */
export function weekdayOf(d: LocalDate): number {
  const p = parseLocalDate(d);
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

/** Calendar date of an instant in `tz`. */
export function localDateOf(utcMs: number, tz: string): LocalDate {
  const p = zonedParts(utcMs, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** "HH:MM" of an instant in `tz`. */
export function localTimeOf(utcMs: number, tz: string): string {
  const p = zonedParts(utcMs, tz);
  return `${pad(p.hh)}:${pad(p.mm)}`;
}

/** "HH:MM[:SS]" (also "24:00") → minutes after midnight. */
export function parseTime(t: string): number {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (!m) throw new Error(`invalid time ${t}`);
  return Number(m[1]) * 60 + Number(m[2]);
}

export const formatTime = (minutes: number): string => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`;

/**
 * Converts a wall-clock time (date + minutes after that date's midnight, may exceed 1440) in `tz` to UTC ms.
 * Returns null when that wall time does not exist (DST gap); the earlier instant when ambiguous.
 */
export function zonedWallToUtc(date: LocalDate, minutes: number, tz: string): number | null {
  const p = parseLocalDate(date);
  const wall = Date.UTC(p.y, p.m - 1, p.d) + minutes * 60000; // the wall clock read as if it were UTC
  const candidates = new Set<number>();
  for (const probe of [wall - 14 * 3600e3, wall, wall + 14 * 3600e3]) candidates.add(wall - tzOffsetMinutes(probe, tz) * 60000);
  const valid = [...candidates].filter((t) => t + tzOffsetMinutes(t, tz) * 60000 === wall).sort((a, b) => a - b);
  return valid[0] ?? null;
}

// ── free-slot algorithm ─────────────────────────────────────────────────────
export type ScheduleRule = {
  weekday: number; // 0 = Sunday … 6 = Saturday
  openTime: string; // "HH:MM[:SS]"
  closeTime: string; // <= openTime → after midnight; "24:00" allowed
  slotMinutes: number; // 60 | 90
  priceMinor: number;
  peak: boolean;
};
export type Interval = { startAt: Date; endAt: Date; id?: string };
export type ReservationInterval = Interval & { status: string };
export type DealInterval = Interval & { discountPct: number };
export type RecurringBooking = {
  id?: string;
  weekday: number;
  startTime: string;
  durationMin: number;
  fromDate: LocalDate;
  toDate: LocalDate | null;
  status: string; // only "active" blocks slots
};

export type SlotStatus = "free" | "pending" | "booked";
export type SlotCause = "requested" | "confirmed" | "block" | "recurring" | null;

export type ComputedSlot = {
  startAt: Date;
  endAt: Date;
  localDate: LocalDate; // business day the slot belongs to
  localTime: string; // wall-clock start "HH:MM"
  weekday: number; // of the business day
  status: SlotStatus;
  cause: SlotCause; // what occupies it (owner views only)
  refId: string | null; // id of the occupying row (owner views only)
  basePriceMinor: number;
  priceMinor: number; // after deal discount
  currency: string;
  peak: boolean;
  dealPct: number | null;
};

export type FieldDayInput = {
  date: LocalDate; // business day in the pitch timezone
  timezone: string;
  currency: string;
  rules: ScheduleRule[];
  blocks?: Interval[];
  reservations?: ReservationInterval[];
  recurring?: RecurringBooking[];
  deals?: DealInterval[];
  now: Date;
  /** Owner calendars keep past slots; public availability drops them. */
  includePast?: boolean;
};

const overlaps = (aS: number, aE: number, bS: number, bE: number) => aS < bE && bS < aE;

/** Applies a percentage discount, rounding to the nearest minor unit. */
export const discounted = (priceMinor: number, pct: number | null): number =>
  pct ? Math.round((priceMinor * (100 - pct)) / 100) : priceMinor;

/** Expands active recurring bookings into concrete intervals around `date` (prev/this/next calendar day). */
export function recurringOccurrences(rec: RecurringBooking[], date: LocalDate, tz: string): (Interval & { id?: string })[] {
  const out: (Interval & { id?: string })[] = [];
  for (const r of rec) {
    if (r.status !== "active") continue;
    for (const off of [-1, 0, 1]) {
      const d = addDays(date, off);
      if (weekdayOf(d) !== r.weekday) continue;
      if (d < r.fromDate || (r.toDate && d > r.toDate)) continue;
      const s = zonedWallToUtc(d, parseTime(r.startTime), tz);
      if (s === null) continue;
      out.push({ startAt: new Date(s), endAt: new Date(s + r.durationMin * 60000), ...(r.id ? { id: r.id } : {}) });
    }
  }
  return out;
}

/** Generates the labelled slots of one field for one business day (PLAN §8.5). Sorted by start. */
export function computeFieldDaySlots(input: FieldDayInput): ComputedSlot[] {
  const { date, timezone: tz, currency, now } = input;
  const weekday = weekdayOf(date);
  const blocks = input.blocks ?? [];
  const res = (input.reservations ?? []).filter((r) => r.status === "requested" || r.status === "confirmed");
  const recur = recurringOccurrences(input.recurring ?? [], date, tz);
  const deals = input.deals ?? [];
  const seen = new Set<number>();
  const out: ComputedSlot[] = [];

  for (const rule of input.rules) {
    if (rule.weekday !== weekday) continue;
    const open = parseTime(rule.openTime);
    let close = parseTime(rule.closeTime);
    if (close <= open) close += 1440;
    const step = rule.slotMinutes;
    for (let t = open; t + step <= close; t += step) {
      const s = zonedWallToUtc(date, t, tz);
      if (s === null) continue; // DST gap
      const e = s + step * 60000;
      if (seen.has(s)) continue; // overlapping rules: first rule wins
      if (!input.includePast && s < now.getTime()) continue;
      seen.add(s);

      let status: SlotStatus = "free";
      let cause: SlotCause = null;
      let refId: string | null = null;
      const b = blocks.find((x) => overlaps(s, e, x.startAt.getTime(), x.endAt.getTime()));
      const rc = b ? undefined : recur.find((x) => overlaps(s, e, x.startAt.getTime(), x.endAt.getTime()));
      const conf = res.find((x) => x.status === "confirmed" && overlaps(s, e, x.startAt.getTime(), x.endAt.getTime()));
      const reqd = res.find((x) => x.status === "requested" && overlaps(s, e, x.startAt.getTime(), x.endAt.getTime()));
      if (b) [status, cause, refId] = ["booked", "block", b.id ?? null];
      else if (rc) [status, cause, refId] = ["booked", "recurring", rc.id ?? null];
      else if (conf) [status, cause, refId] = ["booked", "confirmed", conf.id ?? null];
      else if (reqd) [status, cause, refId] = ["pending", "requested", reqd.id ?? null];

      let dealPct: number | null = null;
      for (const d of deals) {
        if (overlaps(s, e, d.startAt.getTime(), d.endAt.getTime())) dealPct = Math.max(dealPct ?? 0, d.discountPct);
      }
      out.push({
        startAt: new Date(s),
        endAt: new Date(e),
        localDate: date,
        localTime: localTimeOf(s, tz),
        weekday,
        status,
        cause,
        refId,
        basePriceMinor: rule.priceMinor,
        priceMinor: discounted(rule.priceMinor, dealPct),
        currency,
        peak: rule.peak,
        dealPct,
      });
    }
  }
  return out.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/**
 * The business days whose slots may contain the instant `at` (its own local date and the previous one,
 * because a business day can run past midnight).
 */
export function candidateBusinessDays(at: Date, tz: string): LocalDate[] {
  const d = localDateOf(at.getTime(), tz);
  return [addDays(d, -1), d];
}

// ── deterministic business rules (PLAN §8.5) ────────────────────────────────
export const HOUR_MS = 3600e3;
/** Challenge: expires_at = min(created_at + 24h, slot_start − 2h). */
export const challengeExpiresAt = (createdAt: Date, slotStart: Date): Date =>
  new Date(Math.min(createdAt.getTime() + 24 * HOUR_MS, slotStart.getTime() - 2 * HOUR_MS));
/** Reservation: expires_at = min(created_at + 2h, start_at − 1h). */
export const reservationExpiresAt = (createdAt: Date, startAt: Date): Date =>
  new Date(Math.min(createdAt.getTime() + 2 * HOUR_MS, startAt.getTime() - HOUR_MS));
/** Availability changes lock 30 min before kickoff. */
export const AVAILABILITY_LOCK_MS = 30 * 60e3;
export const availabilityLocked = (slotStart: Date, now: Date): boolean => now.getTime() >= slotStart.getTime() - AVAILABILITY_LOCK_MS;
/** Public distances are rounded to 0.5 km (§15 location privacy). */
export const roundDistanceKm = (km: number): number => Math.round(km * 2) / 2;
/** Stored home areas are rounded to 3 decimals (~110 m). */
export const round3 = (n: number): number => Math.round(n * 1000) / 1000;
/** Public map position of a team: its home area snapped to a 0.02° grid (~2 km cell), never the stored point. */
export const areaPoint = (p: { lat: number; lng: number }): { lat: number; lng: number } => ({
  lat: Math.round(p.lat * 50) / 50,
  lng: Math.round(p.lng * 50) / 50,
});
