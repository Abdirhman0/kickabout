import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  EVENT_TYPES, formatMoney, localDateOf, localTimeOf, type AmTeamDetail, type AmTeamSummary, type ChallengeDTO, type MatchDTO, type MyPlayDTO,
  type OpenSlotsNearbyResponse, type PitchAvailabilityDTO, type PitchDetailDTO, type PitchSummaryDTO, type ReservationDTO,
} from "@pw/contracts";
import { ApiError, del, get, patch, post, put, qs } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";
import { intlLocale } from "../../lib/i18n.ts";
import { useToasts } from "../../lib/stores.ts";
import { realtime } from "../../lib/ws.ts";

/**
 * Live sync: every Play/Owner query lives under ["play", …] or ["owner", …]. A `play.changed` event on the user room
 * invalidates them; queries also refetch on focus and every 20 s so screens stay current without the WS gateway.
 */
export const LIVE = { refetchInterval: 20_000, refetchOnWindowFocus: true, staleTime: 5_000 } as const;

export function usePlaySync(): void {
  const qc = useQueryClient();
  const { data: me } = useMe();
  useEffect(() => {
    if (!me) return;
    return realtime.subscribe("user", (m) => {
      if (m.kind !== "event" || m.envelope.type !== EVENT_TYPES.playChanged) return;
      void qc.invalidateQueries({ queryKey: ["play"] });
      void qc.invalidateQueries({ queryKey: ["owner"] });
    });
  }, [me, qc]);
}

export const keys = {
  me: ["play", "me"] as const,
  team: (id: string) => ["play", "team", id] as const,
  nearby: (lat: number, lng: number, r: number, f?: string) => ["play", "nearby", lat, lng, r, f ?? ""] as const,
  match: (id: string) => ["play", "match", id] as const,
  openSlots: ["play", "open-slots"] as const,
  pitches: (lat: number, lng: number, r: number, date?: string, f?: string) => ["play", "pitches", lat, lng, r, date ?? "", f ?? ""] as const,
  pitch: (id: string) => ["play", "pitch", id] as const,
  availability: (id: string, from?: string) => ["play", "availability", id, from ?? ""] as const,
  reservations: ["play", "reservations"] as const,
};

export const useMyPlay = (enabled = true) => useQuery({ queryKey: keys.me, queryFn: () => get<MyPlayDTO>("/am/me"), enabled, ...LIVE });
export const useTeam = (id: string) => useQuery({ queryKey: keys.team(id), queryFn: () => get<AmTeamDetail>(`/am/teams/${id}`), ...LIVE });
export const useNearbyTeams = (p: { lat: number; lng: number } | null, radiusKm = 15, format?: string) =>
  useQuery({
    queryKey: keys.nearby(p?.lat ?? 0, p?.lng ?? 0, radiusKm, format),
    queryFn: () => get<AmTeamSummary[]>(`/am/teams/nearby${qs({ lat: p!.lat, lng: p!.lng, radiusKm, format })}`),
    enabled: !!p,
    ...LIVE,
  });
export const useMatch = (id: string) => useQuery({ queryKey: keys.match(id), queryFn: () => get<MatchDTO>(`/am/matches/${id}`), ...LIVE });
export const useOpenSlots = () => useQuery({ queryKey: keys.openSlots, queryFn: () => get<OpenSlotsNearbyResponse>("/am/open-slots/nearby"), ...LIVE });
export const usePitches = (p: { lat: number; lng: number } | null, radiusKm = 10, date?: string, format?: string) =>
  useQuery({
    queryKey: keys.pitches(p?.lat ?? 0, p?.lng ?? 0, radiusKm, date, format),
    queryFn: () => get<PitchSummaryDTO[]>(`/pitches${qs({ lat: p!.lat, lng: p!.lng, radiusKm, date, format })}`),
    enabled: !!p,
    ...LIVE,
  });
export const usePitch = (id: string) => useQuery({ queryKey: keys.pitch(id), queryFn: () => get<PitchDetailDTO>(`/pitches/${id}`), ...LIVE });
export const useAvailability = (id: string | null, from?: string) =>
  useQuery({
    queryKey: keys.availability(id ?? "", from),
    queryFn: () => get<PitchAvailabilityDTO>(`/pitches/${id}/availability${qs({ from, days: 7 })}`),
    enabled: !!id,
    ...LIVE,
  });
export const useMyReservations = () => useQuery({ queryKey: keys.reservations, queryFn: () => get<ReservationDTO[]>("/reservations/mine"), ...LIVE });

/** Mutation that refreshes every Play/Owner query on success and toasts translated API errors. */
export function usePlayMutation<TVars, TRes = unknown>(fn: (v: TVars) => Promise<TRes>, opts: { onSuccess?: (r: TRes, v: TVars) => void; invalidate?: QueryKey[] } = {}) {
  const qc = useQueryClient();
  const push = useToasts((s) => s.push);
  const { t } = useTranslation("play");
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      void qc.invalidateQueries({ queryKey: ["play"] });
      void qc.invalidateQueries({ queryKey: ["owner"] });
      opts.onSuccess?.(r, v);
    },
    onError: (e) => push({ tone: "warn", title: errorText(t, e) }),
  });
}

export function errorText(t: (k: string, o?: Record<string, unknown>) => string, e: unknown): string {
  const code = e instanceof ApiError ? e.code : "INTERNAL";
  return t(`errors.${code}`, { defaultValue: t("errors.generic") });
}

export const api = { get, post, patch, put, del };

// ── formatting ──────────────────────────────────────────────────────────────
export const money = (minor: number, currency: string) => formatMoney(minor, currency, intlLocale());

/** Clock in the pitch timezone, Latin digits (sports convention). */
export const clock = (iso: string, tz: string) => localTimeOf(Date.parse(iso), tz);

/** "Sat 5 Dec" style date in the UI locale for a business day (YYYY-MM-DD). */
export function dayLabel(date: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }): string {
  return new Intl.DateTimeFormat(intlLocale(), { ...opts, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

/** Date + clock of an instant in the pitch timezone. */
export function whenText(iso: string, tz: string): string {
  return `${dayLabel(localDateOf(Date.parse(iso), tz))} · ${clock(iso, tz)}`;
}

export function weekdayName(weekday: number, style: "short" | "long" = "short"): string {
  // 2026-11-29 is a Sunday
  return new Intl.DateTimeFormat(intlLocale(), { weekday: style, timeZone: "UTC" }).format(new Date(Date.UTC(2026, 10, 29 + weekday, 12)));
}

export const km = (n: number) => new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1, minimumFractionDigits: n % 1 ? 1 : 0 }).format(n);

/** Relative "in 1 h 20 min" for expiries (Latin-digit clocks are not needed here; uses Intl). */
export function untilText(iso: string, now = Date.now()): string {
  const mins = Math.max(0, Math.round((Date.parse(iso) - now) / 60000));
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "always", style: "short" });
  return mins >= 120 ? rtf.format(Math.round(mins / 60), "hour") : rtf.format(mins, "minute");
}

export type { ChallengeDTO, MatchDTO };
