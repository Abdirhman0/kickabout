// Admin console (/you/admin) + user-added places.
import { z } from "zod";
import { LatLng, Role } from "./auth.ts";
import type { GroupRole, UserRef } from "./groups.ts";

const uuid = z.string().uuid();

// ── places ──────────────────────────────────────────────────────────────────
export const PlaceKind = z.enum(["beach", "park", "pitch", "court", "other"]);
export type PlaceKind = z.infer<typeof PlaceKind>;
export const PLACE_KINDS = PlaceKind.options;

export const CreatePlaceBody = z.object({
  kind: PlaceKind.default("other"),
  name: z.string().trim().min(2).max(80),
  location: LatLng,
  address: z.string().trim().max(200).nullable().optional(),
});
export type CreatePlaceBody = z.input<typeof CreatePlaceBody>;
export const PatchPlaceBody = z
  .object({ kind: PlaceKind, name: z.string().trim().min(2).max(80), location: LatLng, address: z.string().trim().max(200).nullable() })
  .partial();
export const PlacesQuery = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().min(0.5).max(200).default(25),
  q: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type PlaceDTO = {
  id: string;
  kind: PlaceKind;
  name: string;
  location: { lat: number; lng: number };
  address: string | null;
  createdBy: UserRef | null;
  createdAt: string;
  distanceKm: number | null;
  /** the viewer created it or is an admin */
  canEdit: boolean;
  hidden: boolean;
};

// ── people & roles ──────────────────────────────────────────────────────────
export const AdminUsersQuery = z.object({
  q: z.string().trim().max(80).optional(),
  role: Role.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type AdminUserDTO = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isDemo: boolean;
  createdAt: string;
  groupCount: number;
};
export type AdminUsersPage = { items: AdminUserDTO[]; total: number; page: number; pageSize: number };
export const SetUserRoleBody = z.object({ role: Role });
export const CoachGroupBody = z.object({ groupId: uuid });
export const CoachUserBody = z.object({ userId: uuid });
export const AdminGroupsQuery = z.object({ q: z.string().trim().min(1).max(60), limit: z.coerce.number().int().min(1).max(20).default(10) });
export type AdminGroupRef = { id: string; name: string; shortCode: string; crestSeed: number; homeLabel: string; hidden: boolean; isDemo: boolean };
export type AdminUserGroupDTO = AdminGroupRef & { role: GroupRole };

// ── content ─────────────────────────────────────────────────────────────────
export const ContentType = z.enum(["game", "group", "place", "clip", "message"]);
export type ContentType = z.infer<typeof ContentType>;
export const ContentParams = z.object({ type: ContentType, id: uuid });
export const HideContentBody = z.object({ hidden: z.boolean() });
export const AdminReportsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });
export type AdminReportDTO = {
  id: string;
  reporter: UserRef | null;
  targetType: string;
  targetId: string;
  reason: string;
  createdAt: string;
  target: {
    /** game | group | place are moderatable here; other types are shown as-is */
    contentType: ContentType | null;
    label: string | null;
    exists: boolean;
    hidden: boolean | null;
    /** in-app path when there is a page for it */
    path: string | null;
  };
};

// ── demo content & settings ─────────────────────────────────────────────────
export type AppSettingsDTO = { hideDemo: boolean };
export const PatchAppSettingsBody = z.object({ hideDemo: z.boolean() });
export type DemoCountsDTO = { users: number; groups: number; games: number; pitches: number; teams: number; places: number; total: number };
export const DeleteDemoBody = z.object({ confirm: z.literal("DELETE") });
