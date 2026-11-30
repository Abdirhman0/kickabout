// Pure World Cup-style tournament model (4 or 8 teams: Group Stage → Knockout Bracket → Champion).
// Persisted in localStorage so any team can create, score, and track a cup instantly.

export type CupTeam = {
  id: string;
  name: string;
  code: string;
  seed: number;
  group: "A" | "B";
};

export type CupMatch = {
  id: string;
  stage: "group" | "semi" | "final";
  group?: "A" | "B";
  round: number; // 1..3 for group stage, 4 for semis, 5 for final
  label?: string; // e.g. "SF1", "SF2", "F"
  homeId: string | null;
  awayId: string | null;
  homePlaceholder?: string; // e.g. "A1"
  awayPlaceholder?: string; // e.g. "B2"
  homeGoals: number | null;
  awayGoals: number | null;
};

export type Cup = {
  id: string;
  name: string;
  size: 4 | 8;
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
};

const STORAGE_KEY = "ka.cups.v1";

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
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]! + (words[2]?.[0] ?? words[1]![1] ?? "")).toUpperCase().slice(0, 3);
  return name.trim().slice(0, 3).toUpperCase() || "TM";
}

function roundRobin(teams: CupTeam[], group: "A" | "B"): CupMatch[] {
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
    id: `${group}-r${round}-${idx}`,
    stage: "group",
    group,
    round,
    homeId: home.id,
    awayId: away.id,
    homeGoals: null,
    awayGoals: null,
  }));
}

export function createCup(name: string, teamNames: string[], size: 4 | 8): Cup {
  const clean = teamNames.map((n, i) => n.trim() || `Team ${i + 1}`).slice(0, size);
  while (clean.length < size) clean.push(`Team ${clean.length + 1}`);
  const id = `cup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const teams: CupTeam[] = clean.map((n, i) => ({
    id: `${id}-t${i}`,
    name: n,
    code: shortCode(n),
    seed: hashSeed(`${id}:${n}:${i}`),
    group: size === 8 && i >= 4 ? "B" : "A",
  }));

  const groupA = teams.filter((t) => t.group === "A");
  const groupB = teams.filter((t) => t.group === "B");
  const matches: CupMatch[] = [...roundRobin(groupA, "A")];

  if (size === 8) {
    matches.push(...roundRobin(groupB, "B"));
    matches.push(
      { id: `${id}-sf1`, stage: "semi", round: 4, label: "SF1", homeId: null, awayId: null, homePlaceholder: "A1", awayPlaceholder: "B2", homeGoals: null, awayGoals: null },
      { id: `${id}-sf2`, stage: "semi", round: 4, label: "SF2", homeId: null, awayId: null, homePlaceholder: "B1", awayPlaceholder: "A2", homeGoals: null, awayGoals: null },
      { id: `${id}-final`, stage: "final", round: 5, label: "F", homeId: null, awayId: null, homePlaceholder: "W SF1", awayPlaceholder: "W SF2", homeGoals: null, awayGoals: null },
    );
  } else {
    matches.push({ id: `${id}-final`, stage: "final", round: 5, label: "F", homeId: null, awayId: null, homePlaceholder: "A1", awayPlaceholder: "A2", homeGoals: null, awayGoals: null });
  }

  return syncKnockout({ id, name: name.trim() || "Kickabout Cup", size, createdAt: new Date().toISOString(), teams, matches });
}

export function computeStandings(cup: Cup, group: "A" | "B"): StandingRow[] {
  const rows = new Map<string, StandingRow>();
  for (const team of cup.teams) {
    if (team.group === group) rows.set(team.id, { team, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, pts: 0 });
  }
  for (const m of cup.matches) {
    if (m.stage !== "group" || m.group !== group || m.homeGoals === null || m.awayGoals === null || !m.homeId || !m.awayId) continue;
    const h = rows.get(m.homeId);
    const a = rows.get(m.awayId);
    if (!h || !a) continue;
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
    } else if (m.homeGoals < m.awayGoals) {
      a.won++;
      a.pts += 3;
      h.lost++;
    } else {
      h.drawn++;
      a.drawn++;
      h.pts += 1;
      a.pts += 1;
    }
  }
  const list = [...rows.values()];
  for (const r of list) r.gd = r.gf - r.ga;
  return list.sort((x, y) => y.pts - x.pts || y.gd - x.gd || y.gf - x.gf || x.team.name.localeCompare(y.team.name));
}

export function groupFinished(cup: Cup, group: "A" | "B"): boolean {
  const gm = cup.matches.filter((m) => m.stage === "group" && m.group === group);
  return gm.length > 0 && gm.every((m) => m.homeGoals !== null && m.awayGoals !== null);
}

export function matchWinner(m: CupMatch): string | null {
  if (!m.homeId || !m.awayId || m.homeGoals === null || m.awayGoals === null) return null;
  if (m.homeGoals > m.awayGoals) return m.homeId;
  if (m.awayGoals > m.homeGoals) return m.awayId;
  return null;
}

/** Propagates top-2 qualifiers from completed groups into Semi-Finals and Final. */
export function syncKnockout(cup: Cup): Cup {
  const aDone = groupFinished(cup, "A");
  const bDone = cup.size === 8 ? groupFinished(cup, "B") : true;
  const aTable = computeStandings(cup, "A");
  const bTable = cup.size === 8 ? computeStandings(cup, "B") : [];

  const matches = cup.matches.map((m) => ({ ...m }));
  if (cup.size === 8) {
    const sf1 = matches.find((m) => m.stage === "semi" && m.label === "SF1");
    const sf2 = matches.find((m) => m.stage === "semi" && m.label === "SF2");
    const fin = matches.find((m) => m.stage === "final");
    if (sf1) {
      const nextH = aDone ? (aTable[0]?.team.id ?? null) : null;
      const nextA = bDone ? (bTable[1]?.team.id ?? null) : null;
      if (sf1.homeId !== nextH || sf1.awayId !== nextA) {
        sf1.homeId = nextH;
        sf1.awayId = nextA;
        if (!nextH || !nextA) {
          sf1.homeGoals = null;
          sf1.awayGoals = null;
        }
      }
    }
    if (sf2) {
      const nextH = bDone ? (bTable[0]?.team.id ?? null) : null;
      const nextA = aDone ? (aTable[1]?.team.id ?? null) : null;
      if (sf2.homeId !== nextH || sf2.awayId !== nextA) {
        sf2.homeId = nextH;
        sf2.awayId = nextA;
        if (!nextH || !nextA) {
          sf2.homeGoals = null;
          sf2.awayGoals = null;
        }
      }
    }
    if (fin) {
      const w1 = sf1 ? matchWinner(sf1) : null;
      const w2 = sf2 ? matchWinner(sf2) : null;
      if (fin.homeId !== w1 || fin.awayId !== w2) {
        fin.homeId = w1;
        fin.awayId = w2;
        if (!w1 || !w2) {
          fin.homeGoals = null;
          fin.awayGoals = null;
        }
      }
    }
  } else {
    const fin = matches.find((m) => m.stage === "final");
    if (fin) {
      const nextH = aDone ? (aTable[0]?.team.id ?? null) : null;
      const nextA = aDone ? (aTable[1]?.team.id ?? null) : null;
      if (fin.homeId !== nextH || fin.awayId !== nextA) {
        fin.homeId = nextH;
        fin.awayId = nextA;
        if (!nextH || !nextA) {
          fin.homeGoals = null;
          fin.awayGoals = null;
        }
      }
    }
  }
  return { ...cup, matches };
}

export function setMatchScore(cup: Cup, matchId: string, homeGoals: number | null, awayGoals: number | null): Cup {
  const matches = cup.matches.map((m) => (m.id === matchId ? { ...m, homeGoals, awayGoals } : m));
  return syncKnockout({ ...cup, matches });
}

export function cupChampion(cup: Cup): CupTeam | null {
  const fin = cup.matches.find((m) => m.stage === "final");
  const winnerId = fin ? matchWinner(fin) : null;
  return winnerId ? (cup.teams.find((t) => t.id === winnerId) ?? null) : null;
}

export function nextMatchForTeam(cup: Cup, teamId: string): CupMatch | null {
  return cup.matches.find((m) => (m.homeId === teamId || m.awayId === teamId) && (m.homeGoals === null || m.awayGoals === null)) ?? null;
}

export function createDemoCup(): Cup {
  let cup = createCup(
    "Salmiya Night Cup",
    ["Salmiya United", "Hawalli Rovers", "Jabriya FC", "Marina Beach 5s", "Bayan Athletic", "Mishref City", "Kuwait Old Boys", "Shaab Strikers"],
    8,
  );
  // Pre-score Round 1 + half of Round 2 so the leaderboard & upcoming matchups look alive immediately
  const scores: [string, number, number][] = [
    ["A-r1-0", 3, 1],
    ["A-r1-1", 2, 2],
    ["B-r1-0", 4, 2],
    ["B-r1-1", 1, 0],
    ["A-r2-2", 2, 1],
    ["B-r2-2", 1, 1],
  ];
  for (const [id, h, a] of scores) cup = setMatchScore(cup, id, h, a);
  return cup;
}

export function loadCups(): Cup[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Cup[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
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
