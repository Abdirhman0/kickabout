// Invite links: short codes (/i/:code) for games and groups, with link previews (Open Graph) for chat apps.
import { z } from "zod";

export const ShareKind = z.enum(["game", "group"]);
export type ShareKind = z.infer<typeof ShareKind>;
export const ShareParams = z.object({ kind: ShareKind, id: z.string().uuid() });
/** 8 characters from an unambiguous alphabet (no 0/O/1/l/I). */
export const SHARE_CODE_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
export const ShareCodeParam = z.object({ code: z.string().regex(/^[23456789a-km-zA-HJ-NP-Z]{8}$/) });

export type ShareLinkDTO = { code: string; url: string; kind: ShareKind; id: string; grantsJoin: boolean };
export type InviteDTO = {
  kind: ShareKind;
  id: string;
  /** where the SPA should go (game page, group page, or the group join flow) */
  path: string;
  title: string;
  description: string;
};
