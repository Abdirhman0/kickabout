import { useQuery } from "@tanstack/react-query";
import type {
  AnalyticsDTO, DealDTO, OwnerCalendarDTO, OwnerPitchDTO, OwnerReservationDTO, RecurringDTO,
} from "@pw/contracts";
import { get, qs } from "../../lib/api.ts";
import { LIVE } from "../play/api.ts";

export const ownerKeys = {
  pitches: ["owner", "pitches"] as const,
  unclaimed: ["owner", "unclaimed"] as const,
  pitch: (id: string) => ["owner", "pitch", id] as const,
  calendar: (id: string, from: string, days: number) => ["owner", "calendar", id, from, days] as const,
  requests: (id: string | undefined, status: string) => ["owner", "requests", id ?? "", status] as const,
  deals: (id: string) => ["owner", "deals", id] as const,
  recurring: (id: string) => ["owner", "recurring", id] as const,
  analytics: (id: string) => ["owner", "analytics", id] as const,
};

export const useOwnerPitches = () => useQuery({ queryKey: ownerKeys.pitches, queryFn: () => get<OwnerPitchDTO[]>("/owner/pitches"), ...LIVE });
export const useUnclaimed = () =>
  useQuery({ queryKey: ownerKeys.unclaimed, queryFn: () => get<{ id: string; name: string; areaLabel: string; addressText: string }[]>("/owner/unclaimed") });
export const useOwnerPitch = (id: string) => useQuery({ queryKey: ownerKeys.pitch(id), queryFn: () => get<OwnerPitchDTO>(`/owner/pitches/${id}`), ...LIVE });
export const useCalendar = (id: string, from: string, days = 7) =>
  useQuery({ queryKey: ownerKeys.calendar(id, from, days), queryFn: () => get<OwnerCalendarDTO>(`/owner/calendar${qs({ pitchId: id, from, days })}`), ...LIVE });
export const useRequests = (pitchId: string | undefined, status = "") =>
  useQuery({
    queryKey: ownerKeys.requests(pitchId, status),
    queryFn: () => get<OwnerReservationDTO[]>(`/owner/reservations${qs({ pitchId, status: status || undefined })}`),
    ...LIVE,
  });
export const useDeals = (id: string) => useQuery({ queryKey: ownerKeys.deals(id), queryFn: () => get<DealDTO[]>(`/owner/deals${qs({ pitchId: id })}`), ...LIVE });
export const useRecurring = (id: string) => useQuery({ queryKey: ownerKeys.recurring(id), queryFn: () => get<RecurringDTO[]>(`/owner/recurring${qs({ pitchId: id })}`), ...LIVE });
export const useAnalytics = (id: string) => useQuery({ queryKey: ownerKeys.analytics(id), queryFn: () => get<AnalyticsDTO>(`/owner/analytics${qs({ pitchId: id })}`), ...LIVE });

// ── pricing grid ⇄ rules (pure, unit-tested) ────────────────────────────────
/** Grid hours of a business day: 06:00 … 05:00 next morning (24 columns). */
export const GRID_HOURS = Array.from({ length: 24 }, (_, i) => i + 6);
export type GridCell = { open: boolean; priceMinor: number; peak: boolean };
export type Grid = GridCell[][]; // [weekday 0..6][hourIndex 0..23]
export type RuleIn = { weekday: number; openTime: string; closeTime: string; slotMinutes: number; priceMinor: number; peak: boolean };

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");

/** Rules → grid. A rule opening before 06:00 belongs to the previous business day's late hours. */
export function rulesToGrid(rules: RuleIn[]): Grid {
  const grid: Grid = Array.from({ length: 7 }, () => GRID_HOURS.map(() => ({ open: false, priceMinor: 0, peak: false })));
  for (const r of rules) {
    let open = toMin(r.openTime);
    let close = toMin(r.closeTime);
    if (close <= open) close += 1440;
    let day = r.weekday;
    if (open < 360) {
      day = (day + 6) % 7;
      open += 1440;
      close += 1440;
    }
    for (let m = open; m < close; m += 60) {
      const idx = Math.floor(m / 60) - 6;
      if (idx >= 0 && idx < 24) grid[day]![idx] = { open: true, priceMinor: r.priceMinor, peak: r.peak };
    }
  }
  return grid;
}

/** Grid → compressed rules: one rule per contiguous run of open hours with equal price & peak. */
export function gridToRules(grid: Grid, slotMinutes: number): RuleIn[] {
  const out: RuleIn[] = [];
  grid.forEach((row, weekday) => {
    let i = 0;
    while (i < 24) {
      const c = row[i]!;
      if (!c.open) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < 24 && row[j]!.open && row[j]!.priceMinor === c.priceMinor && row[j]!.peak === c.peak) j++;
      const startH = i + 6;
      const endH = j + 6;
      if (startH >= 24) {
        out.push({ weekday: (weekday + 1) % 7, openTime: `${pad(startH - 24)}:00`, closeTime: `${pad(endH - 24)}:00`, slotMinutes, priceMinor: c.priceMinor, peak: c.peak });
      } else {
        out.push({ weekday, openTime: `${pad(startH)}:00`, closeTime: endH === 24 ? "24:00" : `${pad(endH % 24)}:00`, slotMinutes, priceMinor: c.priceMinor, peak: c.peak });
      }
      i = j;
    }
  });
  return out;
}
