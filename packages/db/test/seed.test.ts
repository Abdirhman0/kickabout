import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verify } from "@node-rs/argon2";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../src/testing.ts";
import {
  amMatches, amTeams, gamePlayers, games, groupJoinRequests, groupMembers, groups, pitchReservations, pitches, searchDemandLog, users,
} from "../src/schema/index.ts";
import { demoInviteCode, seedDemo } from "../src/seed/seed.ts";

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb("pwseed");
});
afterAll(() => t?.drop());

describe("demo seed (§14)", () => {
  it("creates the demo world and is idempotent, keeping non-demo rows", async () => {
    await t.db.insert(users).values({ email: "real@test.local", passwordHash: "x", displayName: "Real User" });
    const s1 = await seedDemo(t.db, { password: "demo-pass-test" });
    expect(s1).toMatchObject({ users: 44, pitches: 9, teams: 12, matches: 6, reservations: 20, searchDemand: 200 });
    const s2 = await seedDemo(t.db, { password: "demo-pass-test" });
    expect(s2).toEqual(s1);
    const count = async (q: Promise<{ n: number }[]>) => (await q)[0]!.n;
    expect(await count(t.db.select({ n: sql<number>`count(*)::int` }).from(users))).toBe(45);
    expect(await count(t.db.select({ n: sql<number>`count(*)::int` }).from(pitches))).toBe(9);
    expect(await count(t.db.select({ n: sql<number>`count(*)::int` }).from(amTeams))).toBe(12);
    expect(await count(t.db.select({ n: sql<number>`count(*)::int` }).from(pitchReservations))).toBe(20);
    expect(await count(t.db.select({ n: sql<number>`count(*)::int` }).from(searchDemandLog))).toBe(200);
    const states = await t.db.select({ s: amMatches.status, n: sql<number>`count(*)::int` }).from(amMatches).groupBy(amMatches.status);
    expect(Object.fromEntries(states.map((r) => [r.s, r.n]))).toEqual({ confirmed: 4, awaiting_pitch: 2 });
    const resStates = new Set((await t.db.select({ s: pitchReservations.status }).from(pitchReservations)).map((r) => r.s));
    expect([...resStates].sort()).toEqual(["cancelled", "completed", "confirmed", "declined", "expired", "no_show", "requested"]);
    // every upcoming match is in the future
    const up = await t.db.select().from(amMatches);
    expect(up.every((m) => m.slotStart.getTime() > Date.now())).toBe(true);
  });

  it("uses DEMO_PASSWORD (argon2id), roles and stable invite codes", async () => {
    const [admin] = await t.db.select().from(users).where(eq(users.email, "admin@demo.local"));
    expect(admin!.role).toBe("admin");
    expect(admin!.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verify(admin!.passwordHash, "demo-pass-test")).toBe(true);
    const owners = await t.db.select().from(users).where(eq(users.role, "owner"));
    expect(owners).toHaveLength(3);
    const [slf] = await t.db.select().from(amTeams).where(eq(amTeams.shortCode, "SLF"));
    expect(slf!.inviteCode).toBe(demoInviteCode("SLF"));
    const locales = new Set((await t.db.select({ l: users.locale }).from(users).where(eq(users.isDemo, true))).map((r) => r.l));
    expect([...locales].sort()).toEqual(["ar", "en", "tr"]);
  });

  it("seeds v2 casual groups and pickup games (future, waitlists, requests, custom pins)", async () => {
    const s = await seedDemo(t.db, { password: "demo-pass-test" });
    expect(s).toMatchObject({ groups: 8, games: 13 });
    const all = await t.db.select().from(games);
    expect(all).toHaveLength(13);
    expect(all.every((g) => g.isDemo && g.startsAt.getTime() > Date.now())).toBe(true);
    expect(new Set(all.map((g) => g.type))).toEqual(new Set(["internal", "open", "vs_group"]));
    expect(all.filter((g) => g.status === "full")).toHaveLength(2);
    expect(all.filter((g) => g.pitchFieldId === null).map((g) => g.placeName)).toContain("Salmiya Beach by the flag");
    const ps = await t.db.select().from(gamePlayers);
    expect(ps.filter((p) => p.status === "waitlist")).toHaveLength(4);
    expect(ps.filter((p) => p.status === "requested").length).toBeGreaterThanOrEqual(4);
    const [sbk] = await t.db.select().from(groups).where(eq(groups.shortCode, "SBK"));
    expect(sbk!.inviteCode).toBe(demoInviteCode("group:SBK"));
    const reqs = await t.db.select().from(groupJoinRequests).where(eq(groupJoinRequests.status, "pending"));
    expect(reqs.length).toBe(6);
    expect((await t.db.select().from(groupMembers).where(eq(groupMembers.groupId, sbk!.id))).length).toBe(5);
  });
});
