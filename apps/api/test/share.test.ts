// Invite links: short codes per target, who may create them, the Open Graph preview page and the SPA resolver.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { InviteDTO, ShareLinkDTO } from "@pw/contracts";
import { games } from "@pw/db";
import { createHarness, type Harness } from "./harness.ts";
import { BEACH, hoursFromNow, quickGame, registerUser } from "./people.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 8 });
});
afterAll(async () => {
  await h?.close();
});

describe("invite links", () => {
  it("one short code per game; preview HTML with OG meta that redirects to the game", async () => {
    const a = await registerUser(h.app);
    const b = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(26), players: [a, b], title: "Friday <five>", maxPlayers: 10 });
    const l1 = (await a.c.post(`/api/share/game/${g}`)).json() as ShareLinkDTO;
    expect(l1.code).toMatch(/^[23456789a-km-zA-HJ-NP-Z]{8}$/);
    expect(l1.url).toBe(`http://localhost:8080/i/${l1.code}`);
    expect(((await b.c.post(`/api/share/game/${g}`)).json() as ShareLinkDTO).code).toBe(l1.code);

    // served without the /api prefix too (Caddy/Vercel route /i/* straight to the api)
    const res = await h.app.inject({ method: "GET", url: `/i/${l1.code}`, headers: { "user-agent": "WhatsApp/2.23", "accept-language": "en-GB,en;q=0.9" } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    const html = res.body;
    expect(html).toContain('<meta property="og:title" content="Friday &lt;five&gt;">');
    expect(html).toContain('property="og:image" content="http://localhost:8080/og-image.png"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toMatch(/og:description" content="[^"]*Salmiya beach · 8 spots left"/);
    expect(html).toContain(`url=http://localhost:8080/play/games/${g}`);
    expect(html).not.toContain("<five>"); // escaped everywhere

    const tr = await h.app.inject({ method: "GET", url: `/i/${l1.code}?lang=tr` });
    expect(tr.body).toContain("8 yer kaldı");
    expect(tr.body).toContain('lang="tr"');

    const inv = (await h.app.inject({ method: "GET", url: `/api/invites/${l1.code}` })).json() as InviteDTO;
    expect(inv).toMatchObject({ kind: "game", id: g, path: `/play/games/${g}`, title: "Friday <five>" });
  });

  it("unknown, malformed or hidden targets give a 404 page", async () => {
    const a = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(26), players: [a] });
    const l = (await a.c.post(`/api/share/game/${g}`)).json() as ShareLinkDTO;
    expect((await h.app.inject({ method: "GET", url: "/i/zzzzzzzz" })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "GET", url: "/i/../etc" })).statusCode).toBe(404);
    await h.db.update(games).set({ hidden: true }).where(eq(games.id, g));
    const gone = await h.app.inject({ method: "GET", url: `/i/${l.code}` });
    expect(gone.statusCode).toBe(404);
    expect(gone.headers["content-type"]).toContain("text/html");
    expect((await h.app.inject({ method: "GET", url: `/api/invites/${l.code}` })).statusCode).toBe(404);
  });

  it("invite-only games: only people inside can make a link; /share/:kind/:id previews public targets only", async () => {
    const a = await registerUser(h.app);
    const stranger = await registerUser(h.app);
    const g = await quickGame(h, { startsAt: hoursFromNow(26), players: [a] });
    await h.db.update(games).set({ visibility: "invite_only" }).where(eq(games.id, g));
    expect((await stranger.c.post(`/api/share/game/${g}`)).statusCode).toBe(404);
    expect((await h.app.inject({ method: "POST", url: `/api/share/game/${g}` })).statusCode).toBe(404);
    const l = (await a.c.post(`/api/share/game/${g}`)).json() as ShareLinkDTO;
    expect((await h.app.inject({ method: "GET", url: `/i/${l.code}` })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "GET", url: `/share/game/${g}` })).statusCode).toBe(404);

    const pub = await quickGame(h, { startsAt: hoursFromNow(26), players: [a] });
    const page = await h.app.inject({ method: "GET", url: `/share/game/${pub}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(`property="og:url" content="http://localhost:8080/share/game/${pub}"`);
  });

  it("a member's group link opens the join flow and dies when the invite is regenerated; outsiders get the page link", async () => {
    const org = await registerUser(h.app);
    await org.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
    const group = (await org.c.post("/api/groups", { name: "Link FC" })).json() as { id: string; inviteCode: string };
    const outsider = await registerUser(h.app);
    const member = (await org.c.post(`/api/share/group/${group.id}`)).json() as ShareLinkDTO;
    expect(member.grantsJoin).toBe(true);
    const invite = (await org.c.get(`/api/groups/${group.id}/invite`)).json() as { inviteCode: string };
    expect(((await h.app.inject({ method: "GET", url: `/api/invites/${member.code}` })).json() as InviteDTO).path).toBe(`/play/groups/join/${invite.inviteCode}`);
    const preview = await h.app.inject({ method: "GET", url: `/i/${member.code}` });
    expect(preview.body).toContain("1 member · Salmiya");

    const pub = (await outsider.c.post(`/api/share/group/${group.id}`)).json() as ShareLinkDTO;
    expect(pub.grantsJoin).toBe(false);
    expect(pub.code).not.toBe(member.code);
    expect(((await h.app.inject({ method: "GET", url: `/api/invites/${pub.code}` })).json() as InviteDTO).path).toBe(`/play/groups/${group.id}`);

    await org.c.post(`/api/groups/${group.id}/invite/regenerate`);
    expect((await h.app.inject({ method: "GET", url: `/api/invites/${member.code}` })).statusCode).toBe(404);
    expect((await h.app.inject({ method: "GET", url: `/api/invites/${pub.code}` })).statusCode).toBe(200);
    const fresh = (await org.c.post(`/api/share/group/${group.id}`)).json() as ShareLinkDTO;
    expect(fresh.code).not.toBe(member.code);
  });
});
