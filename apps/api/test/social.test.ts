// Follow people (privacy, blocks, feed) and video clips (posting rights, the 3-likes rule, approval, moderation).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { ClipDTO, FeedPage, FollowPage, FollowSettingsDTO, PersonSocialDTO, PlayerCardDTO } from "@pw/contracts";
import { gameMatchRatings, gamePlayers, games, groupMembers, users } from "@pw/db";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createHarness, type Harness } from "./harness.ts";

let h: Harness;

// Registration is limited per IP: every test user gets its own address.
let n = 0;
async function registerUser(app: FastifyInstance, over: Record<string, unknown> = {}) {
  const ip = `10.88.${Math.floor(n / 250)}.${(n % 250) + 1}`;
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
  const res = await c.post("/api/auth/register", { email: `soc${Date.now()}${n++}@test.local`, password: "password123", displayName: "Tester", locale: "en", consent: true, ...over });
  if (res.statusCode !== 201) throw new Error(`register failed ${res.statusCode} ${res.body}`);
  return { c, me: res.json() as { id: string; email: string } };
}
type U = Awaited<ReturnType<typeof registerUser>>;

const BEACH = { lat: 29.34017, lng: 48.08991 };
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600e3);
const setRole = (id: string, role: "player" | "coach" | "owner" | "admin") => h.db.update(users).set({ role }).where(eq(users.id, id));

async function game(startsAt: Date, status: "scheduled" | "full" | "cancelled" | "done", players: U[], groupId: string | null = null) {
  // no organizer user: a game's organizer may moderate its clips, which the tests below set up through groups
  const [g] = await h.db
    .insert(games)
    .values({ startsAt, durationMin: 60, timezone: "Asia/Kuwait", geom: BEACH, placeName: "Salmiya beach", maxPlayers: 10, minPlayers: 2, status, organizerUserId: null, groupId })
    .returning({ id: games.id });
  await h.db.insert(gamePlayers).values(players.map((u) => ({ gameId: g!.id, userId: u.me.id, status: "in" as const })));
  return g!.id;
}

beforeAll(async () => {
  h = await createHarness({ redisDb: 12 });
});
afterAll(async () => {
  await h?.close();
});

describe("follow people", () => {
  it("follows, unfollows, lists and counts", async () => {
    const a = await registerUser(h.app, { displayName: "Ali" });
    const b = await registerUser(h.app, { displayName: "Badr" });
    expect((await h.app.inject({ method: "POST", url: `/api/people/${b.me.id}/follow` })).statusCode).toBe(401);
    expect((await a.c.post(`/api/people/${a.me.id}/follow`)).statusCode).toBe(400);

    const r = await a.c.post(`/api/people/${b.me.id}/follow`);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ isFollowing: true, followers: 1 });
    // idempotent
    expect((await a.c.post(`/api/people/${b.me.id}/follow`)).json().followers).toBe(1);

    const social = (await b.c.get(`/api/people/${a.me.id}/social`)).json() as PersonSocialDTO;
    expect(social).toMatchObject({ followers: 0, following: 1, followsYou: true, isFollowing: false, canFollow: true });
    const card = (await a.c.get(`/api/people/${b.me.id}/card`)).json() as PlayerCardDTO;
    expect(card.social).toMatchObject({ followers: 1, isFollowing: true, canFollow: false });

    const followers = (await b.c.get(`/api/people/${b.me.id}/followers`)).json() as FollowPage;
    expect(followers.total).toBe(1);
    expect(followers.items[0]).toMatchObject({ userId: a.me.id, displayName: "Ali", followsYou: true, isFollowing: false });
    const following = (await a.c.get(`/api/people/${a.me.id}/following`)).json() as FollowPage;
    expect(following.items.map((x) => x.userId)).toEqual([b.me.id]);
    expect((await a.c.get("/api/people/me/following/ids")).json()).toEqual([b.me.id]);

    expect((await a.c.del(`/api/people/${b.me.id}/follow`)).json()).toMatchObject({ isFollowing: false, followers: 0 });
  });

  it("paginates follower lists", async () => {
    const star = await registerUser(h.app, { displayName: "Star" });
    for (let i = 0; i < 3; i++) {
      const f = await registerUser(h.app, { displayName: `Fan ${i}` });
      await f.c.post(`/api/people/${star.me.id}/follow`);
    }
    const p1 = (await star.c.get(`/api/people/${star.me.id}/followers?limit=2`)).json() as FollowPage;
    expect(p1).toMatchObject({ total: 3, nextOffset: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = (await star.c.get(`/api/people/${star.me.id}/followers?limit=2&offset=2`)).json() as FollowPage;
    expect(p2.items).toHaveLength(1);
    expect(p2.nextOffset).toBeNull();
  });

  it("'played with' privacy: only people who shared a finished game may follow", async () => {
    const owner = await registerUser(h.app, { displayName: "Private" });
    const mate = await registerUser(h.app, { displayName: "Mate" });
    const stranger = await registerUser(h.app, { displayName: "Stranger" });
    const future = await registerUser(h.app, { displayName: "Future mate" });
    const s = (await owner.c.put("/api/people/me/follow-settings", { followPrivacy: "played_with" })).json() as FollowSettingsDTO;
    expect(s.followPrivacy).toBe("played_with");
    await game(hoursAgo(30), "done", [owner, mate]);
    await game(new Date(Date.now() + 86400e3), "scheduled", [owner, future]);

    const denied = await stranger.c.post(`/api/people/${owner.me.id}/follow`);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe("FOLLOW_NOT_ALLOWED");
    expect(((await stranger.c.get(`/api/people/${owner.me.id}/social`)).json() as PersonSocialDTO)).toMatchObject({ canFollow: false, followBlockedReason: "privacy" });
    expect((await future.c.post(`/api/people/${owner.me.id}/follow`)).statusCode).toBe(403); // not played yet
    expect((await mate.c.post(`/api/people/${owner.me.id}/follow`)).statusCode).toBe(200);
  });

  it("block removes the follower, stops following, and is reversible", async () => {
    const me = await registerUser(h.app, { displayName: "Blocker" });
    const pest = await registerUser(h.app, { displayName: "Pest" });
    await pest.c.post(`/api/people/${me.me.id}/follow`);
    await me.c.post(`/api/people/${pest.me.id}/follow`);
    expect((await me.c.post(`/api/people/${pest.me.id}/block`)).statusCode).toBe(200);

    expect(((await me.c.get(`/api/people/${me.me.id}/followers`)).json() as FollowPage).total).toBe(0);
    expect(((await me.c.get(`/api/people/${me.me.id}/following`)).json() as FollowPage).total).toBe(0);
    const again = await pest.c.post(`/api/people/${me.me.id}/follow`);
    expect(again.statusCode).toBe(403);
    expect(again.json().error.code).toBe("BLOCKED");
    expect((await me.c.post(`/api/people/${pest.me.id}/follow`)).statusCode).toBe(403); // unblock first
    const settings = (await me.c.get("/api/people/me/follow-settings")).json() as FollowSettingsDTO;
    expect(settings.blocked.map((b) => b.userId)).toEqual([pest.me.id]);
    expect(((await me.c.get(`/api/people/${pest.me.id}/social`)).json() as PersonSocialDTO).blockedByMe).toBe(true);

    await me.c.del(`/api/people/${pest.me.id}/block`);
    expect((await pest.c.post(`/api/people/${me.me.id}/follow`)).statusCode).toBe(200);
  });

  it("removes a follower", async () => {
    const me = await registerUser(h.app);
    const f = await registerUser(h.app);
    await f.c.post(`/api/people/${me.me.id}/follow`);
    expect((await me.c.del(`/api/people/${f.me.id}/follower`)).json()).toMatchObject({ removed: true, followers: 0 });
  });
});

describe("feed", () => {
  it("shows finished games, match ratings and public clips of people I follow, newest first", async () => {
    const me = await registerUser(h.app, { displayName: "Reader" });
    const star = await registerUser(h.app, { displayName: "Star player" });
    const mate = await registerUser(h.app, { displayName: "Mate" });
    const other = await registerUser(h.app, { displayName: "Not followed" });
    expect(((await me.c.get("/api/feed")).json() as FeedPage).items).toEqual([]);
    await me.c.post(`/api/people/${star.me.id}/follow`);

    await game(hoursAgo(50), "done", [star, mate]);
    const newer = await game(hoursAgo(5), "done", [star, mate]);
    await game(hoursAgo(6), "done", [other, mate]); // nobody I follow
    await game(new Date(Date.now() + 86400e3), "scheduled", [star, mate]); // not finished
    await h.db.insert(gameMatchRatings).values([
      { gameId: newer, raterUserId: mate.me.id, targetUserId: star.me.id, value: 8 },
      { gameId: newer, raterUserId: star.me.id, targetUserId: star.me.id, value: 7 },
    ]);
    const clip = await star.c.post("/api/clips", { url: "https://youtu.be/dQw4w9WgXcQ", title: "Bicycle kick", gameId: newer });
    expect(clip.statusCode).toBe(201);
    // pending until approved/liked — not in the feed yet
    let feed = (await me.c.get("/api/feed")).json() as FeedPage;
    expect(feed.items.map((i) => i.kind).sort()).toEqual(["game", "game", "rating"]);
    const rating = feed.items.find((i) => i.kind === "rating");
    expect(rating && rating.kind === "rating" && rating.rating).toBeCloseTo(7.8, 1);

    const adm = await registerUser(h.app);
    await setRole(adm.me.id, "admin");
    await adm.c.patch(`/api/clips/${clip.json().id}`, { status: "public" });
    feed = (await me.c.get("/api/feed")).json() as FeedPage;
    expect(feed.items).toHaveLength(4);
    expect(feed.items[0]!.kind).toBe("clip");
    const ats = feed.items.map((i) => i.at);
    expect([...ats].sort().reverse()).toEqual(ats);

    const p1 = (await me.c.get("/api/feed?limit=2")).json() as FeedPage;
    expect(p1.items).toHaveLength(2);
    const p2 = (await me.c.get(`/api/feed?limit=2&before=${encodeURIComponent(p1.nextCursor!)}`)).json() as FeedPage;
    expect(p2.items.map((i) => i.id)).toEqual(feed.items.slice(2, 4).map((i) => i.id));
  });
});

describe("clips", () => {
  const URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

  it("validates links and recognises providers", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const g = await game(hoursAgo(3), "done", [a, b]);
    expect((await a.c.post("/api/clips", { url: "javascript:alert(1)", title: "Bad", gameId: g })).statusCode).toBe(400);
    expect((await a.c.post("/api/clips", { url: "ftp://x.com/v", title: "Bad", gameId: g })).statusCode).toBe(400);
    const yt = (await a.c.post("/api/clips", { url: URL, title: "Goal", gameId: g })).json() as ClipDTO;
    expect(yt).toMatchObject({ provider: "youtube", embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", status: "pending" });
    const tt = (await a.c.post("/api/clips", { url: "https://www.tiktok.com/@kick/video/7234567890123456789", title: "Skill", gameId: g })).json() as ClipDTO;
    expect(tt).toMatchObject({ provider: "tiktok", embedUrl: "https://www.tiktok.com/embed/v2/7234567890123456789" });
    const ig = (await a.c.post("/api/clips", { url: "https://www.instagram.com/reel/Cabc123/", title: "Save", gameId: g, taggedUserIds: [b.me.id] })).json() as ClipDTO;
    expect(ig).toMatchObject({ provider: "instagram", embedUrl: null });
    expect(ig.tagged.map((t) => t.userId)).toEqual([b.me.id]);
  });

  it("posting rights: players of a finished game, the group's coaches/organizers, league for coaches, admin anywhere", async () => {
    const organizer = await registerUser(h.app, { displayName: "Org" });
    await organizer.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
    const group = (await organizer.c.post("/api/groups", { name: "Clip FC" })).json() as { id: string };
    const player = await registerUser(h.app);
    const benched = await registerUser(h.app); // group member, did not play
    const outsider = await registerUser(h.app);
    const coach = await registerUser(h.app);
    await setRole(coach.me.id, "coach");
    await h.db.insert(groupMembers).values([
      { groupId: group.id, userId: benched.me.id, role: "player" },
      { groupId: group.id, userId: coach.me.id, role: "player" },
    ]);
    const g = await game(hoursAgo(4), "done", [player, organizer], group.id);
    const upcoming = await game(new Date(Date.now() + 86400e3), "scheduled", [player, organizer], group.id);

    expect((await outsider.c.post("/api/clips", { url: URL, title: "Mine", gameId: g })).statusCode).toBe(403);
    expect((await benched.c.post("/api/clips", { url: URL, title: "Mine", gameId: g })).statusCode).toBe(403);
    expect((await player.c.post("/api/clips", { url: URL, title: "Early", gameId: upcoming })).statusCode).toBe(409);
    expect((await player.c.get(`/api/clips/permission?gameId=${g}`)).json()).toEqual({ canPost: true, publishesNow: false });
    expect((await outsider.c.get(`/api/clips/permission?gameId=${g}`)).json()).toEqual({ canPost: false, publishesNow: false });

    const pc = (await player.c.post("/api/clips", { url: URL, title: "Player clip", gameId: g })).json() as ClipDTO;
    expect(pc.status).toBe("pending");
    expect(pc.groupId).toBe(group.id);
    // a coach who belongs to the group posts public at once, as does the organizer
    expect(((await coach.c.post("/api/clips", { url: URL, title: "Coach clip", gameId: g })).json() as ClipDTO).status).toBe("public");
    expect(((await organizer.c.post("/api/clips", { url: URL, title: "Org clip", gameId: g })).json() as ClipDTO).status).toBe("public");

    // pending clip: visible to the game's players and the group, not to outsiders
    expect((await benched.c.get(`/api/clips/${pc.id}`)).statusCode).toBe(200);
    expect((await outsider.c.get(`/api/clips/${pc.id}`)).statusCode).toBe(404);
    expect(((await outsider.c.get(`/api/clips?gameId=${g}`)).json() as { items: ClipDTO[] }).items.map((c) => c.title).sort()).toEqual(["Coach clip", "Org clip"]);
    expect(((await benched.c.get(`/api/clips?gameId=${g}`)).json() as { items: ClipDTO[] }).items).toHaveLength(3);

    // league: coaches and group organizers, not plain players
    expect((await player.c.post("/api/clips", { url: URL, title: "League", leagueMatchId: "m-r1-1" })).statusCode).toBe(403);
    expect(((await coach.c.post("/api/clips", { url: URL, title: "League coach", leagueMatchId: "m-r1-1" })).json() as ClipDTO).status).toBe("public");
    expect((await organizer.c.post("/api/clips", { url: URL, title: "League org", leagueMatchId: "m-r1-1" })).statusCode).toBe(201);
    expect((await coach.c.post("/api/clips", { url: URL, title: "Nope", leagueMatchId: "no-such-match" })).statusCode).toBe(404);

    // nothing attached: admin only; classic flag admin only
    expect((await coach.c.post("/api/clips", { url: URL, title: "Loose" })).statusCode).toBe(403);
    const adm = await registerUser(h.app);
    await setRole(adm.me.id, "admin");
    const classic = (await adm.c.post("/api/clips", { url: URL, title: "1986 goal", classic: true })).json() as ClipDTO;
    expect(classic).toMatchObject({ status: "public", isClassic: true });
    expect((await coach.c.patch(`/api/clips/${classic.id}`, { classic: false })).statusCode).toBe(403);
    const classics = (await outsider.c.get("/api/clips?scope=classic")).json() as { items: ClipDTO[] };
    expect(classics.items.map((c) => c.id)).toContain(classic.id);
    const pub = (await outsider.c.get("/api/clips?scope=public")).json() as { items: ClipDTO[] };
    expect(pub.items.map((c) => c.id)).not.toContain(classic.id);
    expect(pub.items.map((c) => c.id)).not.toContain(pc.id);
  });

  it("a pending player clip goes public after 3 likes from others (the author's own like does not count)", async () => {
    const players = await Promise.all([0, 1, 2, 3].map(() => registerUser(h.app)));
    const [author, l1, l2, l3] = players as [U, U, U, U];
    const g = await game(hoursAgo(2), "done", players);
    const c = (await author.c.post("/api/clips", { url: URL, title: "Worldie", gameId: g })).json() as ClipDTO;
    expect((await author.c.post(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 1, status: "pending" });
    expect((await l1.c.post(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 2, status: "pending" });
    expect((await l1.c.post(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 2 }); // idempotent
    expect((await l2.c.post(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 3, status: "pending" });
    expect((await l2.c.del(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 2, likedByMe: false });
    await l2.c.post(`/api/clips/${c.id}/like`);
    expect((await l3.c.post(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 4, status: "public" });
    const stranger = await registerUser(h.app);
    expect((await stranger.c.get(`/api/clips/${c.id}`)).json()).toMatchObject({ status: "public", likes: 4 });
    // public now: an outsider can like it too
    expect((await stranger.c.post(`/api/clips/${c.id}/like`)).json()).toMatchObject({ likes: 5 });
  });

  it("coach/organizer of the group or an admin approves, hides and deletes; authors delete their own", async () => {
    const organizer = await registerUser(h.app);
    await organizer.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
    const group = (await organizer.c.post("/api/groups", { name: "Mods FC" })).json() as { id: string };
    const author = await registerUser(h.app);
    const mate = await registerUser(h.app);
    const otherCoach = await registerUser(h.app); // coach account, not in this group
    await setRole(otherCoach.me.id, "coach");
    const g = await game(hoursAgo(2), "done", [author, mate], group.id);
    const c = (await author.c.post("/api/clips", { url: URL, title: "Pending", gameId: g })).json() as ClipDTO;
    expect(c.canModerate).toBe(false);
    expect(c.canDelete).toBe(true);

    expect((await mate.c.patch(`/api/clips/${c.id}`, { status: "public" })).statusCode).toBe(403);
    expect((await author.c.patch(`/api/clips/${c.id}`, { status: "public" })).statusCode).toBe(403);
    expect((await otherCoach.c.patch(`/api/clips/${c.id}`, { status: "public" })).statusCode).toBe(404); // cannot even see it
    const approved = (await organizer.c.patch(`/api/clips/${c.id}`, { status: "public" })).json() as ClipDTO;
    expect(approved).toMatchObject({ status: "public", canModerate: true });

    expect(((await organizer.c.patch(`/api/clips/${c.id}`, { status: "hidden" })).json() as ClipDTO).status).toBe("hidden");
    expect((await mate.c.get(`/api/clips/${c.id}`)).statusCode).toBe(404);
    expect((await author.c.get(`/api/clips/${c.id}`)).json().status).toBe("hidden");

    expect((await mate.c.del(`/api/clips/${c.id}`)).statusCode).toBe(404);
    expect((await author.c.del(`/api/clips/${c.id}`)).statusCode).toBe(200);

    const c2 = (await author.c.post("/api/clips", { url: URL, title: "Another", gameId: g })).json() as ClipDTO;
    const adm = await registerUser(h.app);
    await setRole(adm.me.id, "admin");
    expect((await adm.c.patch(`/api/clips/${c2.id}`, { status: "public" })).json().status).toBe("public");
    expect((await adm.c.del(`/api/clips/${c2.id}`)).statusCode).toBe(200);
  });

  it("reports feed the admin Reports section and the Clips queue, with hide/delete actions", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const g = await game(hoursAgo(2), "done", [a, b]);
    const c = (await a.c.post("/api/clips", { url: URL, title: "Reported clip", gameId: g })).json() as ClipDTO;
    expect((await b.c.post("/api/reports", { targetType: "clip", targetId: c.id, reason: "Not football" })).statusCode).toBe(201);
    const adm = await registerUser(h.app);
    await setRole(adm.me.id, "admin");
    expect((await a.c.get("/api/admin/clips")).statusCode).toBe(403);

    const pending = (await adm.c.get("/api/admin/clips?filter=pending")).json() as { id: string }[];
    expect(pending.map((x) => x.id)).toContain(c.id);
    const reported = (await adm.c.get("/api/admin/clips?filter=reported")).json() as { id: string; reports: number; lastReportReason: string }[];
    expect(reported.find((x) => x.id === c.id)).toMatchObject({ reports: 1, lastReportReason: "Not football" });

    const reps = (await adm.c.get("/api/admin/reports")).json() as { targetId: string; target: { contentType: string; label: string; path: string } }[];
    expect(reps.find((r) => r.targetId === c.id)?.target).toMatchObject({ contentType: "clip", label: "Reported clip", path: `/play/games/${g}` });

    expect((await adm.c.post(`/api/admin/content/clip/${c.id}/hide`, { hidden: true })).json()).toMatchObject({ hidden: true });
    expect((await b.c.get(`/api/clips/${c.id}`)).statusCode).toBe(404);
    expect(((await adm.c.get("/api/admin/clips?filter=reported")).json() as { id: string }[]).map((x) => x.id)).not.toContain(c.id);
    expect((await adm.c.del(`/api/admin/content/clip/${c.id}`)).statusCode).toBe(200);
    expect((await adm.c.get(`/api/clips/${c.id}`)).statusCode).toBe(404);
  });
});
