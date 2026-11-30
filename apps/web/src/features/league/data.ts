import { leagueData, type LeagueData, type Match, type Player, type Team } from "@pw/league";
import type { MatchState, MatchTeam } from "@pw/ui";

/** Single source for the league UI (Phase 1: bundled mock data; later: an API query with the same shape). */
export function useLeague(): LeagueData {
  return leagueData;
}

export function leagueName(d: LeagueData, lng: string): string {
  return (lng === "ar" ? d.league.nameAr : lng === "tr" ? d.league.nameTr : undefined) ?? d.league.name;
}

export const teamById = (d: LeagueData, id: string): Team => d.teams.find((t) => t.id === id)!;
export const playerById = (d: LeagueData, id: string): Player | undefined => d.players.find((p) => p.id === id);

export const matchTeam = (t: Team): MatchTeam => ({ name: t.name, shortName: t.shortName, logoUrl: t.logo });
export const matchState = (m: Match): MatchState => (m.status === "finished" ? "finished" : "scheduled");

/** Latin-digit time/date in the user's locale (scores and clocks stay Latin in every language). */
export function kickoffText(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false, numberingSystem: "latn", timeZone: "Asia/Kuwait" }).format(new Date(iso));
}
export function dateText(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", numberingSystem: "latn", timeZone: "Asia/Kuwait" }).format(new Date(iso));
}
