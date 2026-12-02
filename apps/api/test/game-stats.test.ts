// Pickup-game stats: organizer records (confirmed), players submit (pending → confirm / drop), only after the game,
// only for players who were in; career totals + MOTM on the player card.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GameStatsDTO, PlayerCardDTO } from "@pw/contracts";
import { gameMatchRatings } from "@pw/db";
import { createHarness, type Harness } from "./harness.ts";
import { hoursFromNow, quickGame, registerUser } from "./people.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 9 });
});
afterAll(async () => {
  await h?.close();
});

describe("pickup-game stats", () => {
  it("closed until the game ends; organizers only for others; players submit their own line", async () => {
    const org = await registerUser(h.app);
    const a = await registerUser(h.app, { displayName: "Ali" });
    const b = await registerUser(h.app, { displayName: "Badr" });
    const outsider = await registerUser(h.app);
    const future = await quickGame(h, { startsAt: hoursFromNow(3), players: [a, b], organizer: org });
    expect((await org.c.put(`/api/games/${future}/stats`, { players: [{ userId: a.me.id, goals: 1, assists: 0 }] })).json().error.code).toBe("INVALID_STATE");
    expect(((await a.c.get(`/api/games/${future}/stats`)).json() as GameStatsDTO).open).toBe(false);

    const g = await quickGame(h, { startsAt: hoursFromNow(-3), status: "done", players: [a, b], organizer: org });
    // validation + rights
    expect((await org.c.put(`/api/games/${g}/stats`, { players: [{ userId: a.me.id, goals: 51, assists: 0 }] })).statusCode).toBe(400);
    expect((await org.c.put(`/api/games/${g}/stats`, { players: [{ userId: outsider.me.id, goals: 1, assists: 0 }] })).json().error.code).toBe("VALIDATION");
    expect((await a.c.put(`/api/games/${g}/stats`, { players: [{ userId: b.me.id, goals: 9, assists: 0 }] })).json().error.code).toBe("NOT_ORGANIZER");
    expect((await outsider.c.put(`/api/games/${g}/stats/me`, { goals: 3, assists: 0 })).statusCode).toBe(403);

    const rec = (await org.c.put(`/api/games/${g}/stats`, { players: [{ userId: a.me.id, goals: 2, assists: 1 }] })).json() as GameStatsDTO;
    expect(rec.canEdit).toBe(true);
    expect(rec.rows[0]).toMatchObject({ userId: a.me.id, goals: 2, assists: 1, status: "confirmed" });

    // b submits own line → pending, hidden from other players, visible to the organizer
    const sub = (await b.c.put(`/api/games/${g}/stats/me`, { goals: 4, assists: 0 })).json() as GameStatsDTO;
    expect(sub).toMatchObject({ canSubmit: true, canEdit: false });
    expect(sub.rows.find((r) => r.userId === b.me.id)).toMatchObject({ goals: 4, status: "pending" });
    const seenByA = (await a.c.get(`/api/games/${g}/stats`)).json() as GameStatsDTO;
    expect(seenByA.rows.find((r) => r.userId === b.me.id)).toMatchObject({ goals: 0, status: "none" });
    const seenByOrg = (await org.c.get(`/api/games/${g}/stats`)).json() as GameStatsDTO;
    expect(seenByOrg.pending).toBe(1);

    // pending does not count on the card until confirmed
    expect(((await a.c.get(`/api/people/${b.me.id}/card`)).json() as PlayerCardDTO).career.goals).toBe(0);
    expect((await a.c.post(`/api/games/${g}/stats/${b.me.id}/confirm`)).json().error.code).toBe("NOT_ORGANIZER");
    await org.c.post(`/api/games/${g}/stats/${b.me.id}/confirm`);
    expect(((await a.c.get(`/api/people/${b.me.id}/card`)).json() as PlayerCardDTO).career).toMatchObject({ games: 1, goals: 4, assists: 0 });

    // a changes their confirmed line → pending again; the organizer drops it
    await a.c.put(`/api/games/${g}/stats/me`, { goals: 5, assists: 5 });
    expect(((await a.c.get(`/api/people/${a.me.id}/card`)).json() as PlayerCardDTO).career.goals).toBe(0);
    await org.c.del(`/api/games/${g}/stats/${a.me.id}`);
    expect(((await org.c.get(`/api/games/${g}/stats`)).json() as GameStatsDTO).rows.find((r) => r.userId === a.me.id)!.status).toBe("none");
  });

  it("career totals add up across games; MOTM from the top match rating", async () => {
    const org = await registerUser(h.app);
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const g1 = await quickGame(h, { startsAt: hoursFromNow(-30), status: "done", players: [a, b], organizer: org });
    const g2 = await quickGame(h, { startsAt: hoursFromNow(-5), status: "done", players: [a, b], organizer: org });
    await quickGame(h, { startsAt: hoursFromNow(-50), status: "cancelled", players: [a], organizer: org });
    await org.c.put(`/api/games/${g1}/stats`, { players: [{ userId: a.me.id, goals: 3, assists: 1 }, { userId: b.me.id, goals: 0, assists: 2 }] });
    await org.c.put(`/api/games/${g2}/stats`, { players: [{ userId: a.me.id, goals: 1, assists: 0 }] });
    // ratings: a tops g1, b tops g2
    await h.db.insert(gameMatchRatings).values([
      { gameId: g1, raterUserId: b.me.id, targetUserId: a.me.id, value: 9 },
      { gameId: g1, raterUserId: a.me.id, targetUserId: b.me.id, value: 6 },
      { gameId: g2, raterUserId: b.me.id, targetUserId: a.me.id, value: 5 },
      { gameId: g2, raterUserId: a.me.id, targetUserId: b.me.id, value: 8 },
    ]);
    const ca = ((await b.c.get(`/api/people/${a.me.id}/card`)).json() as PlayerCardDTO).career;
    expect(ca).toEqual({ games: 2, goals: 4, assists: 1, motm: 1 });
    const cb = ((await a.c.get(`/api/people/${b.me.id}/card`)).json() as PlayerCardDTO).career;
    expect(cb).toEqual({ games: 2, goals: 0, assists: 2, motm: 1 });
    expect(((await a.c.get(`/api/games/${g2}/stats`)).json() as GameStatsDTO).motm).toEqual([b.me.id]);
  });
});
