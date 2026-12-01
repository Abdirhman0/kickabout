// Social: follow people (+ privacy & blocks), the "following" feed, and video clips (links, embedded when we can).
import { z } from "zod";
import type { UserRef } from "./groups.ts";

const uuid = z.string().uuid();

// ── follow people ───────────────────────────────────────────────────────────
export const FollowPrivacy = z.enum(["everyone", "played_with"]);
export type FollowPrivacy = z.infer<typeof FollowPrivacy>;

/** Follow counts + the relationship between the viewer and a person (on the player card and GET /people/:id/social). */
export type PersonSocialDTO = {
  followers: number;
  following: number;
  /** the viewer follows this person */
  isFollowing: boolean;
  /** this person follows the viewer */
  followsYou: boolean;
  /** the viewer may follow (signed in, not self, not blocked, privacy allows) — false when already following */
  canFollow: boolean;
  /** why the viewer cannot follow: privacy ("played_with") or a block */
  followBlockedReason: "privacy" | "blocked" | null;
  /** the viewer blocked this person */
  blockedByMe: boolean;
};

export const FollowListQuery = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type FollowPersonDTO = UserRef & { areaLabel: string | null; isFollowing: boolean; followsYou: boolean; since: string };
export type FollowPage = { items: FollowPersonDTO[]; total: number; nextOffset: number | null };
export type FollowStateDTO = { userId: string; isFollowing: boolean; followers: number };

export const FollowSettingsBody = z.object({ followPrivacy: FollowPrivacy });
export type FollowSettingsDTO = { followPrivacy: FollowPrivacy; blocked: UserRef[] };

// ── clips ───────────────────────────────────────────────────────────────────
export const ClipStatus = z.enum(["pending", "public", "hidden"]);
export type ClipStatus = z.infer<typeof ClipStatus>;
export const ClipProvider = z.enum(["youtube", "tiktok", "instagram", "other"]);
export type ClipProvider = z.infer<typeof ClipProvider>;
/** A pending player clip goes public after this many likes (from people other than its author). */
export const CLIP_PUBLIC_LIKES = 3;

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const ytId = /^[A-Za-z0-9_-]{6,20}$/;

/**
 * Recognises the provider of a clip link and, for YouTube and TikTok, the iframe embed URL. Returns null when the
 * link is not an absolute http(s) URL.
 */
export function parseClipUrl(raw: string): { provider: ClipProvider; embedUrl: string | null } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!u.hostname.includes(".")) return null;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  if (hostIs(host, "youtube.com") || hostIs(host, "youtube-nocookie.com") || host === "youtu.be") {
    let id: string | null = null;
    if (host === "youtu.be") id = parts[0] ?? null;
    else if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) id = parts[1] ?? null;
    return { provider: "youtube", embedUrl: id && ytId.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null };
  }
  if (hostIs(host, "tiktok.com")) {
    const i = parts.indexOf("video");
    const id = i >= 0 ? parts[i + 1] : undefined;
    return { provider: "tiktok", embedUrl: id && /^\d{5,25}$/.test(id) ? `https://www.tiktok.com/embed/v2/${id}` : null };
  }
  if (hostIs(host, "instagram.com")) return { provider: "instagram", embedUrl: null };
  return { provider: "other", embedUrl: null };
}

export const ClipUrl = z
  .string()
  .trim()
  .min(8)
  .max(500)
  .refine((v) => parseClipUrl(v) !== null, { message: "Enter a link that starts with http:// or https://" });

export const CreateClipBody = z.object({
  url: ClipUrl,
  title: z.string().trim().min(2).max(120),
  /** a finished pickup game the poster played in (or manages) */
  gameId: uuid.optional(),
  /** a league match (mock league data, string ids) — coaches, organizers and admins */
  leagueMatchId: z.string().trim().min(1).max(64).optional(),
  taggedUserIds: z.array(uuid).max(15).default([]),
  /** admin only: a historic moment for Discover */
  classic: z.boolean().optional(),
});
export type CreateClipBody = z.input<typeof CreateClipBody>;

export const PatchClipBody = z
  .object({ status: ClipStatus, classic: z.boolean(), title: z.string().trim().min(2).max(120) })
  .partial();
export type PatchClipBody = z.infer<typeof PatchClipBody>;

export const ClipsQuery = z.object({
  gameId: uuid.optional(),
  leagueMatchId: z.string().trim().min(1).max(64).optional(),
  /** public: Discover highlights · classic: historic moments */
  scope: z.enum(["public", "classic"]).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type ClipDTO = {
  id: string;
  url: string;
  provider: ClipProvider;
  /** iframe src for YouTube / TikTok; null → show a link card */
  embedUrl: string | null;
  title: string;
  createdBy: UserRef | null;
  createdAt: string;
  game: { id: string; title: string } | null;
  groupId: string | null;
  leagueMatchId: string | null;
  status: ClipStatus;
  isClassic: boolean;
  likes: number;
  likedByMe: boolean;
  tagged: UserRef[];
  /** the viewer may approve / hide / delete it */
  canModerate: boolean;
  /** the viewer may delete it (author or moderator) */
  canDelete: boolean;
};
export type ClipsPage = { items: ClipDTO[]; nextOffset: number | null };
export type ClipLikeDTO = { id: string; likes: number; likedByMe: boolean; status: ClipStatus };

/** Whether the viewer may add a clip here (and whether it is published straight away). */
export type ClipPermissionDTO = { canPost: boolean; publishesNow: boolean };
export const ClipPermissionQuery = z.object({ gameId: uuid.optional(), leagueMatchId: z.string().trim().min(1).max(64).optional() });

export const AdminClipsQuery = z.object({ filter: z.enum(["pending", "reported", "hidden", "all"]).default("pending"), limit: z.coerce.number().int().min(1).max(100).default(50) });
export type AdminClipDTO = ClipDTO & { reports: number; lastReportReason: string | null };

// ── feed ────────────────────────────────────────────────────────────────────
export const FeedQuery = z.object({
  before: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type FeedGameRef = { id: string; title: string; placeName: string; startsAt: string };
export type FeedItemDTO =
  | { kind: "game"; id: string; at: string; users: UserRef[]; game: FeedGameRef }
  | { kind: "rating"; id: string; at: string; user: UserRef; game: FeedGameRef; rating: number }
  | { kind: "clip"; id: string; at: string; clip: ClipDTO };
export type FeedPage = { items: FeedItemDTO[]; nextCursor: string | null };
