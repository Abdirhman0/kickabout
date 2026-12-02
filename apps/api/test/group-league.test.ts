// Group → league: organizer-only setup, teams from members, round-robin fixtures, results with scorers, the table and
// top scorers; visibility for members / public groups.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GroupLeagueDTO } from "@pw/contracts";
import { createHarness, type Harness } from "./harness.ts";
import { BEACH, registerUser, type U } from "./people.ts";

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ redisDb: 7 });
});
afterAll(async () => {
  await h?.close();
});

async function groupWith(n: number, visibility: "public" | "invite_only" = "public") {
  const org = await registerUser(h.app, { displayName: "Org" });
  await org.c.patch("/api/me", { home: BEACH, homeLabel: "Salmiya" });
  const group = (await org.c.post("/api/groups", { name: `League ${Date.now()}`, visibility })).json() as { id: string };
  const members: U[] = [];
  for (let i = 0; i < n; i++) {
    const u = await registerUser(h.app, { displayName: `Player ${i + 1}` });
    await org.c.post(`/api/groups/${group.id}/members`, { userId: u.me.id });
    members.push(u);
  }
  return { org, group, members };
}

describe("group league", () => {
  it("organizer creates it; members can't; one per group", async () => {
    const { org, group, members } = await groupWith(2);
    const empty = (await members[0]!.c.get(`/api/groups/${group.id}/league`)).json() as GroupLeagueDTO;
    expect(empty).toMatchObject({ league: null, canManage: false });
    expect((await members[0]!.c.post(`/api/groups/${group.id}/league`, { name: "Members Cup" })).json().error.code).toBe("NOT_ORGANIZER");
    const created = await org.c.post(`/api/groups/${group.id}/league`, { name: "Beach League" });
    expect(created.statusCode).toBe(201);
    expect((created.json() as GroupLeagueDTO).league).toMatchObject({ name: "Beach League", status: "setup", doubleRound: false });
    expect((created.json() as GroupLeagueDTO).unassigned).toHaveLength(3);
    expect((await org.c.post(`/api/groups/${group.id}/league`, { name: "Again" })).json().error.code).toBe("CONFLICT");
  });

  it("teams from members, fixtures, results with scorers → table and top scorers", async () => {
    const { org, group, members } = await groupWith(5);
    await org.c.post(`/api/groups/${group.id}/league`, { name: "Winter League" });
    // a non-member can't be put on a team
    const outsider = await registerUser(h.app);
    let d = (await org.c.post(`/api/groups/${group.id}/league/teams/auto`, { teams: 3 })).json() as GroupLeagueDTO;
    expect(d.teams).toHaveLength(3);
    expect(d.teams.map((t) => t.members.length).sort()).toEqual([2, 2, 2]);
    expect(d.unassigned).toHaveLength(0);
    const [A, B, C] = d.teams as [GroupLeagueDTO["teams"][number], GroupLeagueDTO["teams"][number], GroupLeagueDTO["teams"][number]];
    expect((await org.c.put(`/api/groups/${group.id}/league/teams/${A.id}/members`, { userIds: [outsider.me.id] })).json().error.code).toBe("VALIDATION");
    // rename + move a player from B to A
    const mover = B.members[0]!.userId;
    d = (await org.c.put(`/api/groups/${group.id}/league/teams/${A.id}/members`, { userIds: [...A.members.map((m) => m.userId), mover] })).json() as GroupLeagueDTO;
    expect(d.teams.find((t) => t.id === A.id)!.members).toHaveLength(3);
    expect(d.teams.find((t) => t.id === B.id)!.members).toHaveLength(1);
    await org.c.patch(`/api/groups/${group.id}/league/teams/${A.id}`, { name: "Sharks" });

    // members can't generate; organizer can
    expect((await members[0]!.c.post(`/api/groups/${group.id}/league/fixtures`)).json().error.code).toBe("NOT_ORGANIZER");
    d = (await org.c.post(`/api/groups/${group.id}/league/fixtures`)).json() as GroupLeagueDTO;
    expect(d.league!.status).toBe("active");
    expect(d.fixtures).toHaveLength(3);
    expect(new Set(d.fixtures.map((f) => f.round)).size).toBe(3); // 3 teams → one rests each round
    // teams are fixed now
    expect((await org.c.post(`/api/groups/${group.id}/league/teams`, { name: "Late FC" })).json().error.code).toBe("INVALID_STATE");

    const fx = (x: string, y: string) => d.fixtures.find((f) => (f.homeTeamId === x && f.awayTeamId === y) || (f.homeTeamId === y && f.awayTeamId === x))!;
    const aSquad = d.teams.find((t) => t.id === A.id)!.members.map((m) => m.userId);
    const cSquad = d.teams.find((t) => t.id === C.id)!.members.map((m) => m.userId);
    const ab = fx(A.id, B.id);
    const aHome = ab.homeTeamId === A.id;
    // A beats B 3–1 (scorers: a0 ×2, a1 ×1); validation first
    const res = (hg: number, ag: number, scorers: { userId: string; goals: number }[]) =>
      org.c.put(`/api/groups/${group.id}/league/fixtures/${ab.id}/result`, aHome ? { homeGoals: hg, awayGoals: ag, scorers } : { homeGoals: ag, awayGoals: hg, scorers });
    expect((await res(1, 0, [{ userId: aSquad[0]!, goals: 2 }])).json().error.code).toBe("VALIDATION"); // more than A scored
    expect((await res(1, 0, [{ userId: cSquad[0]!, goals: 1 }])).json().error.code).toBe("VALIDATION"); // C doesn't play
    expect((await members[0]!.c.put(`/api/groups/${group.id}/league/fixtures/${ab.id}/result`, { homeGoals: 1, awayGoals: 0 })).json().error.code).toBe("NOT_ORGANIZER");
    d = (await res(3, 1, [{ userId: aSquad[0]!, goals: 2 }, { userId: aSquad[1]!, goals: 1 }])).json() as GroupLeagueDTO;
    // B v C 2–2
    const bc = fx(B.id, C.id);
    d = (await org.c.put(`/api/groups/${group.id}/league/fixtures/${bc.id}/result`, { homeGoals: 2, awayGoals: 2, scorers: [{ userId: cSquad[0]!, goals: 2 }] })).json() as GroupLeagueDTO;

    const row = (id: string) => d.table.find((r) => r.teamId === id)!;
    expect(d.table[0]!.teamId).toBe(A.id);
    expect(row(A.id)).toMatchObject({ played: 1, won: 1, drawn: 0, lost: 0, goalsFor: 3, goalsAgainst: 1, goalDiff: 2, points: 3 });
    expect(row(B.id)).toMatchObject({ played: 2, won: 0, drawn: 1, lost: 1, goalsFor: 3, goalsAgainst: 5, goalDiff: -2, points: 1 });
    expect(row(C.id)).toMatchObject({ played: 1, drawn: 1, points: 1, goalsFor: 2, goalsAgainst: 2 });
    expect(d.topScorers.slice(0, 2).map((s) => s.goals)).toEqual([2, 2]);
    expect(d.topScorers.map((s) => s.userId)).toContain(aSquad[1]);
    expect(d.fixtures.find((f) => f.id === ab.id)!.scorers).toHaveLength(2);

    // regenerating fixtures after results is refused; clearing a result removes its scorers
    expect((await org.c.post(`/api/groups/${group.id}/league/fixtures`)).json().error.code).toBe("INVALID_STATE");
    d = (await org.c.del(`/api/groups/${group.id}/league/fixtures/${ab.id}/result`)).json() as GroupLeagueDTO;
    expect(d.table.find((r) => r.teamId === A.id)!.played).toBe(0);
    expect(d.topScorers.map((s) => s.userId)).not.toContain(aSquad[1]);

    // members see everything read-only
    const seen = (await members[2]!.c.get(`/api/groups/${group.id}/league`)).json() as GroupLeagueDTO;
    expect(seen).toMatchObject({ canManage: false });
    expect(seen.table).toHaveLength(3);

    // finish → no more results
    await org.c.patch(`/api/groups/${group.id}/league`, { status: "finished" });
    expect((await org.c.put(`/api/groups/${group.id}/league/fixtures/${ab.id}/result`, { homeGoals: 1, awayGoals: 0 })).json().error.code).toBe("INVALID_STATE");
  });

  it("double round robin; invite-only groups hide the league from outsiders; delete", async () => {
    const { org, group } = await groupWith(3, "invite_only");
    await org.c.post(`/api/groups/${group.id}/league`, { name: "Home & Away", doubleRound: true });
    await org.c.post(`/api/groups/${group.id}/league/teams`, { name: "Reds" });
    await org.c.post(`/api/groups/${group.id}/league/teams`, { name: "Blues" });
    const d = (await org.c.post(`/api/groups/${group.id}/league/fixtures`)).json() as GroupLeagueDTO;
    expect(d.fixtures).toHaveLength(2);
    expect(d.fixtures[0]!.homeTeamId).toBe(d.fixtures[1]!.awayTeamId);
    const outsider = await registerUser(h.app);
    expect((await outsider.c.get(`/api/groups/${group.id}/league`)).statusCode).toBe(404);
    expect(((await org.c.del(`/api/groups/${group.id}/league`)).json() as GroupLeagueDTO).league).toBeNull();
  });
});
