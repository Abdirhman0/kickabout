import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { users } from "@pw/db";
import { createHarness, registerUser, type Harness } from "./harness.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 26 });
});
afterAll(() => h?.close());

const setRole = (id: string, role: "player" | "coach" | "owner" | "admin") => h.db.update(users).set({ role }).where(eq(users.id, id));

describe("account hierarchy (admin > coach > captain > player)", () => {
  it("admin manages any group, a coach manages groups they belong to, a plain member cannot", async () => {
    const org = await registerUser(h.app);
    await org.c.patch("/api/me", { home: { lat: 29.339, lng: 48.077 }, homeLabel: "Salmiya" });
    const g = (await org.c.post("/api/groups", { name: "Hierarchy FC" })).json() as { id: string; inviteCode: string };

    const coach = await registerUser(h.app);
    const player = await registerUser(h.app);
    const admin = await registerUser(h.app);
    await setRole(coach.me.id, "coach");
    await setRole(admin.me.id, "admin");
    for (const u of [coach, player]) expect((await u.c.post("/api/groups/join", { inviteCode: g.inviteCode })).statusCode).toBeLessThan(300);

    expect((await player.c.patch(`/api/groups/${g.id}`, { description: "player edit" })).json().error.code).toBe("NOT_ORGANIZER");
    expect((await coach.c.patch(`/api/groups/${g.id}`, { description: "coach edit" })).statusCode).toBe(200);
    expect((await admin.c.patch(`/api/groups/${g.id}`, { description: "admin edit" })).statusCode).toBe(200); // not even a member
  });

  it("admin passes every role gate (owner console)", async () => {
    const admin = await registerUser(h.app);
    const player = await registerUser(h.app);
    await setRole(admin.me.id, "admin");
    expect((await player.c.get("/api/owner/pitches")).statusCode).toBe(403);
    expect((await admin.c.get("/api/owner/pitches")).statusCode).toBe(200);
  });
});
