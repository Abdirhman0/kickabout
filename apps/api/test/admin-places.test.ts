import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { games, groups, pitches, places, reports, users } from "@pw/db";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createHarness, type Harness } from "./harness.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 27 });
});
afterAll(() => h?.close());

// Registration is limited to 10/min per IP: every test user gets its own address.
let n = 0;
async function registerUser(app: FastifyInstance, over: Record<string, unknown> = {}) {
  const ip = `10.77.${Math.floor(n / 250)}.${(n % 250) + 1}`;
  let cookie = "";
  const send = async (method: string, url: string, payload?: unknown): Promise<LightMyRequestResponse> => {
    const res = await app.inject({ method: method as "GET", url, payload: payload as Record<string, unknown> | undefined, headers: cookie ? { cookie } : {}, remoteAddress: ip });
    const set = res.headers["set-cookie"];
    if (set) {
      const first = (Array.isArray(set) ? set : [set])[0]!.split(";")[0]!;
      cookie = first.endsWith("=") ? "" : first;
    }
    return res;
  };
  const c = {
    get: (u: string) => send("GET", u),
    post: (u: string, b?: unknown) => send("POST", u, b ?? {}),
    patch: (u: string, b?: unknown) => send("PATCH", u, b ?? {}),
    put: (u: string, b?: unknown) => send("PUT", u, b ?? {}),
    del: (u: string, b?: unknown) => send("DELETE", u, b),
  };
  const res = await c.post("/api/auth/register", { email: `adm${Date.now()}${n++}@test.local`, password: "password123", displayName: "Tester", locale: "en", consent: true, ...over });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  return { c, me: res.json() as { id: string; email: string } };
}

const setRole = (id: string, role: "player" | "coach" | "owner" | "admin") => h.db.update(users).set({ role }).where(eq(users.id, id));
const KUWAIT = { lat: 29.339, lng: 48.077 };
const tomorrow = () => new Date(Date.now() + 86400e3).toISOString();

async function makeAdmin() {
  const a = await registerUser(h.app, { displayName: "Admin Person" });
  await setRole(a.me.id, "admin");
  return a;
}
async function groupOf(owner: Awaited<ReturnType<typeof registerUser>>, name: string) {
  await owner.c.patch("/api/me", { home: KUWAIT, homeLabel: "Salmiya" });
  return (await owner.c.post("/api/groups", { name })).json() as { id: string; inviteCode: string };
}

describe("places", () => {
  it("anyone signed in adds a place; only the creator or an admin edits/deletes it", async () => {
    const creator = await registerUser(h.app);
    const other = await registerUser(h.app);
    const adm = await makeAdmin();
    expect((await h.app.inject({ method: "POST", url: "/api/places", payload: { name: "X", location: KUWAIT } })).statusCode).toBe(401);
    const res = await creator.c.post("/api/places", { kind: "beach", name: "Copacabana", location: { lat: -22.9711, lng: -43.1822 }, address: "Rio" });
    expect(res.statusCode).toBe(201);
    const p = res.json();
    expect(p).toMatchObject({ kind: "beach", name: "Copacabana", canEdit: true, address: "Rio" });

    const listed = (await other.c.get("/api/places?lat=-22.97&lng=-43.18&radiusKm=5")).json() as { id: string; canEdit: boolean }[];
    expect(listed.find((x) => x.id === p.id)?.canEdit).toBe(false);

    expect((await other.c.patch(`/api/places/${p.id}`, { name: "Mine now" })).statusCode).toBe(403);
    expect((await other.c.del(`/api/places/${p.id}`)).statusCode).toBe(403);
    expect((await creator.c.patch(`/api/places/${p.id}`, { name: "Copa beach" })).json().name).toBe("Copa beach");
    expect((await adm.c.patch(`/api/places/${p.id}`, { kind: "park" })).json().kind).toBe("park");
    expect((await adm.c.del(`/api/places/${p.id}`)).statusCode).toBe(200);
    expect((await creator.c.get(`/api/places/${p.id}`)).statusCode).toBe(404);

    const p2 = (await creator.c.post("/api/places", { name: "Court 2", location: KUWAIT })).json();
    expect((await creator.c.del(`/api/places/${p2.id}`)).statusCode).toBe(200);
  });

  it("a game can meet at a place (geom + name copied, place_id kept)", async () => {
    const u = await registerUser(h.app);
    const pl = (await u.c.post("/api/places", { kind: "park", name: "Green Park", location: { lat: 51.5033, lng: -0.1527 } })).json();
    const g = await u.c.post("/api/games", { startsAt: tomorrow(), timezone: "Europe/London", place: { kind: "place", placeId: pl.id }, format: "F5" });
    expect(g.statusCode).toBe(201);
    expect(g.json().place).toMatchObject({ kind: "custom", placeId: pl.id, name: "Green Park", location: { lat: 51.5033, lng: -0.1527 } });
    await u.c.del(`/api/places/${pl.id}`);
    const after = (await u.c.get(`/api/games/${g.json().id}`)).json();
    expect(after.place).toMatchObject({ placeId: null, name: "Green Park" });
  });
});

describe("admin", () => {
  it("every /admin route is admin-only", async () => {
    const p = await registerUser(h.app);
    await setRole(p.me.id, "owner");
    for (const u of ["/api/admin/users", "/api/admin/reports", "/api/admin/settings", "/api/admin/demo"]) expect((await p.c.get(u)).statusCode).toBe(403);
    expect((await p.c.post("/api/admin/demo/delete", { confirm: "DELETE" })).statusCode).toBe(403);
    expect((await p.c.patch(`/api/admin/users/${p.me.id}`, { role: "admin" })).statusCode).toBe(403);
  });

  it("searches people, changes roles, and never demotes the last admin", async () => {
    const a = await makeAdmin();
    const target = await registerUser(h.app, { displayName: "Zebra Findme" });
    const page = (await a.c.get("/api/admin/users?q=zebra%20find&pageSize=5")).json();
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ id: target.me.id, role: "player" });
    expect((await a.c.patch(`/api/admin/users/${target.me.id}`, { role: "admin" })).json().role).toBe("admin");
    expect((await a.c.patch(`/api/admin/users/${target.me.id}`, { role: "coach" })).json().role).toBe("coach");

    // demote every other admin, then try to demote self
    const admins = (await a.c.get("/api/admin/users?role=admin&pageSize=50")).json().items as { id: string }[];
    for (const x of admins) if (x.id !== a.me.id) await a.c.patch(`/api/admin/users/${x.id}`, { role: "player" });
    const self = await a.c.patch(`/api/admin/users/${a.me.id}`, { role: "player" });
    expect(self.statusCode).toBe(409);
    expect(self.json().error.code).toBe("LAST_ADMIN");
  });

  it("attaches a coach to groups; organizers assign coaches to their own group only", async () => {
    const a = await makeAdmin();
    const org = await registerUser(h.app);
    const g = await groupOf(org, "Coach Test FC");
    const coach = await registerUser(h.app);
    expect((await a.c.post(`/api/admin/users/${coach.me.id}/groups`, { groupId: g.id })).statusCode).toBe(201);
    const mine = (await a.c.get(`/api/admin/users/${coach.me.id}/groups`)).json();
    expect(mine).toMatchObject([{ id: g.id, role: "co_organizer" }]);
    const [row] = await h.db.select({ role: users.role }).from(users).where(eq(users.id, coach.me.id));
    expect(row!.role).toBe("coach");
    expect((await a.c.get("/api/admin/groups?q=coach%20test")).json()[0].id).toBe(g.id);
    expect((await a.c.del(`/api/admin/users/${coach.me.id}/groups/${g.id}`)).statusCode).toBe(200);

    // organizer flow
    const c2 = await registerUser(h.app);
    const res = await org.c.post(`/api/groups/${g.id}/coaches`, { userId: c2.me.id });
    expect(res.statusCode).toBe(201);
    // an organizer makes them a co-organizer of this group only — never a global coach account (admin-only)
    expect(res.json().members.find((m: { userId: string }) => m.userId === c2.me.id)).toMatchObject({ role: "co_organizer" });
    const [c2Row] = await h.db.select({ role: users.role }).from(users).where(eq(users.id, c2.me.id));
    expect(c2Row!.role).toBe("player");
    // and an organizer can't self-promote to a coach account through their own group
    await org.c.post(`/api/groups/${g.id}/coaches`, { userId: org.me.id });
    const [orgRow] = await h.db.select({ role: users.role }).from(users).where(eq(users.id, org.me.id));
    expect(orgRow!.role).not.toBe("coach");
    const stranger = await registerUser(h.app);
    expect((await stranger.c.post(`/api/groups/${g.id}/coaches`, { userId: stranger.me.id })).statusCode).toBe(403);
  });

  it("lists reports with targets and hides/deletes games, groups and places", async () => {
    const a = await makeAdmin();
    const u = await registerUser(h.app);
    const g = await groupOf(u, "Reported FC");
    const game = (await u.c.post("/api/games", { startsAt: tomorrow(), timezone: "Asia/Kuwait", place: { kind: "custom", location: KUWAIT, name: "Beach spot" } })).json();
    const pl = (await u.c.post("/api/places", { name: "Bad place", location: KUWAIT })).json();
    expect((await u.c.post("/api/reports", { targetType: "game", targetId: game.id, reason: "spam game" })).statusCode).toBe(201);
    await u.c.post("/api/reports", { targetType: "place", targetId: pl.id, reason: "not real" });

    const reps = (await a.c.get("/api/admin/reports")).json();
    expect(reps.find((r: { targetId: string }) => r.targetId === game.id).target).toMatchObject({ contentType: "game", exists: true, hidden: false, path: `/play/games/${game.id}` });

    const near = async () => ((await u.c.get(`/api/games/nearby?lat=${KUWAIT.lat}&lng=${KUWAIT.lng}`)).json() as { id: string }[]).map((x) => x.id);
    expect(await near()).toContain(game.id);
    expect((await a.c.post(`/api/admin/content/game/${game.id}/hide`, { hidden: true })).statusCode).toBe(200);
    expect(await near()).not.toContain(game.id);

    await a.c.post(`/api/admin/content/place/${pl.id}/hide`, { hidden: true });
    expect(((await u.c.get(`/api/places?lat=${KUWAIT.lat}&lng=${KUWAIT.lng}`)).json() as { id: string }[]).map((x) => x.id)).not.toContain(pl.id);
    await a.c.post(`/api/admin/content/group/${g.id}/hide`, { hidden: true });
    expect(((await u.c.get(`/api/groups/nearby?lat=${KUWAIT.lat}&lng=${KUWAIT.lng}`)).json() as { id: string }[]).map((x) => x.id)).not.toContain(g.id);

    expect((await a.c.del(`/api/admin/content/game/${game.id}`)).statusCode).toBe(200);
    expect((await a.c.del(`/api/admin/content/place/${pl.id}`)).statusCode).toBe(200);
    expect((await a.c.del(`/api/admin/content/group/${g.id}`)).statusCode).toBe(200);
    expect((await h.db.select().from(games).where(eq(games.id, game.id))).length).toBe(0);
    expect((await h.db.select().from(places).where(eq(places.id, pl.id))).length).toBe(0);
    expect((await h.db.select({ d: groups.deletedAt }).from(groups).where(eq(groups.id, g.id)))[0]!.d).not.toBeNull();
    const after = (await a.c.get("/api/admin/reports")).json();
    expect(after.find((r: { targetId: string }) => r.targetId === game.id).target.exists).toBe(false);
    expect((await h.db.select().from(reports)).length).toBeGreaterThanOrEqual(2);
  });

  it("hide-demo switch filters demo rows; delete-all removes demo rows only and keeps admins", async () => {
    const a = await makeAdmin();
    const real = await registerUser(h.app);
    await real.c.patch("/api/me", { home: KUWAIT, homeLabel: "Salmiya" });
    const realGroup = (await real.c.post("/api/groups", { name: "Real FC" })).json();
    // a demo world: demo user + group + game + pitch + place, and a demo admin (removed too: its password is public)
    const demo = await registerUser(h.app, { displayName: "Demo Dan" });
    await h.db.update(users).set({ isDemo: true }).where(eq(users.id, demo.me.id));
    const demoAdmin = await registerUser(h.app);
    await h.db.update(users).set({ isDemo: true, role: "admin" }).where(eq(users.id, demoAdmin.me.id));
    await demo.c.patch("/api/me", { home: KUWAIT, homeLabel: "Salmiya" });
    const dg = (await demo.c.post("/api/groups", { name: "Demo FC" })).json();
    await h.db.update(groups).set({ isDemo: true }).where(eq(groups.id, dg.id));
    const dgame = (await demo.c.post("/api/games", { startsAt: tomorrow(), timezone: "Asia/Kuwait", place: { kind: "custom", location: KUWAIT, name: "Demo pin" } })).json();
    await h.db.update(games).set({ isDemo: true }).where(eq(games.id, dgame.id));
    const dpl = (await demo.c.post("/api/places", { name: "Demo place", location: KUWAIT })).json();
    await h.db.update(places).set({ isDemo: true }).where(eq(places.id, dpl.id));
    await h.db.insert(pitches).values({ name: "Demo Arena", geom: { lng: KUWAIT.lng, lat: KUWAIT.lat }, timezone: "Asia/Kuwait", currency: "KWD", isDemo: true });
    // the real user joins the demo group → membership must vanish, the real user must stay
    await real.c.post("/api/groups/join", { inviteCode: dg.inviteCode });

    const ids = async (url: string) => ((await real.c.get(url)).json() as { id: string }[]).map((x) => x.id);
    const q = `lat=${KUWAIT.lat}&lng=${KUWAIT.lng}`;
    expect(await ids(`/api/groups/nearby?${q}`)).toContain(dg.id);
    expect((await a.c.put("/api/admin/settings", { hideDemo: true })).json()).toEqual({ hideDemo: true });
    expect(await ids(`/api/groups/nearby?${q}`)).not.toContain(dg.id);
    expect(await ids(`/api/groups/nearby?${q}`)).toContain(realGroup.id);
    expect(await ids(`/api/games/nearby?${q}`)).not.toContain(dgame.id);
    expect(await ids(`/api/places?${q}`)).not.toContain(dpl.id);
    expect(((await real.c.get(`/api/pitches?${q}`)).json() as { name: string }[]).map((p) => p.name)).not.toContain("Demo Arena");
    await a.c.put("/api/admin/settings", { hideDemo: false });
    expect(await ids(`/api/games/nearby?${q}`)).toContain(dgame.id);

    const counts = (await a.c.get("/api/admin/demo")).json();
    expect(counts).toMatchObject({ groups: 1, games: 1, places: 1, pitches: 1 });
    expect(counts.users).toBeGreaterThanOrEqual(1);
    expect((await a.c.post("/api/admin/demo/delete", { confirm: "delete" })).statusCode).toBe(400);
    const res = await a.c.post("/api/admin/demo/delete", { confirm: "DELETE" });
    expect(res.statusCode).toBe(200);
    expect(res.json().remaining.total).toBe(0);
    const alive = async (id: string) => (await h.db.select({ id: users.id }).from(users).where(eq(users.id, id))).length === 1;
    expect(await alive(demo.me.id)).toBe(false);
    expect(await alive(demoAdmin.me.id)).toBe(false);
    expect(await alive(real.me.id)).toBe(true);
    expect(await alive(a.me.id)).toBe(true);
    expect((await h.db.select().from(groups).where(eq(groups.id, realGroup.id))).length).toBe(1);
  });
});
