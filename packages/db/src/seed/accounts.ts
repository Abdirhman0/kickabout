// Real (non-demo) accounts + demo coaches. Runs after seedDemo; never touched by the demo reset.
import { hash } from "@node-rs/argon2";
import { and, eq, inArray, sql } from "drizzle-orm";
import { groupMembers, groups, notificationPrefs, users } from "../schema/index.ts";
import type { Db } from "../client.ts";

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const; // same as registration

/**
 * The operator's own admin account, from env (never hard-coded, never committed):
 *   ADMIN_EMAIL, ADMIN_PASSWORD (≥ 12 chars), optional ADMIN_NAME.
 * Created once; on later runs the role is kept at admin and the password is reset only if ADMIN_RESET_PASSWORD=true.
 */
export async function ensureOperatorAdmin(db: Db, env = process.env): Promise<string | null> {
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  if (!email) return null;
  // an existing account (any letter case) is promoted with ADMIN_EMAIL alone; a password is only needed to create one
  const [existing] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (existing) {
    const patch: Partial<typeof users.$inferInsert> = { role: "admin", isDemo: false };
    if (password && password.length >= 12 && env.ADMIN_RESET_PASSWORD === "true") patch.passwordHash = await hash(password, ARGON);
    await db.update(users).set(patch).where(eq(users.id, existing.id));
    return existing.id;
  }
  if (!password) return null; // no account yet and no password to create one with
  if (password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters");
  const [u] = await db
    .insert(users)
    .values({ email, passwordHash: await hash(password, ARGON), displayName: env.ADMIN_NAME?.trim() || "Admin", role: "admin", locale: "en", isDemo: false })
    .returning({ id: users.id });
  await db.insert(notificationPrefs).values({ userId: u!.id }).onConflictDoNothing();
  return u!.id;
}

/** Demo coaches (is_demo): each joins the demo groups of its city so it has coach powers there. */
export async function seedDemoCoaches(db: Db, password: string): Promise<number> {
  const coaches = [
    { email: "coach.kuwait@demo.local", displayName: "Coach Yousef", locale: "ar" as const, city: "Kuwait" },
    { email: "coach.ankara@demo.local", displayName: "Coach Emre", locale: "tr" as const, city: "Ankara" },
    { email: "coach.london@demo.local", displayName: "Coach Sam", locale: "en" as const, city: "London" },
  ];
  const pwHash = await hash(password, ARGON);
  let n = 0;
  for (const c of coaches) {
    await db.delete(users).where(and(eq(users.email, c.email), eq(users.isDemo, true)));
    const [u] = await db
      .insert(users)
      .values({ email: c.email, passwordHash: pwHash, displayName: c.displayName, locale: c.locale, role: "coach", isDemo: true })
      .returning({ id: users.id });
    await db.insert(notificationPrefs).values({ userId: u!.id, replayNotifications: true }).onConflictDoNothing();
    const cityGroups = (await db.select({ id: groups.id, label: groups.homeLabel }).from(groups).where(eq(groups.isDemo, true))).filter((g) =>
      cityOf(g.label) === c.city,
    );
    if (cityGroups.length) {
      const already = await db.select({ g: groupMembers.groupId }).from(groupMembers).where(and(eq(groupMembers.userId, u!.id), inArray(groupMembers.groupId, cityGroups.map((g) => g.id))));
      const have = new Set(already.map((a) => a.g));
      const rows = cityGroups.filter((g) => !have.has(g.id)).map((g) => ({ groupId: g.id, userId: u!.id, role: "player" as const }));
      if (rows.length) await db.insert(groupMembers).values(rows);
    }
    n++;
  }
  return n;
}

function cityOf(label: string): "Kuwait" | "Ankara" | "London" | null {
  if (/salmiya|hawalli|jabriya|kuwait|shaab|gulf/i.test(label)) return "Kuwait";
  if (/ankara|sincan|çankaya|cankaya|kızılay|kizilay|gençlik/i.test(label)) return "Ankara";
  if (/london|hackney|brixton|dalston|victoria/i.test(label)) return "London";
  return null;
}
