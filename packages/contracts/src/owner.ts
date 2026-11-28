// owner contracts — owned by the play workstream (PLAN §8.4 owner routes, §11.8 Owner Console).
import { z } from "zod";
import { LatLng } from "./auth.ts";
import { Amenity, MatchFormat, PaymentMethod, PitchSurface, type FieldDTO, type PitchRef, type ReservationDTO } from "./play.ts";

const isoDateTime = z.string().datetime({ offset: true });
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-4]):[0-5]\d$/);
const uuid = z.string().uuid();
const tz = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");

export const PitchProfileBody = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(1000).default(""),
  location: LatLng,
  addressText: z.string().trim().max(200).default(""),
  areaLabel: z.string().trim().max(80).default(""),
  phone: z.string().trim().max(40).nullable().default(null),
  whatsapp: z.string().trim().max(40).nullable().default(null),
  paymentMethods: z.array(PaymentMethod).max(4).default(["cash"]),
  amenities: z.array(Amenity).max(8).default([]),
  timezone: tz,
  currency: z.string().regex(/^[A-Z]{3}$/),
});
export const PatchPitchBody = z
  .object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(1000),
    location: LatLng,
    addressText: z.string().trim().max(200),
    areaLabel: z.string().trim().max(80),
    phone: z.string().trim().max(40).nullable(),
    whatsapp: z.string().trim().max(40).nullable(),
    paymentMethods: z.array(PaymentMethod).max(4),
    amenities: z.array(Amenity).max(8),
    timezone: tz,
    currency: z.string().regex(/^[A-Z]{3}$/),
  })
  .partial();
export const FieldBody = z.object({
  pitchId: uuid,
  name: z.string().trim().min(1).max(40),
  format: MatchFormat,
  surface: PitchSurface.default("artificial"),
  indoor: z.boolean().default(false),
  active: z.boolean().default(true),
});
export const PatchFieldBody = FieldBody.omit({ pitchId: true }).partial();
export const RuleBody = z.object({
  weekday: z.number().int().min(0).max(6),
  openTime: time,
  closeTime: time,
  slotMinutes: z.union([z.literal(60), z.literal(90)]).default(60),
  priceMinor: z.number().int().min(0).max(1e10),
  peak: z.boolean().default(false),
});
export const ReplaceRulesBody = z.object({ rules: z.array(RuleBody).max(200) });
export const BlockBody = z
  .object({
    startAt: isoDateTime,
    endAt: isoDateTime,
    reason: z.enum(["phone_booking", "maintenance", "private_event", "other"]).default("phone_booking"),
    note: z.string().trim().max(200).nullable().default(null),
  })
  .refine((b) => new Date(b.endAt) > new Date(b.startAt), { message: "endAt must be after startAt" });
export const RangeQuery = z.object({ from: isoDateTime.optional(), to: isoDateTime.optional() });
export const PitchIdQuery = z.object({ pitchId: uuid.optional() });
export const DealsBody = z.object({
  discountPct: z.number().int().min(5).max(70),
  items: z.array(z.object({ fieldId: uuid, startAt: isoDateTime, endAt: isoDateTime })).min(1).max(60),
});
export const PatchDealBody = z.object({ discountPct: z.number().int().min(5).max(70), startAt: isoDateTime, endAt: isoDateTime }).partial();
export const RecurringBody = z.object({
  fieldId: uuid,
  weekday: z.number().int().min(0).max(6),
  startTime: time,
  durationMin: z.number().int().min(30).max(240),
  label: z.string().trim().min(1).max(80),
  contactNote: z.string().trim().max(200).nullable().default(null),
  fromDate: localDate,
  toDate: localDate.nullable().default(null),
  status: z.enum(["active", "paused", "ended"]).default("active"),
});
export const PatchRecurringBody = RecurringBody.omit({ fieldId: true }).partial();
export const OwnerReservationsQuery = z.object({
  status: z.enum(["requested", "confirmed", "declined", "cancelled", "expired", "no_show", "completed"]).optional(),
  pitchId: uuid.optional(),
});
export const OwnerReservationActionBody = z.object({ action: z.enum(["confirm", "decline", "no_show", "complete"]) });
export const CalendarQuery = z.object({ pitchId: uuid, from: localDate.optional(), days: z.coerce.number().int().min(1).max(14).default(7) });
export const AnalyticsQuery = z.object({ pitchId: uuid, from: localDate.optional(), to: localDate.optional() });

// ── DTOs ────────────────────────────────────────────────────────────────────
export type RuleDTO = { id: string; weekday: number; openTime: string; closeTime: string; slotMinutes: number; priceMinor: number; peak: boolean };
export type OwnerPitchDTO = PitchRef & {
  description: string;
  location: { lat: number; lng: number };
  addressText: string;
  phone: string | null;
  whatsapp: string | null;
  paymentMethods: string[];
  amenities: string[];
  isClaimed: boolean;
  fields: (FieldDTO & { rules: RuleDTO[] })[];
  pendingRequests: number;
};
export type CalendarCell = {
  startAt: string;
  endAt: string;
  localDate: string;
  localTime: string;
  kind: "free" | "requested" | "confirmed" | "block" | "recurring";
  refId: string | null;
  label: string | null; // team name / block reason / recurring label
  priceMinor: number;
  dealPct: number | null;
  past: boolean;
};
export type OwnerCalendarDTO = {
  pitchId: string;
  timezone: string;
  currency: string;
  from: string;
  days: number;
  fields: { field: FieldDTO; days: { date: string; weekday: number; cells: CalendarCell[] }[] }[];
};
export type BlockDTO = { id: string; fieldId: string; startAt: string; endAt: string; reason: string; note: string | null };
export type DealDTO = { id: string; fieldId: string; startAt: string; endAt: string; discountPct: number; createdAt: string };
export type RecurringDTO = {
  id: string;
  fieldId: string;
  weekday: number;
  startTime: string;
  durationMin: number;
  label: string;
  contactNote: string | null;
  fromDate: string;
  toDate: string | null;
  status: "active" | "paused" | "ended";
};
export type OwnerReservationDTO = ReservationDTO;
export type AnalyticsDTO = {
  pitchId: string;
  from: string;
  to: string;
  currency: string;
  occupancy: { weekday: number; hour: number; available: number; used: number; pct: number }[];
  overallOccupancyPct: number;
  revenueMinor: number;
  confirmedCount: number;
  noShowRate: number; // 0..1, private to the owner
  noShowCount: number;
  missedDemand: { total: number; byDay: { date: string; count: number }[]; points: { lat: number; lng: number; count: number }[] };
  topTeams: { teamId: string; name: string; shortCode: string; crestSeed: number; count: number }[];
};
