// play contracts — owned by the play workstream (PLAN §1.3, §7.5, §8.4 Play + Pitches, §8.5).
import { z } from "zod";
import { LatLng } from "./auth.ts";

export * from "./play-slots.ts";

export const MatchFormat = z.enum(["F5", "F6", "F7", "F8", "F11"]);
export type MatchFormat = z.infer<typeof MatchFormat>;
export const PLAYERS_PER_SIDE: Record<MatchFormat, number> = { F5: 5, F6: 6, F7: 7, F8: 8, F11: 11 };
export const playersPerSide = (f: MatchFormat): number => PLAYERS_PER_SIDE[f];

export const PositionHint = z.enum(["GK", "DF", "MF", "FW", "ANY"]);
export type PositionHint = z.infer<typeof PositionHint>;
export const PAYMENT_METHODS = ["cash", "card_on_site", "bank_transfer", "mobile_wallet"] as const;
export const PaymentMethod = z.enum(PAYMENT_METHODS);
export const AMENITIES = ["parking", "showers", "changing_rooms", "cafe", "lighting", "indoor", "bibs", "ball_rental"] as const;
export const Amenity = z.enum(AMENITIES);
export const PitchSurface = z.enum(["artificial", "grass", "indoor_hard"]);

const isoDateTime = z.string().datetime({ offset: true });
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.string().uuid();
/** 8-char invite code alphabet (no 0/O/1/I/L). */
export const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// ── request bodies / queries ────────────────────────────────────────────────
export const CreateTeamBody = z.object({
  name: z.string().trim().min(2).max(40),
  shortCode: z.string().trim().regex(/^[A-Za-z0-9]{2,4}$/).transform((s) => s.toUpperCase()),
  preferredFormat: MatchFormat.default("F7"),
  bio: z.string().trim().max(280).default(""),
  home: LatLng.optional(), // defaults to the creator's home area
  homeLabel: z.string().trim().min(2).max(80).optional(),
});
export type CreateTeamBody = z.infer<typeof CreateTeamBody>;
export const PatchTeamBody = z
  .object({
    name: z.string().trim().min(2).max(40),
    shortCode: z.string().trim().regex(/^[A-Za-z0-9]{2,4}$/).transform((s) => s.toUpperCase()),
    preferredFormat: MatchFormat,
    bio: z.string().trim().max(280),
    home: LatLng,
    homeLabel: z.string().trim().min(2).max(80),
  })
  .partial();
export const JoinByCodeBody = z.object({ inviteCode: z.string().trim().length(8).transform((s) => s.toUpperCase()) });
export const AcceptDeclineBody = z.object({ action: z.enum(["accept", "decline"]) });
export const TransferLeadershipBody = z.object({ userId: uuid });
export const NearbyQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(15),
  format: MatchFormat.optional(),
});
export const CreateChallengeBody = z.object({
  toTeamId: uuid,
  fieldId: uuid,
  slotStart: isoDateTime,
  format: MatchFormat,
  message: z.string().trim().max(280).default(""),
});
export type CreateChallengeBody = z.input<typeof CreateChallengeBody>;
export const ChallengeActionBody = z.object({ action: z.enum(["accept", "decline", "cancel"]) });
export const ListChallengesQuery = z.object({ teamId: uuid.optional() });
export const ListMatchesQuery = z.object({ teamId: uuid.optional() });
export const AvailabilityBody = z.object({ status: z.enum(["going", "not_going"]) });
export const OpenSlotBody = z.object({ needed: z.number().int().min(1).max(11), positionHint: PositionHint.default("ANY") });
export const OpenSlotsNearbyQuery = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
});
export const SlotApplicationActionBody = z.object({ action: z.enum(["accept", "decline", "withdraw"]) });
export const BlockTeamBody = z.object({ teamId: uuid });
export const ReportBody = z.object({
  targetType: z.enum(["team", "user", "pitch", "match", "game", "group", "place", "clip", "message"]),
  targetId: uuid,
  reason: z.string().trim().min(3).max(500),
});
export const PitchesQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(10),
  format: MatchFormat.optional(),
  date: localDate.optional(),
});
export const PitchAvailabilityQuery = z.object({
  from: localDate.optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
  fieldId: uuid.optional(),
});
export const ReservationRequestBody = z.object({
  fieldId: uuid,
  startAt: isoDateTime,
  amTeamId: uuid.optional(),
  contactNote: z.string().trim().max(280).default(""),
});
export const ReservationCancelBody = z.object({ action: z.literal("cancel") });

// ── response DTOs ───────────────────────────────────────────────────────────
export type AmTeamRef = { id: string; name: string; shortCode: string; crestSeed: number };
export type AmTeamSummary = AmTeamRef & {
  preferredFormat: MatchFormat;
  homeLabel: string;
  memberCount: number;
  distanceKm: number | null; // rounded to 0.5 km
  areaPoint: { lat: number; lng: number } | null; // 0.02° grid cell, never the stored point
  isMine: boolean;
};
export type AmMember = { userId: string; displayName: string; role: "leader" | "member"; joinedAt: string };
export type AmTeamDetail = AmTeamSummary & {
  bio: string;
  leaderUserId: string | null;
  members: AmMember[]; // members only see the roster; others get []
  inviteCode: string | null; // members only
  myRole: "leader" | "member" | null;
  joinRequests: { id: string; userId: string; displayName: string; createdAt: string }[]; // leader only
  myJoinRequest: { id: string; status: string } | null;
  blockedByMe: boolean;
  deleted: boolean;
};
export type PitchRef = { id: string; name: string; areaLabel: string; timezone: string; currency: string };
export type FieldRef = { id: string; name: string; format: MatchFormat };
export type ChallengeDTO = {
  id: string;
  status: "pending" | "accepted" | "declined" | "cancelled" | "expired";
  from: AmTeamRef;
  to: AmTeamRef;
  pitch: PitchRef;
  field: FieldRef;
  slotStart: string;
  slotEnd: string;
  format: MatchFormat;
  message: string;
  expiresAt: string;
  createdAt: string;
  matchId: string | null;
};
export type SideAvailability = { going: number; guests: number; needed: number };
export type OpenSlotDTO = {
  id: string;
  matchId: string;
  teamId: string;
  needed: number;
  accepted: number;
  positionHint: PositionHint;
  status: "open" | "filled" | "closed";
  applications: { id: string; userId: string; displayName: string; status: string }[]; // leader of the team only
};
export type MatchDTO = {
  id: string;
  status: "awaiting_pitch" | "confirmed" | "cancelled" | "completed";
  format: MatchFormat;
  slotStart: string;
  slotEnd: string;
  home: AmTeamRef;
  away: AmTeamRef;
  pitch: PitchRef;
  field: FieldRef;
  reservation: { id: string; status: string; priceMinor: number; currency: string; expiresAt: string } | null;
  availability: { home: SideAvailability; away: SideAvailability };
  myTeamId: string | null;
  myStatus: "going" | "not_going" | null; // null = no answer (counts as not going)
  myRole: "leader" | "member" | "guest" | null;
  locked: boolean;
  roster: { userId: string; displayName: string; teamId: string; status: "going" | "not_going" | null; guest: boolean }[];
  openSlots: OpenSlotDTO[];
};
export type NearbyOpenSlotDTO = {
  id: string;
  needed: number;
  accepted: number;
  positionHint: PositionHint;
  team: AmTeamRef;
  opponent: AmTeamRef;
  match: { id: string; slotStart: string; slotEnd: string; format: MatchFormat; status: string };
  pitch: PitchRef;
  distanceKm: number;
  myApplication: { id: string; status: string } | null;
};
export type OpenSlotsNearbyResponse = { availableAsGuest: boolean; radiusKm: number; hasHome: boolean; slots: NearbyOpenSlotDTO[] };

export type PublicSlot = {
  startAt: string;
  endAt: string;
  localDate: string;
  localTime: string;
  status: "free" | "pending" | "booked";
  priceMinor: number;
  basePriceMinor: number;
  currency: string;
  peak: boolean;
  dealPct: number | null;
};
export type FieldDTO = { id: string; name: string; format: MatchFormat; surface: "artificial" | "grass" | "indoor_hard"; indoor: boolean; active: boolean };
export type PitchSummaryDTO = PitchRef & {
  location: { lat: number; lng: number }; // business address — public by design (§15)
  addressText: string;
  distanceKm: number;
  isClaimed: boolean;
  formats: MatchFormat[];
  amenities: string[];
  paymentMethods: string[];
  freeSlotCount: number | null; // null when the pitch publishes no schedule
  minPriceMinor: number | null;
  hasDeal: boolean;
  date: string; // the business day freeSlotCount refers to
};
export type PitchDetailDTO = PitchSummaryDTO & {
  description: string;
  phone: string | null;
  whatsapp: string | null;
  fields: FieldDTO[];
  isMine: boolean;
};
export type PitchAvailabilityDTO = {
  pitchId: string;
  timezone: string;
  currency: string;
  from: string;
  days: number;
  fields: { field: FieldDTO; days: { date: string; weekday: number; slots: PublicSlot[] }[] }[];
};
export type ReservationDTO = {
  id: string;
  status: "requested" | "confirmed" | "declined" | "cancelled" | "expired" | "no_show" | "completed";
  startAt: string;
  endAt: string;
  expiresAt: string;
  createdAt: string;
  priceMinor: number;
  currency: string;
  contactNote: string;
  pitch: PitchRef;
  field: FieldRef;
  team: AmTeamRef | null;
  matchId: string | null;
  requester: { id: string; displayName: string } | null;
};
export type MyPlayDTO = {
  team: AmTeamDetail | null;
  matches: MatchDTO[];
  incoming: ChallengeDTO[];
  outgoing: ChallengeDTO[];
  reservations: ReservationDTO[];
};

/** Notification kinds produced by the Play module (titleKey/bodyKey = `play:notify.<key>.title|body`). */
export const PLAY_NOTIFY = {
  "challenge.received": "challengeReceived",
  "challenge.accepted": "challengeAccepted",
  "challenge.declined": "challengeDeclined",
  "challenge.cancelled": "challengeCancelled",
  "challenge.expired": "challengeExpired",
  "reservation.requested": "reservationRequested",
  "reservation.confirmed": "reservationConfirmed",
  "reservation.declined": "reservationDeclined",
  "reservation.expired": "reservationExpired",
  "reservation.cancelled": "reservationCancelled",
  "slot.application": "slotApplication",
  "slot.accepted": "slotAccepted",
  "slot.declined": "slotDeclined",
  "availability.reminder": "availabilityReminder",
  "team.joinRequest": "joinRequest",
  "team.joinAccepted": "joinAccepted",
} as const;
export type PlayNotifyKind = keyof typeof PLAY_NOTIFY;
export const playNotifyKeys = (kind: PlayNotifyKind) => ({
  titleKey: `play:notify.${PLAY_NOTIFY[kind]}.title`,
  bodyKey: `play:notify.${PLAY_NOTIFY[kind]}.body`,
});
