import type { FastifyInstance } from "fastify";
import { hash, verify } from "@node-rs/argon2";
import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import { err, LoginBody, PatchMeBody, RegisterBody, type Me } from "@pw/contracts";
import {
  amAvailability, amTeamMembers, amTeams, follows, notificationPrefs, notifications, pitchReservations, pushSubscriptions,
  sessions, users, amSlotApplications, groupMembers, groups,
} from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { authLimit, loginLimit, body, writeLimit } from "../../lib/http.ts";
import { clearSessionCookie, createSession, requireUser } from "../../lib/session.ts";

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const; // OWASP argon2id baseline
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export async function hashPassword(pw: string): Promise<string> {
  return hash(pw, ARGON);
}

export async function loadMe(deps: Deps, userId: string): Promise<Me> {
  const [u] = await deps.db.select().from(users).where(eq(users.id, userId));
  if (!u) throw err("UNAUTHENTICATED", "User no longer exists");
  const [p] = await deps.db.select().from(notificationPrefs).where(eq(notificationPrefs.userId, userId));
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    locale: u.locale,
    role: u.role,
    homeLabel: u.homeLabel,
    home: u.homeGeom ? { lat: round3(u.homeGeom.lat), lng: round3(u.homeGeom.lng) } : null,
    availableAsGuest: u.availableAsGuest,
    guestRadiusKm: u.guestRadiusKm,
    prefs: {
      globe: u.prefGlobe,
      replayNotifications: p?.replayNotifications ?? u.isDemo,
      goals: p?.goals ?? true,
      kickoff: p?.kickoff ?? false,
      playUpdates: p?.playUpdates ?? true,
      follows: p?.follows ?? true,
      clips: p?.clips ?? true,
      gameSpots: p?.gameSpots ?? true,
      gameStarting: p?.gameStarting ?? true,
      chat: p?.chat ?? true,
      weeklyRsvp: p?.weeklyRsvp ?? true,
    },
    isDemo: u.isDemo,
  };
}

export default async function authRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  app.post("/auth/register", { config: authLimit }, async (req, reply) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    if (raw.consent !== true) throw err("CONSENT_REQUIRED", "Privacy notice must be accepted");
    const b = body(req, RegisterBody);
    const existing = await deps.db.select({ id: users.id }).from(users).where(eq(users.email, b.email)).limit(1);
    if (existing.length) throw err("EMAIL_TAKEN", "Email already registered");
    const [u] = await deps.db
      .insert(users)
      .values({ email: b.email, passwordHash: await hashPassword(b.password), displayName: b.displayName, locale: b.locale, birthYear: b.birthYear ?? null })
      .returning({ id: users.id });
    await deps.db.insert(notificationPrefs).values({ userId: u!.id });
    await createSession(deps, reply, u!.id, req.headers["user-agent"]);
    return reply.code(201).send(await loadMe(deps, u!.id));
  });

  app.post("/auth/login", { config: loginLimit }, async (req, reply) => {
    const b = body(req, LoginBody);
    const [u] = await deps.db.select({ id: users.id, passwordHash: users.passwordHash }).from(users).where(eq(users.email, b.email)).limit(1);
    // constant-ish time: always run a verify
    const ok = u ? await verify(u.passwordHash, b.password).catch(() => false) : await verify(await dummyHash(), b.password).catch(() => false);
    if (!u || !ok) throw err("INVALID_CREDENTIALS", "Email or password is incorrect");
    await createSession(deps, reply, u.id, req.headers["user-agent"]);
    return loadMe(deps, u.id);
  });

  app.post("/auth/logout", async (req, reply) => {
    if (req.sessionId) await deps.db.delete(sessions).where(eq(sessions.id, req.sessionId));
    clearSessionCookie(reply);
    return reply.code(204).send();
  });

  app.get("/me", async (req) => loadMe(deps, requireUser(req).id));

  app.patch("/me", { config: writeLimit }, async (req) => {
    const me = requireUser(req);
    const b = body(req, PatchMeBody);
    const patch: Partial<typeof users.$inferInsert> = {};
    if (b.displayName !== undefined) patch.displayName = b.displayName;
    if (b.locale !== undefined) patch.locale = b.locale;
    if (b.homeLabel !== undefined) patch.homeLabel = b.homeLabel;
    if (b.home !== undefined) patch.homeGeom = b.home ? { lat: round3(b.home.lat), lng: round3(b.home.lng) } : null;
    if (b.availableAsGuest !== undefined) patch.availableAsGuest = b.availableAsGuest;
    if (b.guestRadiusKm !== undefined) patch.guestRadiusKm = b.guestRadiusKm;
    if (b.prefs?.globe !== undefined) patch.prefGlobe = b.prefs.globe;
    if (Object.keys(patch).length) await deps.db.update(users).set(patch).where(eq(users.id, me.id));
    if (b.prefs) {
      const { globe: _g, ...np } = b.prefs;
      if (Object.keys(np).length) {
        await deps.db.insert(notificationPrefs).values({ userId: me.id, ...np }).onConflictDoUpdate({ target: notificationPrefs.userId, set: np });
      }
    }
    return loadMe(deps, me.id);
  });

  /** GDPR/KVKK export: everything we hold about the user. */
  app.get("/me/export", async (req, reply) => {
    const me = requireUser(req);
    const [profile] = await deps.db.select().from(users).where(eq(users.id, me.id));
    const { passwordHash: _ph, ...safeProfile } = profile!;
    const data = {
      exportedAt: new Date().toISOString(),
      profile: safeProfile,
      notificationPrefs: await deps.db.select().from(notificationPrefs).where(eq(notificationPrefs.userId, me.id)),
      follows: await deps.db.select().from(follows).where(eq(follows.userId, me.id)),
      teamMembership: await deps.db.select().from(amTeamMembers).where(eq(amTeamMembers.userId, me.id)),
      availability: await deps.db.select().from(amAvailability).where(eq(amAvailability.userId, me.id)),
      slotApplications: await deps.db.select().from(amSlotApplications).where(eq(amSlotApplications.userId, me.id)),
      reservations: await deps.db.select().from(pitchReservations).where(eq(pitchReservations.requesterUserId, me.id)),
      notifications: await deps.db.select().from(notifications).where(eq(notifications.userId, me.id)),
      pushSubscriptions: (await deps.db.select({ id: pushSubscriptions.id, createdAt: pushSubscriptions.createdAt }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, me.id))),
    };
    return reply.header("content-disposition", 'attachment; filename="pitchworld-export.json"').send(data);
  });

  /** Hard-deletes personal data; reservations are kept anonymized for the pitch owner's books. */
  app.delete("/me", { config: writeLimit }, async (req, reply) => {
    const me = requireUser(req);
    await deps.db.transaction(async (tx) => {
      await tx
        .update(pitchReservations)
        .set({ contactNote: "", requesterUserId: null })
        .where(eq(pitchReservations.requesterUserId, me.id));
      // teams led by the user: promote the longest-standing member, or soft-delete if alone
      const led = await tx.select({ id: amTeams.id }).from(amTeams).where(eq(amTeams.leaderUserId, me.id));
      for (const t of led) {
        const [next] = await tx
          .select({ userId: amTeamMembers.userId })
          .from(amTeamMembers)
          .where(and(eq(amTeamMembers.teamId, t.id), ne(amTeamMembers.userId, me.id)))
          .orderBy(asc(amTeamMembers.joinedAt))
          .limit(1);
        if (next) {
          await tx.update(amTeams).set({ leaderUserId: next.userId }).where(eq(amTeams.id, t.id));
          await tx.update(amTeamMembers).set({ role: "leader" }).where(and(eq(amTeamMembers.teamId, t.id), eq(amTeamMembers.userId, next.userId)));
        } else {
          await tx.update(amTeams).set({ deletedAt: new Date(), leaderUserId: null }).where(eq(amTeams.id, t.id));
        }
      }
      // the last admin can't delete themselves (nobody could manage the app afterwards)
      const [self] = await tx.select({ role: users.role }).from(users).where(eq(users.id, me.id));
      if (self?.role === "admin") {
        const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(users).where(eq(users.role, "admin"));
        if (Number(n) <= 1) throw err("LAST_ADMIN", "Make someone else an admin before deleting your account");
      }
      // groups they organize: hand over to the longest-serving co-organizer, else the longest-serving member;
      // a group with nobody left is closed (same as leaving it)
      const organized = await tx
        .select({ groupId: groupMembers.groupId })
        .from(groupMembers)
        .where(and(eq(groupMembers.userId, me.id), eq(groupMembers.role, "organizer")));
      for (const { groupId } of organized) {
        const [next] = await tx
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(and(eq(groupMembers.groupId, groupId), ne(groupMembers.userId, me.id)))
          .orderBy(sql`case ${groupMembers.role} when 'co_organizer' then 0 else 1 end`, asc(groupMembers.joinedAt))
          .limit(1);
        if (next) await tx.update(groupMembers).set({ role: "organizer" }).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, next.userId)));
        else await tx.update(groups).set({ deletedAt: new Date() }).where(eq(groups.id, groupId));
      }
      await tx.delete(users).where(eq(users.id, me.id)); // cascades sessions, follows, push, prefs, notifications, memberships
    });
    clearSessionCookie(reply);
    return reply.code(204).send();
  });
}

let dummy: Promise<string> | null = null;
/** A real argon2 hash so unknown-email logins cost the same as wrong-password logins. */
const dummyHash = () => (dummy ??= hashPassword("not-a-real-password"));
