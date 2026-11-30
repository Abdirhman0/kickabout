import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PlayerCardDTO } from "@pw/contracts";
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

    // Bob submits high ratings → OVR rises and ratingsCount becomes 1
    const ratedRes = await bob.post(`/api/people/${aliceId}/ratings`, { pac: 92, sho: 95, pas: 88, dri: 91, def: 60, phy: 85 });
    expect(ratedRes.statusCode).toBe(200);
    const rated = ratedRes.json() as PlayerCardDTO;
    expect(rated.ratingsCount).toBe(1);
    expect(rated.ovr).toBeGreaterThan(starter.ovr);
    expect(rated.canRate).toBe(false);
    expect(rated.alreadyRated).toBe(true);

    // Duplicate rating from Bob for the same context → 409
    const dupRes = await bob.post(`/api/people/${aliceId}/ratings`, { pac: 80, sho: 80, pas: 80, dri: 80, def: 80, phy: 80 });
    expect(dupRes.statusCode).toBe(409);

    // Forged / nonexistent gameId → 404 (not 500 FK crash)
    const fakeGameRes = await bob.post(`/api/people/${aliceId}/ratings`, {
      gameId: "00000000-0000-4000-8000-000000000099",
      pac: 80, sho: 80, pas: 80, dri: 80, def: 80, phy: 80,
    });
    expect(fakeGameRes.statusCode).toBe(404);

    // Out-of-range stat (< 40 or > 99) → 400 validation
    const badRangeRes = await bob.post(`/api/people/${aliceId}/ratings`, { pac: 120, sho: 80, pas: 80, dri: 80, def: 80, phy: 80 });
    expect(badRangeRes.statusCode).toBe(400);
  });
});
