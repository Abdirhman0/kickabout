import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { users } from "@pw/db";
import { createHarness, registerUser, type Harness } from "./harness.ts";

type Detail = {
  id: string;
  version: number;
  cup: { teams: { id: string; name: string }[]; matches: { id: string; stage: string; homeId: string | null; awayId: string | null; homeGoals: number | null; awayGoals: number | null }[] };
  permissions: { canEdit: boolean; canScore: boolean; captainOf: string | null };
  reports: { id: string; matchId: string }[];
};

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 25 });
});
afterAll(() => h?.close());

describe("shared cups with score authority", () => {
  let org: Awaited<ReturnType<typeof registerUser>>;
  let capA: Awaited<ReturnType<typeof registerUser>>;
  let capB: Awaited<ReturnType<typeof registerUser>>;
  let fan: Awaited<ReturnType<typeof registerUser>>;
  let cup: Detail;
  let match: Detail["cup"]["matches"][number];

  it("organizer creates a cup; everyone can view, nobody else can edit", async () => {
    org = await registerUser(h.app);
    capA = await registerUser(h.app);
    capB = await registerUser(h.app);
    fan = await registerUser(h.app);
    const r = await org.c.post("/api/cups", { name: "Salmiya Winter Cup", size: 4, teamNames: ["Lions", "Falcons", "Sharks", "Waves"] });
    expect(r.statusCode).toBe(201);
    cup = r.json() as Detail;
    expect(cup.permissions).toEqual({ canEdit: true, canScore: true, captainOf: null });
    const asFan = (await fan.c.get(`/api/cups/${cup.id}`)).json() as Detail;
    expect(asFan.permissions).toEqual({ canEdit: false, canScore: false, captainOf: null });
    expect((await fan.c.patch(`/api/cups/${cup.id}`, { name: "Hacked" })).statusCode).toBe(403);
    match = cup.cup.matches.find((m) => m.stage === "group" && m.homeId && m.awayId)!;
    expect((await fan.c.put(`/api/cups/${cup.id}/matches/${match.id}/score`, { homeGoals: 9, awayGoals: 0 })).statusCode).toBe(403);
  });

  it("organizer appoints captains; a captain's report stays pending until the other captain confirms", async () => {
    cup = (await org.c.post(`/api/cups/${cup.id}/members`, { userId: capA.me.id, role: "captain", teamId: match.homeId })).json() as Detail;
    cup = (await org.c.post(`/api/cups/${cup.id}/members`, { userId: capB.me.id, role: "captain", teamId: match.awayId })).json() as Detail;
    const rep = (await capA.c.put(`/api/cups/${cup.id}/matches/${match.id}/score`, { homeGoals: 2, awayGoals: 1 })).json() as Detail & { status: string };
    expect(rep.status).toBe("pending");
    expect(rep.cup.matches.find((m) => m.id === match.id)!.homeGoals).toBeNull();
    expect(rep.reports).toHaveLength(1);
    // the reporting captain cannot confirm his own report
    expect((await capA.c.post(`/api/cups/${cup.id}/reports/${rep.reports[0]!.id}`, { action: "confirm" })).statusCode).toBe(403);
    const ok = (await capB.c.post(`/api/cups/${cup.id}/reports/${rep.reports[0]!.id}`, { action: "confirm" })).json() as Detail;
    const m = ok.cup.matches.find((x) => x.id === match.id)!;
    expect([m.homeGoals, m.awayGoals]).toEqual([2, 1]);
    expect(ok.reports).toHaveLength(0);
  });

  it("two captains reporting the same score makes it final automatically", async () => {
    const d = (await org.c.get(`/api/cups/${cup.id}`)).json() as Detail;
    const next = d.cup.matches.find((m) => m.stage === "group" && m.homeGoals === null && m.homeId && m.awayId)!;
    await org.c.post(`/api/cups/${cup.id}/members`, { userId: capA.me.id, role: "captain", teamId: next.homeId });
    await org.c.post(`/api/cups/${cup.id}/members`, { userId: capB.me.id, role: "captain", teamId: next.awayId });
    expect(((await capA.c.put(`/api/cups/${cup.id}/matches/${next.id}/score`, { homeGoals: 0, awayGoals: 0 })).json() as { status: string }).status).toBe("pending");
    expect(((await capB.c.put(`/api/cups/${cup.id}/matches/${next.id}/score`, { homeGoals: 0, awayGoals: 0 })).json() as { status: string }).status).toBe("final");
  });

  it("captains can't score other teams' matches; stale versions are rejected; admin can do anything", async () => {
    const d = (await org.c.get(`/api/cups/${cup.id}`)).json() as Detail;
    const capAteam = d.permissions.captainOf; // org view: null; check via capA
    const asA = (await capA.c.get(`/api/cups/${cup.id}`)).json() as Detail;
    const foreign = asA.cup.matches.find((m) => m.stage === "group" && m.homeId && m.awayId && m.homeId !== asA.permissions.captainOf && m.awayId !== asA.permissions.captainOf)!;
    expect(capAteam).toBeNull();
    expect((await capA.c.put(`/api/cups/${cup.id}/matches/${foreign.id}/score`, { homeGoals: 1, awayGoals: 0 })).statusCode).toBe(403);
    expect((await org.c.put(`/api/cups/${cup.id}/matches/${foreign.id}/score`, { homeGoals: 1, awayGoals: 0, version: d.version - 1 })).statusCode).toBe(409);
    const admin = await registerUser(h.app);
    await h.db.update(users).set({ role: "admin" }).where(eq(users.id, admin.me.id));
    expect((await admin.c.put(`/api/cups/${cup.id}/matches/${foreign.id}/score`, { homeGoals: 3, awayGoals: 3 })).statusCode).toBe(200);
    expect((await admin.c.patch(`/api/cups/${cup.id}`, { name: "Renamed by admin" })).statusCode).toBe(200);
  });

  it("imports a cup saved by the old browser-only version", async () => {
    const { createCup } = await import("@pw/league/cup");
    const local = createCup("Old local cup", ["A1", "B1", "C1", "D1"], 4);
    const r = await fan.c.post("/api/cups/import", { cup: local });
    expect(r.statusCode).toBe(201);
    expect((r.json() as Detail).permissions.canEdit).toBe(true);
    expect((await fan.c.post("/api/cups/import", { cup: { nope: 1 } })).statusCode).toBe(400);
  });
});
