// Group → league: teams from members, round-robin fixtures, results with scorers, auto table and top scorers.
import { z } from "zod";
import type { UserRef } from "./groups.ts";

const uuid = z.string().uuid();
const name = z.string().trim().min(2).max(40);

export const GroupLeagueStatus = z.enum(["setup", "active", "finished"]);
export type GroupLeagueStatus = z.infer<typeof GroupLeagueStatus>;

export const CreateGroupLeagueBody = z.object({ name, doubleRound: z.boolean().default(false) });
export const PatchGroupLeagueBody = z.object({ name, doubleRound: z.boolean(), status: z.literal("finished") }).partial();
export const LeagueTeamBody = z.object({ name });
export const LeagueTeamMembersBody = z.object({ userIds: z.array(uuid).max(40) });
export const AutoTeamsBody = z.object({ teams: z.number().int().min(2).max(8) });
export const LeagueResultBody = z.object({
  homeGoals: z.number().int().min(0).max(99),
  awayGoals: z.number().int().min(0).max(99),
  scorers: z.array(z.object({ userId: uuid, goals: z.number().int().min(1).max(99) })).max(60).default([]),
});
export type LeagueResultBody = z.infer<typeof LeagueResultBody>;
export const LeagueTeamParams = z.object({ id: uuid, teamId: uuid });
export const LeagueFixtureParams = z.object({ id: uuid, fixtureId: uuid });

export type LeagueTeamDTO = { id: string; name: string; shortName: string; seed: number; members: UserRef[] };
export type LeagueFixtureDTO = {
  id: string;
  round: number;
  homeTeamId: string;
  awayTeamId: string;
  homeGoals: number | null;
  awayGoals: number | null;
  playedAt: string | null;
  scorers: { userId: string; displayName: string; teamId: string; goals: number }[];
};
export type LeagueTableRowDTO = {
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  form: ("W" | "D" | "L")[];
};
export type LeagueScorerDTO = UserRef & { teamId: string; goals: number };
export type GroupLeagueDTO = {
  groupId: string;
  canManage: boolean;
  league: { id: string; name: string; status: GroupLeagueStatus; doubleRound: boolean } | null;
  teams: LeagueTeamDTO[];
  /** group members not on a team yet */
  unassigned: UserRef[];
  fixtures: LeagueFixtureDTO[];
  table: LeagueTableRowDTO[];
  topScorers: LeagueScorerDTO[];
};

/** "Night Owls" → "NO", "Sharks" → "SHA". */
export function teamShortName(n: string): string {
  const words = n.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return words.slice(0, 3).map((w) => [...w][0]!.toUpperCase()).join("");
  return [...(words[0] ?? "?")].slice(0, 3).join("").toUpperCase();
}
