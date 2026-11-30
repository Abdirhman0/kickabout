import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { err, SESSION_COOKIE, SESSION_TTL_DAYS, type Role } from "@pw/contracts";
import { hashSessionToken, lookupSessionUser, sessions, type SessionUser } from "@pw/db";
import type { Deps } from "./deps.ts";

export type { SessionUser };

declare module "fastify" {
  interface FastifyRequest {
    user: SessionUser | null;
    sessionId: string | null;
  }
}

export function installSession(app: FastifyInstance, deps: Deps): void {
  app.decorateRequest("user", null);
  app.decorateRequest("sessionId", null);
  app.addHook("onRequest", async (req) => {
    const found = await lookupSessionUser(deps.db, req.cookies[SESSION_COOKIE]);
    req.user = found?.user ?? null;
    req.sessionId = found?.sid ?? null;
  });
}

export async function createSession(deps: Deps, reply: FastifyReply, userId: string, userAgent?: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 86400e3);
  await deps.db.insert(sessions).values({ id: hashSessionToken(token), userId, expiresAt, userAgent: userAgent?.slice(0, 300) ?? null });
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: deps.config.secureCookies,
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw err("UNAUTHENTICATED", "Login required");
  return req.user;
}

export function requireRole(req: FastifyRequest, ...roles: Role[]): SessionUser {
  const u = requireUser(req);
  if (u.role !== "admin" && !roles.includes(u.role)) throw err("FORBIDDEN", "Insufficient role"); // admin passes every role gate
  return u;
}
