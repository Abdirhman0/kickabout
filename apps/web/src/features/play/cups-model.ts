// World Cup-style tournament model (4, 6, or 8 teams: Group Stage → Semi-Finals → 3rd Place & Final → Champion).
// Persisted in localStorage so any team can create, score, and track a cup instantly.

export type CupSize = 4 | 6 | 8;
export type CupStage = "group" | "semi" | "third" | "final";
export type MatchForm = "W" | "D" | "L";
export type QualificationStatus = "Q" | "E" | null;

export type CupTeam = {
  id: string;
  name: string;
  code: string;
  seed: number;
  group: "A" | "B";
};

export type CupMatch = {
  id: string;
  stage: CupStage;
  group?: "A" | "B";
  round: number; // 1..3 for group stage, 4 for semis, 5 for 3rd place & final
  label?: string; // e.g. "SF1", "SF2", "3RD", "F"
  homeId: string | null;
  awayId: string | null;
  homePlaceholder?: string; // e.g. "A1", "L SF1"
  awayPlaceholder?: string; // e.g. "B2", "L SF2"
  homeGoals: number | null;
  awayGoals: number | null;
  homePens?: number | null;
  awayPens?: number | null;
  kickoffLabel?: string;
};

export type Cup = {
  id: string;
  name: string;
  size: CupSize;
  createdAt: string;
  teams: CupTeam[];
  matches: CupMatch[];
};

export type StandingRow = {
  team: CupTeam;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  pts: number;
  form: MatchForm[];
  status: QualificationStatus;
};

export type CupStageInfo = {
  current: "groups" | "semis" | "finals" | "complete";
  groupDone: number;
  groupTotal: number;
  knockoutStarted: boolean;
};

export const STORAGE_KEY = "ka.cups.v2";

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function shortCode(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0]![0]! + words[1]![0]! + (words[2]?.[0] ?? words[1]![1] ?? "")).toUpperCase().slice(0, 3);
  }
  return name.trim().slice(0, 3).toUpperCase() || "TM";
}

function roundRobin(teams: CupTeam[], group: "A" | "B", cupId: string): CupMatch[] {
  if (teams.length === 3) {
    const [t0, t1, t2] = teams;
    if (!t0 || !t1 || !t2) return [];
    // 3-team round-robin: 3 matchdays where 1 team rests per round
    const pairs: [number, CupTeam, CupTeam][] = [
      [1, t0, t1],
      [2, t0, t2],
      [3, t1, t2],
    ];
    return pairs.map(([round, home, away], idx) => ({
      id: `${cupId}-${group}-r${round}-${idx}`,
      stage: "group",
      group,
      round,
      homeId: home.id,
      awayId: away.id,
      homeGoals: null,
      awayGoals: null,
      homePens: null,
      awayPens: null,
    }));
  }

  // 4-team classic 3-round schedule (World Cup order)
  const [t0, t1, t2, t3] = teams;
  if (!t0 || !t1 || !t2 || !t3) return [];
  const pairs: [number, CupTeam, CupTeam][] = [
    [1, t0, t1],
    [1, t2, t3],
    [2, t0, t2],
    [2, t1, t3],
    [3, t0, t3],
    [3, t1, t2],
  ];
  return pairs.map(([round, home, away], idx) => ({
    id: `${cupId}-${group}-r${round}-${idx}`,
    stage: "group",
    group,
    round,
    homeId: home.id,
    awayId: away.id,
    homeGoals: null,
    awayGoals: null,
    homePens: null,
    awayPens: null,
  }));
}

export function createCup(name: string, teamNames: string[], size: CupSize): Cup {
  const clean = teamNames.map((n, i) => n.trim() || `Team ${i + 1}`).slice(0, size);
  while (clean.length < size) clean.push(`Team ${clean.length + 1}`);
  const id = `cup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const splitIdx = size === 8 ? 4 : size === 6 ? 3 : 4;
  const teams: CupTeam[] = clean.map((n, i) => ({
    id: `${id}-t${i}`,
    name: n,
    code: shortCode(n),
    seed: hashSeed(`${id}:${n}:${i}`),
    group: size !== 4 && i >= splitIdx ? "B" : "A",
  }));

  const groupA = teams.filter((t) => t.group === "A");
  const groupB = teams.filter((t) => t.group === "B");
  const matches: CupMatch[] = [...roundRobin(groupA, "A", id)];

  if (size === 6 || size === 8) {
    matches.push(...roundRobin(groupB, "B", id));
    matches.push(
      {
        id: `${id}-sf1`,
        stage: "semi",
        round: 4,
        label: "SF1",
        homeId: null,
        awayId: null,
        homePlaceholder: "A1",
        awayPlaceholder: "B2",
        homeGoals: null,
        awayGoals: null,
        homePens: null,
        awayPens: null,
      },
      {
        id: `${id}-sf2`,
        stage: "semi",
        round: 4,
        label: "SF2",
        homeId: null,
        awayId: null,
        homePlaceholder: "B1",
        awayPlaceholder: "A2",
        homeGoals: null,
        awayGoals: null,
        homePens: null,
        awayPens: null,
      },
      {
        id: `${id}-third`,
        stage: "third",
        round: 5,
        label: "3RD",
        homeId: null,
        awayId: null,
        homePlaceholder: "L SF1",
        awayPlaceholder: "L SF2",
        homeGoals: null,
        awayGoals: null,
        homePens: null,
        awayPens: null,
      },
      {
        id: `${id}-final`,
        stage: "final",
        round: 5,
        label: "F",
        homeId: null,
        awayId: null,
        homePlaceholder: "W SF1",
        awayPlaceholder: "W SF2",
        homeGoals: null,
        awayGoals: null,
        homePens: null,
        awayPens: null,
      },
    );
  } else {
    matches.push({
      id: `${id}-final`,
      stage: "final",
      round: 5,
      label: "F",
      homeId: null,
      awayId: null,
      homePlaceholder: "A1",
      awayPlaceholder: "A2",
      homeGoals: null,
      awayGoals: null,
      homePens: null,
      awayPens: null,
    });
  }

  return syncKnockout({ id, name: name.trim() || "Kickabout Cup", size, createdAt: new Date().toISOString(), teams, matches });
}

type MiniStats = { pts: number; gd: number; gf: number };

function computeMiniTable(teamIds: Set<string>, playedMatches: CupMatch[]): Map<string, MiniStats> {
  const map = new Map<string, MiniStats>();
  for (const id of teamIds) map.set(id, { pts: 0, gd: 0, gf: 0 });
  for (const m of playedMatches) {
    if (!m.homeId || !m.awayId || m.homeGoals === null || m.awayGoals === null) continue;
    if (!teamIds.has(m.homeId) || !teamIds.has(m.awayId)) continue;
    const h = map.get(m.homeId)!;
    const a = map.get(m.awayId)!;
    h.gf += m.homeGoals;
    a.gf += m.awayGoals;
    h.gd += m.homeGoals - m.awayGoals;
    a.gd += m.awayGoals - m.homeGoals;
    if (m.homeGoals > m.awayGoals) h.pts += 3;
    else if (m.homeGoals < m.awayGoals) a.pts += 3;
    else {
      h.pts += 1;
      a.pts += 1;
    }
  }
  return map;
}

function compareHeadToHead(xId: string, yId: string, playedMatches: CupMatch[]): number {
  const direct = playedMatches.filter(
    (m) => (m.homeId === xId && m.awayId === yId) || (m.homeId === yId && m.awayId === xId),
  );
  if (direct.length === 0) return 0;
  let xPts = 0;
  let yPts = 0;
  let xGd = 0;
  let yGd = 0;
  for (const m of direct) {
    if (m.homeGoals === null || m.awayGoals === null) continue;
    const xg = m.homeId === xId ? m.homeGoals : m.awayGoals;
    const yg = m.homeId === xId ? m.awayGoals : m.homeGoals;
    xGd += xg - yg;
    yGd += yg - xg;
    if (xg > yg) xPts += 3;
    else if (yg > xg) yPts += 3;
  }
  return yPts - xPts || yGd - xGd;
}

function sortStandingsRows(list: StandingRow[], playedMatches: CupMatch[]): StandingRow[] {
  // Group by (pts, gd, gf) so Head-to-Head mini-table resolves 2-way and multi-way ties deterministically.
  const buckets = new Map<string, StandingRow[]>();
  for (const row of list) {
    const key = `${row.pts}:${row.gd}:${row.gf}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row);
    else buckets.set(key, [row]);
  }

  const miniStatsById = new Map<string, MiniStats>();
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const ids = new Set(bucket.map((r) => r.team.id));
    const mini = computeMiniTable(ids, playedMatches);
    for (const [id, st] of mini) miniStatsById.set(id, st);
  }

  const subKey = (r: StandingRow): string => {
    const m = miniStatsById.get(r.team.id);
    return `${r.pts}:${r.gd}:${r.gf}:${m?.pts ?? 0}:${m?.gd ?? 0}:${m?.gf ?? 0}`;
  };
  const subBucketCount = new Map<string, number>();
  for (const row of list) {
    const k = subKey(row);
    subBucketCount.set(k, (subBucketCount.get(k) ?? 0) + 1);
  }

  return [...list].sort((x, y) => {
    const primary = y.pts - x.pts || y.gd - x.gd || y.gf - x.gf;
    if (primary !== 0) return primary;
    const mx = miniStatsById.get(x.team.id);
    const my = miniStatsById.get(y.team.id);
    if (mx && my) {
      const miniCmp = my.pts - mx.pts || my.gd - mx.gd || my.gf - mx.gf;
      if (miniCmp !== 0) return miniCmp;
    }
    // Pairwise H2H is only transitive when exactly 2 teams remain tied; 3+ tied teams fall through to deterministic name order.
    if (subBucketCount.get(subKey(x)) === 2) {
      const h2h = compareHeadToHead(x.team.id, y.team.id, playedMatches);
      if (h2h !== 0) return h2h;
    }
    return x.team.name.localeCompare(y.team.name);
  });
}

function computeQualificationStatuses(sortedRows: StandingRow[], groupMatches: CupMatch[]): Map<string, QualificationStatus> {
  const result = new Map<string, QualificationStatus>();
  if (sortedRows.length <= 2) {
    for (const r of sortedRows) result.set(r.team.id, "Q");
    return result;
  }

  const played = groupMatches.filter((m) => m.homeGoals !== null && m.awayGoals !== null && m.homeId && m.awayId);
  const unplayed = groupMatches.filter((m) => (m.homeGoals === null || m.awayGoals === null) && m.homeId && m.awayId);

  // Completed group: top 2 in final sorted order are Q, rest are E.
  if (unplayed.length === 0 && played.length > 0) {
    for (let i = 0; i < sortedRows.length; i++) {
      result.set(sortedRows[i]!.team.id, i < 2 ? "Q" : "E");
    }
    return result;
  }

  // If no matches have been played at all yet, nobody is Q or E.
  if (played.length === 0 && unplayed.length > 0) {
    for (const r of sortedRows) result.set(r.team.id, null);
    return result;
  }

  const n = sortedRows.length;
  const canMakeTop2 = new Map<string, boolean>(sortedRows.map((r) => [r.team.id, false]));
  const canMissTop2 = new Map<string, boolean>(sortedRows.map((r) => [r.team.id, false]));

  const k = unplayed.length;
  const totalOutcomes = 3 ** k;

  for (let mask = 0; mask < totalOutcomes; mask++) {
    const ptsById = new Map<string, number>(sortedRows.map((r) => [r.team.id, r.pts]));

    let rem = mask;
    for (let i = 0; i < k; i++) {
      const outcome = rem % 3; // 0 = home win, 1 = draw, 2 = away win
      rem = Math.floor(rem / 3);
      const m = unplayed[i]!;
      const hId = m.homeId!;
      const aId = m.awayId!;
      if (outcome === 0) {
        ptsById.set(hId, (ptsById.get(hId) ?? 0) + 3);
      } else if (outcome === 1) {
        ptsById.set(hId, (ptsById.get(hId) ?? 0) + 1);
        ptsById.set(aId, (ptsById.get(aId) ?? 0) + 1);
      } else {
        ptsById.set(aId, (ptsById.get(aId) ?? 0) + 3);
      }
    }

    for (const r of sortedRows) {
      const tId = r.team.id;
      const tPts = ptsById.get(tId) ?? 0;
      let strictlyAheadCount = 0;
      let strictlyBehindCount = 0;
      for (const other of sortedRows) {
        if (other.team.id === tId) continue;
        const oPts = ptsById.get(other.team.id) ?? 0;
        if (oPts > tPts) strictlyAheadCount++;
        else if (tPts > oPts) strictlyBehindCount++;
      }
      if (strictlyAheadCount < 2) canMakeTop2.set(tId, true);
      if (strictlyBehindCount < n - 2) canMissTop2.set(tId, true);
    }
  }

  for (const r of sortedRows) {
    const id = r.team.id;
    if (!canMissTop2.get(id)) result.set(id, "Q");
    else if (!canMakeTop2.get(id)) result.set(id, "E");
    else result.set(id, null);
  }
  return result;
}

export function computeStandings(cup: Cup, group: "A" | "B"): StandingRow[] {
  const rows = new Map<string, StandingRow>();
  for (const team of cup.teams) {
    if (team.group === group) {
      rows.set(team.id, { team, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, pts: 0, form: [], status: null });
    }
  }

  const groupMatches = cup.matches
    .filter((m) => m.stage === "group" && m.group === group)
    .sort((a, b) => a.round - b.round);

  const playedMatches: CupMatch[] = [];
  for (const m of groupMatches) {
    if (m.homeGoals === null || m.awayGoals === null || !m.homeId || !m.awayId) continue;
    const h = rows.get(m.homeId);
    const a = rows.get(m.awayId);
    if (!h || !a) continue;
    playedMatches.push(m);
    h.played++;
    a.played++;
    h.gf += m.homeGoals;
    h.ga += m.awayGoals;
    a.gf += m.awayGoals;
    a.ga += m.homeGoals;
    if (m.homeGoals > m.awayGoals) {
      h.won++;
      h.pts += 3;
      a.lost++;
      h.form.push("W");
      a.form.push("L");
    } else if (m.homeGoals < m.awayGoals) {
      a.won++;
      a.pts += 3;
      h.lost++;
      a.form.push("W");
      h.form.push("L");
    } else {
      h.drawn++;
      a.drawn++;
      h.pts += 1;
      a.pts += 1;
      h.form.push("D");
      a.form.push("D");
    }
  }

  const list = [...rows.values()];
  for (const r of list) r.gd = r.gf - r.ga;

  const sorted = sortStandingsRows(list, playedMatches);
  const statuses = computeQualificationStatuses(sorted, groupMatches);
  for (const r of sorted) r.status = statuses.get(r.team.id) ?? null;

  return sorted;
}

export function groupFinished(cup: Cup, group: "A" | "B"): boolean {
  const gm = cup.matches.filter((m) => m.stage === "group" && m.group === group);
  return gm.length > 0 && gm.every((m) => m.homeGoals !== null && m.awayGoals !== null);
}

export function matchWinner(m: CupMatch): string | null {
  if (!m.homeId || !m.awayId || m.homeGoals === null || m.awayGoals === null) return null;
  if (m.homeGoals > m.awayGoals) return m.homeId;
  if (m.awayGoals > m.homeGoals) return m.awayId;
  if (m.stage !== "group") {
    const hp = m.homePens ?? null;
    const ap = m.awayPens ?? null;
    if (hp !== null && ap !== null && hp !== ap) {
      return hp > ap ? m.homeId : m.awayId;
    }
  }
  return null;
}

export function matchLoser(m: CupMatch): string | null {
  if (m.stage === "group") return null;
  const winnerId = matchWinner(m);
  if (!winnerId || !m.homeId || !m.awayId) return null;
  return winnerId === m.homeId ? m.awayId : m.homeId;
}

function assignMatchTeams(m: CupMatch, nextH: string | null, nextA: string | null): void {
  if (m.homeId === nextH && m.awayId === nextA) return;
  const hadBoth = m.homeId !== null && m.awayId !== null;
  m.homeId = nextH;
  m.awayId = nextA;
  if (!nextH || !nextA || hadBoth) {
    m.homeGoals = null;
    m.awayGoals = null;
    m.homePens = null;
    m.awayPens = null;
  }
}

/** Propagates top-2 qualifiers from completed groups into Semi-Finals, 3rd Place, and Final. */
export function syncKnockout(cup: Cup): Cup {
  const hasGroupB = cup.size === 6 || cup.size === 8;
  const aDone = groupFinished(cup, "A");
  const bDone = hasGroupB ? groupFinished(cup, "B") : true;
  const aTable = computeStandings(cup, "A");
  const bTable = hasGroupB ? computeStandings(cup, "B") : [];

  const matches = cup.matches.map((m) => ({ ...m }));
  if (hasGroupB) {
    const sf1 = matches.find((m) => m.stage === "semi" && m.label === "SF1");
    const sf2 = matches.find((m) => m.stage === "semi" && m.label === "SF2");
    const third = matches.find((m) => m.stage === "third");
    const fin = matches.find((m) => m.stage === "final");

    if (sf1) assignMatchTeams(sf1, aDone ? (aTable[0]?.team.id ?? null) : null, bDone ? (bTable[1]?.team.id ?? null) : null);
    if (sf2) assignMatchTeams(sf2, bDone ? (bTable[0]?.team.id ?? null) : null, aDone ? (aTable[1]?.team.id ?? null) : null);

    if (third) {
      const l1 = sf1 ? matchLoser(sf1) : null;
      const l2 = sf2 ? matchLoser(sf2) : null;
      assignMatchTeams(third, l1, l2);
    }
    if (fin) {
      const w1 = sf1 ? matchWinner(sf1) : null;
      const w2 = sf2 ? matchWinner(sf2) : null;
      assignMatchTeams(fin, w1, w2);
    }
  } else {
    const fin = matches.find((m) => m.stage === "final");
    if (fin) {
      assignMatchTeams(fin, aDone ? (aTable[0]?.team.id ?? null) : null, aDone ? (aTable[1]?.team.id ?? null) : null);
    }
  }
  return { ...cup, matches };
}

function isValidScore(v: number | null, max: number): boolean {
  return v === null || (Number.isInteger(v) && v >= 0 && v <= max);
}

export function setMatchScore(
  cup: Cup,
  matchId: string,
  homeGoals: number | null,
  awayGoals: number | null,
  homePens: number | null = null,
  awayPens: number | null = null,
): Cup {
  if (
    !isValidScore(homeGoals, 20) ||
    !isValidScore(awayGoals, 20) ||
    !isValidScore(homePens, 30) ||
    !isValidScore(awayPens, 30)
  ) {
    return cup;
  }
  const matches = cup.matches.map((m) => {
    if (m.id !== matchId) return m;
    const isKnockoutTie = m.stage !== "group" && homeGoals !== null && awayGoals !== null && homeGoals === awayGoals;
    return {
      ...m,
      homeGoals,
      awayGoals,
      homePens: isKnockoutTie ? homePens : null,
      awayPens: isKnockoutTie ? awayPens : null,
    };
  });
  return syncKnockout({ ...cup, matches });
}

export function cupChampion(cup: Cup): CupTeam | null {
  const fin = cup.matches.find((m) => m.stage === "final");
  const winnerId = fin ? matchWinner(fin) : null;
  return winnerId ? (cup.teams.find((t) => t.id === winnerId) ?? null) : null;
}

export function cupStage(cup: Cup): CupStageInfo {
  const groupMatches = cup.matches.filter((m) => m.stage === "group");
  const groupTotal = groupMatches.length;
  const groupDone = groupMatches.filter((m) => m.homeGoals !== null && m.awayGoals !== null).length;
  const knockoutMatches = cup.matches.filter((m) => m.stage !== "group");
  const knockoutStarted = knockoutMatches.some((m) => m.homeGoals !== null || m.awayGoals !== null);

  if (cupChampion(cup)) {
    return { current: "complete", groupDone, groupTotal, knockoutStarted };
  }
  if (groupDone < groupTotal) {
    return { current: "groups", groupDone, groupTotal, knockoutStarted };
  }
  if (cup.size === 4) {
    return { current: "finals", groupDone, groupTotal, knockoutStarted };
  }
  const semis = cup.matches.filter((m) => m.stage === "semi");
  const semisDone = semis.length > 0 && semis.every((m) => matchWinner(m) !== null);
  return {
    current: semisDone ? "finals" : "semis",
    groupDone,
    groupTotal,
    knockoutStarted,
  };
}

export function nextMatchForTeam(cup: Cup, teamId: string): CupMatch | null {
  return (
    cup.matches.find((m) => {
      if (m.homeId !== teamId && m.awayId !== teamId) return false;
      if (m.stage === "group") return m.homeGoals === null || m.awayGoals === null;
      return matchWinner(m) === null;
    }) ?? null
  );
}

export function createDemoCup(): Cup {
  let cup = createCup(
    "Salmiya Night Cup",
    ["Salmiya United", "Hawalli Rovers", "Jabriya FC", "Marina Beach 5s", "Bayan Athletic", "Mishref City", "Kuwait Old Boys", "Shaab Strikers"],
    8,
  );

  const cid = cup.id;
  const kickoffById: Record<string, string> = {
    [`${cid}-A-r1-0`]: "Fri 19:00 · Pitch 1",
    [`${cid}-A-r1-1`]: "Fri 19:00 · Pitch 2",
    [`${cid}-B-r1-0`]: "Fri 20:00 · Pitch 1",
    [`${cid}-B-r1-1`]: "Fri 20:00 · Pitch 2",
    [`${cid}-A-r2-2`]: "Sat 19:00 · Pitch 1",
    [`${cid}-A-r2-3`]: "Sat 19:00 · Pitch 2",
    [`${cid}-B-r2-2`]: "Sat 20:00 · Pitch 1",
    [`${cid}-B-r2-3`]: "Sat 20:00 · Pitch 2",
    [`${cid}-A-r3-4`]: "Mon 19:30 · Pitch 1",
    [`${cid}-A-r3-5`]: "Mon 19:30 · Pitch 2",
    [`${cid}-B-r3-4`]: "Mon 20:30 · Pitch 1",
    [`${cid}-B-r3-5`]: "Mon 20:30 · Pitch 2",
  };
  cup = {
    ...cup,
    matches: cup.matches.map((m) => ({
      ...m,
      kickoffLabel:
        kickoffById[m.id] ??
        (m.label === "SF1"
          ? "Thu 19:30 · Pitch 1"
          : m.label === "SF2"
            ? "Thu 20:30 · Pitch 1"
            : m.label === "3RD"
              ? "Fri 19:00 · Pitch 2"
              : m.label === "F"
                ? "Fri 20:30 · Pitch 1"
                : m.kickoffLabel),
    })),
  };

  // Pre-score Round 1 + partial Round 2 so the leaderboard, form dots & upcoming matchups look alive immediately
  const scores: [string, number, number][] = [
    [`${cid}-A-r1-0`, 3, 1],
    [`${cid}-A-r1-1`, 2, 2],
    [`${cid}-B-r1-0`, 4, 2],
    [`${cid}-B-r1-1`, 1, 0],
    [`${cid}-A-r2-2`, 2, 1],
    [`${cid}-B-r2-2`, 1, 1],
  ];
  for (const [id, h, a] of scores) cup = setMatchScore(cup, id, h, a);
  return cup;
}

function isValidCup(c: unknown): c is Cup {
  if (!c || typeof c !== "object") return false;
  const obj = c as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.length > 0 &&
    typeof obj.name === "string" &&
    (obj.size === 4 || obj.size === 6 || obj.size === 8) &&
    Array.isArray(obj.teams) &&
    Array.isArray(obj.matches)
  );
}

export function loadCups(): Cup[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(isValidCup)) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  const demo = [createDemoCup()];
  saveCups(demo);
  return demo;
}

export function saveCups(cups: Cup[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cups));
  } catch {
    // ignore storage errors
  }
}
