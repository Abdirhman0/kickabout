// v2 Phase B — casual groups (docs/PLAN_V2.md §2, docs/API_GROUPS_GAMES.md).
import { z } from "zod";
import { LatLng } from "./auth.ts";
import { PositionHint } from "./play.ts";
import type { GameSummary } from "./games.ts";

const uuid = z.string().uuid();

export const PlayVisibility = z.enum(["public", "invite_only"]);
export type PlayVisibility = z.infer<typeof PlayVisibility>;
export const GroupKind = z.enum(["casual", "club"]);
export type GroupKind = z.infer<typeof GroupKind>;
export const GroupRole = z.enum(["organizer", "co_organizer", "player"]);
export type GroupRole = z.infer<typeof GroupRole>;

const shortCode = z.string().trim().regex(/^[A-Za-z0-9]{2,4}$/).transform((s) => s.toUpperCase());

// ── request bodies / queries ────────────────────────────────────────────────
export const CreateGroupBody = z.object({
  name: z.string().trim().min(2).max(40),
  shortCode: shortCode.optional(), // derived from the name when omitted
  visibility: PlayVisibility.default("public"),
  kind: GroupKind.default("casual"),
  description: z.string().trim().max(500).default(""),
  home: LatLng.optional(), // defaults to the creator's home area; stored rounded to 3 decimals
  homeLabel: z.string().trim().min(2).max(80).optional(),
});
export type CreateGroupBody = z.input<typeof CreateGroupBody>;
export const PatchGroupBody = z
  .object({
    name: z.string().trim().min(2).max(40),
    shortCode,
    visibility: PlayVisibility,
    kind: GroupKind,
    description: z.string().trim().max(500),
    home: LatLng,
    homeLabel: z.string().trim().min(2).max(80),
  })
  .partial();
export const NearbyGroupsQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(50).default(15),
  q: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const GroupJoinRequestBody = z.object({ message: z.string().trim().max(280).default("") });
export const RequestActionBody = z.object({ action: z.enum(["accept", "decline"]) });
export const AddGroupMemberBody = z.object({ userId: uuid });
export const JoinGroupByCodeBody = z.object({ inviteCode: z.string().trim().length(8).transform((s) => s.toUpperCase()) });
export const SetGroupRoleBody = z.object({ role: z.enum(["co_organizer", "player"]) });
export const TransferOwnershipBody = z.object({ userId: uuid });
export const GroupMemberParams = z.object({ id: uuid, userId: uuid });
export const GroupRequestParams = z.object({ id: uuid, requestId: uuid });

// ── response DTOs ───────────────────────────────────────────────────────────
export type UserRef = { userId: string; displayName: string; avatarSeed: number };
export type GroupRef = { id: string; name: string; shortCode: string; crestSeed: number };
export type GroupSummary = GroupRef & {
  kind: GroupKind;
  visibility: PlayVisibility;
  homeLabel: string;
  areaPoint: { lat: number; lng: number }; // 0.02° grid cell, never the stored point
  distanceKm: number | null; // rounded to 0.5 km; null when the viewer has no home and no origin was given
  memberCount: number;
  myRole: GroupRole | null;
  nextGameAt: string | null;
};
export type GroupMemberDTO = UserRef & { role: GroupRole; joinedAt: string; positions: PositionHint[]; /** account role is coach */ isCoach: boolean };
export type GroupJoinRequestDTO = UserRef & { id: string; message: string; createdAt: string };
export type GroupDetail = GroupSummary & {
  description: string;
  createdAt: string;
  organizer: UserRef | null;
  /** public groups: everyone; invite-only: members only (others get []). */
  members: GroupMemberDTO[];
  inviteCode: string | null; // members only
  inviteUrl: string | null; // members only
  joinRequests: GroupJoinRequestDTO[]; // organizers only
  myJoinRequest: { id: string; status: string; message: string } | null;
  upcomingGames: GameSummary[];
  pastGameCount: number;
  deleted: boolean;
};
export type GroupInviteDTO = { inviteCode: string; inviteUrl: string };

/** Short code from a name: initials of up to 3 words, else the first 3 letters (A–Z/0–9 only, ≥ 2 chars). */
export function deriveShortCode(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  let code = words.length >= 2 ? words.slice(0, 3).map((w) => w[0]).join("") : (words[0] ?? "").slice(0, 3);
  code = code.toUpperCase();
  return code.length >= 2 ? code : "GRP";
}
