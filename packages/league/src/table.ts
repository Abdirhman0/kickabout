// Generic league helpers shared by the mock league and group leagues: round-robin fixtures and the points table.

export type TableTeam = { id: string; name: string };
export type Result = { homeTeamId: string; awayTeamId: string; homeScore: number; awayScore: number };
export type TableRow<T extends TableTeam> = {
  team: T;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  /** last five results, oldest first */
  form: ("W" | "D" | "L")[];
};

/**
 * Points table: win 3 / draw 1 / loss 0 (configurable); tie-break goal difference, goals for, name. Results are taken
 * in the given order (for "form"). Results with unknown teams are ignored.
 */
export function computeTable<T extends TableTeam>(teams: T[], results: Result[], points = { win: 3, draw: 1 }): TableRow<T>[] {
  const rows = new Map(teams.map((t) => [t.id, { team: t, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDiff: 0, points: 0, form: [] as ("W" | "D" | "L")[] }]));
  for (const m of results) {
    const h = rows.get(m.homeTeamId);
    const a = rows.get(m.awayTeamId);
    if (!h || !a) continue;
    const hs = m.homeScore;
    const as = m.awayScore;
    h.played++;
    a.played++;
    h.goalsFor += hs;
    h.goalsAgainst += as;
    a.goalsFor += as;
    a.goalsAgainst += hs;
    if (hs > as) {
      h.won++; a.lost++; h.points += points.win; h.form.push("W"); a.form.push("L");
    } else if (hs < as) {
      a.won++; h.lost++; a.points += points.win; a.form.push("W"); h.form.push("L");
    } else {
      h.drawn++; a.drawn++; h.points += points.draw; a.points += points.draw; h.form.push("D"); a.form.push("D");
    }
  }
  return [...rows.values()]
    .map((r) => ({ ...r, goalDiff: r.goalsFor - r.goalsAgainst, form: r.form.slice(-5) }))
    .sort((x, y) => y.points - x.points || y.goalDiff - x.goalDiff || y.goalsFor - x.goalsFor || x.team.name.localeCompare(y.team.name));
}

export type Pairing = { round: number; homeTeamId: string; awayTeamId: string };

/**
 * Round robin (circle method): every team meets every other team once (twice with `double`, home and away swapped in
 * the second half). With an odd number of teams one team rests each round. Home/away alternates fairly.
 */
export function roundRobin(teamIds: string[], double = false): Pairing[] {
  if (teamIds.length < 2) return [];
  const ids: (string | null)[] = [...teamIds];
  if (ids.length % 2) ids.push(null); // bye
  const n = ids.length;
  const rounds = n - 1;
  const out: Pairing[] = [];
  let rot = ids.slice(1);
  for (let r = 0; r < rounds; r++) {
    const line = [ids[0]!, ...rot];
    for (let i = 0; i < n / 2; i++) {
      const a = line[i];
      const b = line[n - 1 - i];
      if (!a || !b) continue;
      // alternate home/away: the fixed team swaps every round, the others by position
      const swap = i === 0 ? r % 2 === 1 : i % 2 === 1;
      out.push({ round: r + 1, homeTeamId: swap ? b : a, awayTeamId: swap ? a : b });
    }
    rot = [rot[rot.length - 1]!, ...rot.slice(0, -1)];
  }
  if (double) {
    const first = out.length;
    for (let i = 0; i < first; i++) out.push({ round: out[i]!.round + rounds, homeTeamId: out[i]!.awayTeamId, awayTeamId: out[i]!.homeTeamId });
  }
  return out;
}
