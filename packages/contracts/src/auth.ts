import { z } from "zod";

export const Locale = z.enum(["en", "tr", "ar"]);
export type Locale = z.infer<typeof Locale>;
/** Account hierarchy: admin (everything) > owner (own pitches) / coach (groups they belong to) > player. */
export const Role = z.enum(["player", "coach", "owner", "admin"]);
export type Role = z.infer<typeof Role>;

export const RegisterBody = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(200),
  displayName: z.string().trim().min(2).max(40),
  locale: Locale.default("en"),
  consent: z.literal(true),
  birthYear: z.number().int().min(1900).max(new Date().getUTCFullYear() - 18).optional(),
});
export type RegisterBody = z.infer<typeof RegisterBody>;

export const LoginBody = z.object({ email: z.string().email(), password: z.string().min(1).max(200) });
export type LoginBody = z.infer<typeof LoginBody>;

export const LatLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export type LatLng = z.infer<typeof LatLng>;

export const Me = z.object({
  id: z.string().uuid(),
  email: z.string(),
  displayName: z.string(),
  locale: Locale,
  role: Role,
  homeLabel: z.string().nullable(),
  home: LatLng.nullable(), // own home area (rounded to 3 decimals) — only ever returned to its owner
  availableAsGuest: z.boolean(),
  guestRadiusKm: z.number().int(),
  prefs: z.object({
    globe: z.boolean(),
    replayNotifications: z.boolean(),
    goals: z.boolean(),
    kickoff: z.boolean(),
    playUpdates: z.boolean(),
    follows: z.boolean(),
    clips: z.boolean(),
    gameSpots: z.boolean(),
    gameStarting: z.boolean(),
    chat: z.boolean(),
    weeklyRsvp: z.boolean(),
  }),
  isDemo: z.boolean(),
});
export type Me = z.infer<typeof Me>;

export const PatchMeBody = z
  .object({
    displayName: z.string().trim().min(2).max(40),
    locale: Locale,
    homeLabel: z.string().trim().max(80).nullable(),
    home: LatLng.nullable(),
    availableAsGuest: z.boolean(),
    guestRadiusKm: z.number().int().min(1).max(50),
    prefs: z
      .object({
        globe: z.boolean(),
        replayNotifications: z.boolean(),
        goals: z.boolean(),
        kickoff: z.boolean(),
        playUpdates: z.boolean(),
        follows: z.boolean(),
        clips: z.boolean(),
        gameSpots: z.boolean(),
        gameStarting: z.boolean(),
        chat: z.boolean(),
        weeklyRsvp: z.boolean(),
      })
      .partial(),
  })
  .partial();
export type PatchMeBody = z.infer<typeof PatchMeBody>;

export const SESSION_COOKIE = "pw_session";
export const SESSION_TTL_DAYS = 30;
