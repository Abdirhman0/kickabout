import { createHash } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { sessions, users } from "./schema/index.ts";
import type { Db } from "./client.ts";

export type SessionUser = {
  id: string;
  email: string;
  role: "player" | "coach" | "owner" | "admin";
  locale: "en" | "tr" | "ar";
  displayName: string;
  isDemo: boolean;
};

/** Session ids are stored hashed; the cookie carries the raw token. */
export const hashSessionToken = (token: string): string => createHash("sha256").update(token).digest("base64url");

/** Resolves the raw `pw_session` cookie value to a user (or null if missing/expired). Shared by api + realtime. */
export async function lookupSessionUser(db: Db, token: string | undefined | null): Promise<{ user: SessionUser; sid: string } | null> {
  if (!token) return null;
  const sid = hashSessionToken(token);
  const rows = await db
    .select({ id: users.id, email: users.email, role: users.role, locale: users.locale, displayName: users.displayName, isDemo: users.isDemo })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sid), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const u = rows[0];
  return u ? { user: u, sid } : null;
}

/** Parses a Cookie header and returns one cookie's value. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}
