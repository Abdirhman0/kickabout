// Discover feed: GET /discover/played-with — distinct people from the viewer's recent finished games.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlayedWithDTO } from "@pw/contracts";
import { gamePlayers, games } from "@pw/db";
import { createHarness, registerUser, type Harness } from "./harness.ts";

let h: Harness;
type U = Awaited<ReturnType<typeof registerUser>>;
let me: U;
let ali: U;
let badr: U;
let omar: U;
let zaid: U;
let stranger: U;

const BEACH = { lat: 29.34017, lng: 48.08991 };
const hoursAgo = (n: number) => new Date(Date.now() - n * 3600e3);

async function game(startsAt: Date, status: "scheduled" | "full" | "cancelled" | "done", players: Array<[U, "in" | "waitlist" | "left"]>) {
  const [g] = await h.db
    .insert(games)
    .values({ startsAt, durationMin: 60, timezone: "Asia/Kuwait", geom: BEACH, placeName: "Salmiya beach", maxPlayers: 10, minPlayers: 2, status, organizerUserId: players[0]![0].me.id })
    .returning({ id: games.id });
  await h.db.insert(gamePlayers).values(players.map(([u, s]) => ({ gameId: g!.id, userId: u.me.id, status: s })));
  return g!.id;
}

beforeAll(async () => {
  h = await createHarness({ redisDb: 23 });
  me = await registerUser(h.app, { displayName: "Me Myself" });
  ali = await registerUser(h.app, { displayName: "Ali Recent" });
  badr = await registerUser(h.app, { displayName: "Badr Twice" });
  omar = await registerUser(h.app, { displayName: "Omar Waitlist" });
  zaid = await registerUser(h.app, { displayName: "Zaid Future" });
  stranger = await registerUser(h.app, { displayName: "Stranger" });
  // two finished games (one marked done, one past its end but not yet swept by the job)
  await game(hoursAgo(72), "done", [[me, "in"], [badr, "in"], [omar, "waitlist"]]);
  await game(hoursAgo(5), "full", [[me, "in"], [ali, "in"], [badr, "in"]]);
  // not finished / not counted: upcoming, cancelled, a game I left, a game without me
  await game(new Date(Date.now() + 48 * 3600e3), "scheduled", [[me, "in"], [zaid, "in"]]);
  await game(hoursAgo(30), "cancelled", [[me, "in"], [zaid, "in"]]);
  await game(hoursAgo(40), "done", [[me, "left"], [zaid, "in"]]);
  await game(hoursAgo(20), "done", [[stranger, "in"], [zaid, "in"]]);
});
afterAll(async () => {
  await h?.close();
});

describe("GET /discover/played-with", () => {
  it("needs a session", async () => {
    const res = await h.app.inject({ method: "GET", url: "/api/discover/played-with" });
    expect(res.statusCode).toBe(401);
  });

  it("lists distinct teammates from finished games, most recent first", async () => {
    const res = await me.c.get("/api/discover/played-with");
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("private");
    const rows = res.json() as PlayedWithDTO[];
    expect(rows.map((r) => r.displayName)).toEqual(["Badr Twice", "Ali Recent"]); // same latest game → more games together first
    const badrRow = rows.find((r) => r.userId === badr.me.id)!;
    expect(badrRow.gamesTogether).toBe(2);
    expect(rows[1]!.gamesTogether).toBe(1);
    expect(typeof badrRow.avatarSeed).toBe("number");
    expect(rows[1]!.lastPlayedAt).toBe(badrRow.lastPlayedAt);
    // never the viewer, never waitlisted / upcoming / cancelled / left
    const ids = rows.map((r) => r.userId);
    for (const u of [me, omar, zaid, stranger]) expect(ids).not.toContain(u.me.id);
  });

  it("respects limit and validates it", async () => {
    const one = (await me.c.get("/api/discover/played-with?limit=1")).json() as PlayedWithDTO[];
    expect(one.map((r) => r.displayName)).toEqual(["Badr Twice"]);
    expect((await me.c.get("/api/discover/played-with?limit=0")).statusCode).toBe(400);
    expect((await me.c.get("/api/discover/played-with?limit=99")).statusCode).toBe(400);
  });

  it("is empty for someone with no finished games", async () => {
    const fresh = await registerUser(h.app, { displayName: "New Here" });
    const res = await fresh.c.get("/api/discover/played-with");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
  });

  it("works from the other side too", async () => {
    const rows = (await ali.c.get("/api/discover/played-with")).json() as PlayedWithDTO[];
    expect(rows.map((r) => r.displayName).sort()).toEqual(["Badr Twice", "Me Myself"]);
  });
});
