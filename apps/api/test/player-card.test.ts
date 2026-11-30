import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import type { GameRatingsDTO, PlayerCardDTO } from "@pw/contracts";
import { createHarness, type Harness } from "./harness.ts";

let h: Harness;

function client(ip: string) {
  let cookie = "";
  const send = async (method: string, url: string, payload?: unknown) => {
    const res = await h.app.inject({
      method: method as "GET",
      url,
      payload: payload as Record<string, unknown> | undefined,
      headers: cookie ? { cookie } : {},
      remoteAddress: ip,
    });
    const set = res.headers["set-cookie"];
    if (set) cookie = (Array.isArray(set) ? set : [set])[0]!.split(";")[0]!;
    return res;
  };
  return {
    get: (u: string) => send("GET", u),
    post: (u: string, b?: unknown) => send("POST", u, b),
    put: (u: string, b?: unknown) => send("PUT", u, b),
  };
}

beforeAll(async () => {
  h = await createHarness();
}, 60_000);

afterAll(async () => {
  await h.close();
});

describe("player card & peer ratings", () => {
  it("returns starter card, blends peer ratings into OVR, and blocks self-rating & duplicates", async () => {
    const alice = client("10.50.0.1");
    const bob = client("10.50.0.2");

    const r1 = await alice.post("/api/auth/register", { email: "alice.card@example.com", password: "password1234", displayName: "Alice Striker", locale: "en", consent: true });
    expect(r1.statusCode).toBe(201);
    const aliceId = (r1.json() as { id: string }).id;

    const r2 = await bob.post("/api/auth/register", { email: "bob.card@example.com", password: "password1234", displayName: "Bob Mid", locale: "en", consent: true });
    expect(r2.statusCode).toBe(201);
    const bobId = (r2.json() as { id: string }).id;
    // a finished game both played (ended 2 h ago)
    const gameId = await finishedGame([aliceId, bobId], 2);

    await alice.put("/api/people/me/profile", { preferredPositions: ["FW"], selfLevel: 4 });

    // Public card fetch works even unauthenticated
    const anon = client("10.50.0.3");
    const starterRes = await anon.get(`/api/people/${aliceId}/card`);
    expect(starterRes.statusCode).toBe(200);
    const starter = starterRes.json() as PlayerCardDTO;
    expect(starter.displayName).toBe("Alice Striker");
    expect(starter.position).toBe("FWD");
    expect(starter.ratingsCount).toBe(0);
    expect(starter.canRate).toBe(false);
    expect(starter.ovr).toBeGreaterThanOrEqual(65);

    // Self-rating is blocked
    const selfRes = await alice.post(`/api/people/${aliceId}/ratings`, { pac: 99, sho: 99, pas: 99, dri: 99, def: 99, phy: 99 });
    expect(selfRes.statusCode).toBe(400);

    // Bob views Alice's card → canRate = true
    const bobView = (await bob.get(`/api/people/${aliceId}/card`)).json() as PlayerCardDTO;
    expect(bobView.canRate).toBe(true);

    expect(bobView.eligibleGameId).toBe(gameId);

    // No game → refused (no rating strangers)
    expect((await bob.post(`/api/people/${aliceId}/ratings`, { pac: 92, sho: 95, pas: 88, dri: 91, def: 60, phy: 85 })).statusCode).toBe(400);

    // Bob submits high ratings for that game → OVR rises and ratingsCount becomes 1
    const ratedRes = await bob.post(`/api/people/${aliceId}/ratings`, { gameId, pac: 92, sho: 95, pas: 88, dri: 91, def: 60, phy: 85 });
    expect(ratedRes.statusCode).toBe(200);
    const rated = ratedRes.json() as PlayerCardDTO;
    expect(rated.ratingsCount).toBe(1);
    expect(rated.ovr).toBeGreaterThan(starter.ovr);
    expect(rated.canRate).toBe(false);
    expect(rated.alreadyRated).toBe(true);

    // Duplicate rating from Bob for the same context → 409
    const dupRes = await bob.post(`/api/people/${aliceId}/ratings`, { gameId, pac: 80, sho: 80, pas: 80, dri: 80, def: 80, phy: 80 });
    expect(dupRes.statusCode).toBe(409);

    // Forged / nonexistent gameId → 404 (not 500 FK crash)
    const fakeGameRes = await bob.post(`/api/people/${aliceId}/ratings`, {
      gameId: "00000000-0000-4000-8000-000000000099",
      pac: 80, sho: 80, pas: 80, dri: 80, def: 80, phy: 80,
    });
    expect(fakeGameRes.statusCode).toBe(404);

    // Out-of-range stat (< 40 or > 99) → 400 validation
    const badRangeRes = await bob.post(`/api/people/${aliceId}/ratings`, { gameId, pac: 120, sho: 80, pas: 80, dri: 80, def: 80, phy: 80 });
    expect(badRangeRes.statusCode).toBe(400);

    // A game that hasn't been played yet can't be used to rate
    const future = await finishedGame([aliceId, bobId], -48);
    expect((await bob.post(`/api/people/${aliceId}/ratings`, { gameId: future, pac: 80, sho: 80, pas: 80, dri: 80, def: 80, phy: 80 })).statusCode).toBe(409);
  });
});

/** Inserts a game that ended `hoursAgo` hours ago (negative = in the future) with these players "in". */
async function finishedGame(userIds: string[], hoursAgo: number, sides: ("A" | "B" | null)[] = []): Promise<string> {
  const rows = (await h.db.execute(sql`insert into games (organizer_user_id, starts_at, duration_min, timezone, geom, place_name, max_players, min_players)
    values (${userIds[0]}, now() - make_interval(hours => ${hoursAgo}) - interval '60 minutes', 60, 'Asia/Kuwait', 'SRID=4326;POINT(48.08 29.33)', 'Salmiya Beach', 10, 2) returning id`)) as unknown as { id: string }[];
  const id = rows[0]!.id;
  for (const [i, u] of userIds.entries()) await h.db.execute(sql`insert into game_players (game_id, user_id, status, side) values (${id}, ${u}, 'in', ${sides[i] ?? null})`);
  return id;
}

describe("post-match ratings (self 20% + teammates 80%)", () => {
  it("lets players rate themselves and teammates after the game, and combines them", async () => {
    const [a, b, c, d] = ["10.60.0.1", "10.60.0.2", "10.60.0.3", "10.60.0.4"].map(client);
    const ids: string[] = [];
    for (const [i, x] of [a!, b!, c!, d!].entries()) {
      const r = await x.post("/api/auth/register", { email: `mr${i}@example.com`, password: "password1234", displayName: `Rater ${i}`, locale: "en", consent: true });
      ids.push((r.json() as { id: string }).id);
    }
    // a, b on side A; c on side B; d not in the game
    const g = await finishedGame(ids.slice(0, 3), 1, ["A", "A", "B"]);
    const view = (await a!.get(`/api/games/${g}/ratings`)).json() as GameRatingsDTO;
    expect(view.canRate).toBe(true);
    expect(view.players.find((p) => p.userId === ids[2])!.canRate).toBe(false); // other side

    expect((await a!.put(`/api/games/${g}/ratings/${ids[0]}`, { value: 9 })).statusCode).toBe(200); // self
    expect((await b!.put(`/api/games/${g}/ratings/${ids[0]}`, { value: 6.5 })).statusCode).toBe(200); // teammate
    expect((await c!.put(`/api/games/${g}/ratings/${ids[0]}`, { value: 3 })).statusCode).toBe(403); // opponent
    expect((await d!.put(`/api/games/${g}/ratings/${ids[0]}`, { value: 3 })).statusCode).toBe(403); // not in the game
    expect((await b!.put(`/api/games/${g}/ratings/${ids[0]}`, { value: 6.3 })).statusCode).toBe(400); // step 0.5

    const after = (await c!.get(`/api/games/${g}/ratings`)).json() as GameRatingsDTO;
    // 0.2 × 9 + 0.8 × 6.5 = 7.0
    expect(after.players.find((p) => p.userId === ids[0])!.final).toMatchObject({ value: 7, source: "combined", selfValue: 9, teammateAverage: 6.5 });

    const card = (await d!.get(`/api/people/${ids[0]}/card`)).json() as PlayerCardDTO;
    expect(card.matchRating).toEqual({ average: 7, selfAverage: 9, teamAverage: 6.5, games: 1 });

    // closed window: a game that ended 15 days ago
    const old = await finishedGame(ids.slice(0, 2), 15 * 24);
    expect((await a!.put(`/api/games/${old}/ratings/${ids[1]}`, { value: 7 })).statusCode).toBe(409);
  });
});
