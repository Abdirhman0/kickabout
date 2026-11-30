import { z } from "zod";

export const CupMemberRole = z.enum(["organizer", "manager", "captain"]);
export type CupMemberRole = z.infer<typeof CupMemberRole>;

export const CreateCupBody = z.object({
  name: z.string().trim().min(2).max(60),
  size: z.union([z.literal(4), z.literal(6), z.literal(8)]),
  teamNames: z.array(z.string().trim().min(1).max(40)).min(4).max(8),
});
export const PatchCupBody = z.object({ name: z.string().trim().min(2).max(60) });

const goals = z.number().int().min(0).max(20);
const pens = z.number().int().min(0).max(30).nullable().optional();
export const CupScoreBody = z.object({ homeGoals: goals, awayGoals: goals, homePens: pens, awayPens: pens, version: z.number().int().optional() });
export const ClearScoreBody = z.object({ version: z.number().int().optional() });
export const CupReportDecisionBody = z.object({ action: z.enum(["confirm", "reject"]) });
export const CupMemberBody = z.object({ userId: z.string().uuid(), role: z.enum(["manager", "captain"]), teamId: z.string().min(1).max(64).optional() });
/** One-time import of a cup created by the old browser-only version. */
export const ImportCupBody = z.object({ cup: z.unknown() });

/** What the current user may do on a cup (computed by the server). */
export type CupPermissions = {
  canEdit: boolean; // rename, delete, members
  canScore: boolean; // final scores (organizer, manager, admin)
  captainOf: string | null; // cup team id the user captains (may report scores for its matches)
};

export type CupReportDTO = {
  id: string;
  matchId: string;
  homeGoals: number;
  awayGoals: number;
  homePens: number | null;
  awayPens: number | null;
  reporterTeamId: string | null;
  reportedBy: { id: string; name: string } | null;
  createdAt: string;
};

export type CupMemberDTO = { userId: string; name: string; role: CupMemberRole; teamId: string | null };

export type CupSummaryDTO = { id: string; name: string; size: number; updatedAt: string; createdBy: { id: string; name: string } | null; mine: boolean };
