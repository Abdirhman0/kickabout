// Notification centre: list / unread count / mark read, the new kinds (follow, clip public, starting soon, spots) and
// per-kind preferences.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClipDTO, NotificationsPage } from "@pw/contracts";
import { createHarness, type Harness } from "./harness.ts";
import { BEACH, hoursFromNow, quickGame, registerUser, type U } from "./people.ts";
import { sendStartingSoon } from "../src/modules/games/jobs.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 11 });
});
afterAll(async () => {
  await h?.close();
});

const list = async (u: U, q = "") => (await u.c.get(`/api/notifications${q}`)).json() as NotificationsPage;
const kinds = async (u: U) => (await list(u)).items.map((n) => n.kind);

describe("notification centre", () => {
  it("needs a login", async () => {
    expect((await h.app.inject({ method: "GET", url: "/api/notifications" })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "POST", url: "/api/notifications/read-all" })).statusCode).toBe(401);
  });

  it("a new follower is notified once; list, unread count, mark one and all read", async () => {
    const a = await registerUser(h.app, { displayName: "Ali" });
    const b = await registerUser(h.app, { displayName: "Badr" });
    const c = await registerUser(h.app, { displayName: "Cem" });
    await a.c.post(`/api/people/${b.me.id}/follow`);
    // unfollow + follow again within a day does not notify twice
    await a.c.del(`/api/people/${b.me.id}/follow`);
    await a.c.post(`/api/people/${b.me.id}/follow`);
    await c.c.post(`/api/people/${b.me.id}/follow`);

    const page = await list(b);
    expect(page.items.filter((n) => n.kind === "user.followed")).toHaveLength(2);
    expect(page.unread).toBe(2);
    const first = page.items[0]!;
    expect(first).toMatchObject({ titleKey: "notify:follow.title", readAt: null });
    expect(first.vars.name).toBe("Cem");
    expect(first.url).toBe(`/play/players/${c.me.id}`);
    expect((await b.c.get("/api/notifications/unread-count")).json()).toEqual({ unread: 2 });

    // someone else's notification cannot be marked
    expect((await a.c.post(`/api/notifications/${first.id}/read`)).statusCode).toBe(404);
    expect((await b.c.post(`/api/notifications/${first.id}/read`)).json()).toEqual({ id: first.id, unread: 1 });
    const unreadOnly = await list(b, "?unread=1");
    expect(unreadOnly.items.map((n) => n.id)).not.toContain(first.id);
    expect((await b.c.post("/api/notifications/read-all")).json()).toMatchObject({ marked: 1, unread: 0 });
    expect((await list(b)).items.every((n) => n.readAt)).toBe(true);
  });

  it("pages with `before`", async () => {
    const target = await registerUser(h.app);
    const fans: U[] = [];
    for (let i = 0; i < 3; i++) fans.push(await registerUser(h.app));
    for (const f of fans) await f.c.post(`/api/people/${target.me.id}/follow`);
    const p1 = await list(target, "?limit=2");
    expect(p1.items).toHaveLength(2);
    expect(p1.nextBefore).not.toBeNull();
    const p2 = await list(target, `?limit=2&before=${encodeURIComponent(p1.nextBefore!)}`);
    expect(p2.items).toHaveLength(1);
    expect(p2.nextBefore).toBeNull();
  });

  it("switched-off kinds are not delivered", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const me = (await b.c.patch("/api/me", { prefs: { follows: false } })).json() as { prefs: Record<string, boolean> };
    expect(me.prefs).toMatchObject({ follows: false, clips: true, gameSpots: true, gameStarting: true, chat: true });
    await a.c.post(`/api/people/${b.me.id}/follow`);
    expect(await kinds(b)).not.toContain("user.followed");
  });

  it("clip approved by a moderator → the author hears it went public", async () => {
    const organizer = await registerUser(h.app);
    await organizer.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
    const group = (await organizer.c.post("/api/groups", { name: "Notify FC" })).json() as { id: string };
    const author = await registerUser(h.app);
    const mate = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(-2), status: "done", players: [author, mate], groupId: group.id });
    const clip = (await author.c.post("/api/clips", { url: "https://youtu.be/dQw4w9WgXcQ", title: "Top bins", gameId: g })).json() as ClipDTO;
    expect(clip.status).toBe("pending");
    expect(await kinds(author)).not.toContain("clip.public");
    await organizer.c.patch(`/api/clips/${clip.id}`, { status: "public" });
    const n = (await list(author)).items.find((x) => x.kind === "clip.public")!;
    expect(n).toMatchObject({ titleKey: "notify:clip.approvedTitle", url: `/play/games/${g}` });
    expect(n.vars.title).toBe("Top bins");
  });

  it("game starting in 1 hour: once per game, to 'in' players who want it", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const later = await registerUser(h.app);
    await b.c.patch("/api/me", { prefs: { gameStarting: false } });
    const soon = await quickGame(h, { startsAt: hoursFromNow(0.5), players: [a, b], title: "Sunset five" });
    await quickGame(h, { startsAt: hoursFromNow(3), players: [later] });
    await sendStartingSoon(h.deps);
    await sendStartingSoon(h.deps);
    const mine = (await list(a)).items.filter((n) => n.kind === "game.startingSoon");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ titleKey: "play:notify.gameStartingSoon.title", url: `/play/games/${soon}` });
    expect(await kinds(b)).not.toContain("game.startingSoon");
    expect(await kinds(later)).not.toContain("game.startingSoon");
  });

  it("a spot opens for a waitlisted player (respecting gameSpots)", async () => {
    const org = await registerUser(h.app);
    await org.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
    const p1 = await registerUser(h.app);
    const w1 = await registerUser(h.app);
    const w2 = await registerUser(h.app);
    await w2.c.patch("/api/me", { prefs: { gameSpots: false } });
    const created = await org.c.post("/api/games", {
      startsAt: hoursFromNow(48).toISOString(), timezone: "Asia/Kuwait", durationMin: 60,
      place: { kind: "custom", name: "Beach", location: BEACH }, maxPlayers: 2, minPlayers: 2, type: "open", visibility: "public",
    });
    expect(created.statusCode).toBe(201);
    const gid = (created.json() as { id: string }).id;
    expect((await p1.c.post(`/api/games/${gid}/join`)).json().status).toBe("in");
    expect((await w1.c.post(`/api/games/${gid}/join`)).json().status).toBe("waitlist");
    expect((await w2.c.post(`/api/games/${gid}/join`)).json().status).toBe("waitlist");
    await p1.c.post(`/api/games/${gid}/leave`);
    expect(await kinds(w1)).toContain("game.waitlistPromoted");
    // w2 had switched it off: promoted later without a notification
    await w1.c.post(`/api/games/${gid}/leave`);
    expect(await kinds(w2)).not.toContain("game.waitlistPromoted");
  });
});
