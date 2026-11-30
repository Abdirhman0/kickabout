// Deterministic mock-data generator for the amateur league → ../data/league.json
// Run: pnpm --filter @pw/league generate   (same seed ⇒ same file)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FORMATIONS, formationSlots } from "../src/formations.ts";
import type { Goal, LeagueData, Lineup, Match, Player, Position, Rating, Team } from "../src/types.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..", "..");

// ── seeded PRNG ─────────────────────────────────────────────────────────────
let seed = 20261130;
const rnd = () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const shuffle = <T>(xs: T[]): T[] => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};
const weighted = <T>(xs: T[], w: (x: T) => number): T => {
  const total = xs.reduce((s, x) => s + w(x), 0);
  let r = rnd() * total;
  for (const x of xs) if ((r -= w(x)) <= 0) return x;
  return xs[xs.length - 1]!;
};

// ── names: the project's existing demo player names + extra Kuwaiti names ───
const demo = JSON.parse(readFileSync(join(repo, "data", "seed", "demo-users.json"), "utf8")) as { players: { displayName: string }[] };
const extra = [
  "فهد العنزي", "مشاري الرشيدي", "بدر الشمري", "ناصر الهاجري", "خالد العجمي", "سالم الدوسري", "حمد المطيري", "علي الصباح",
  "طلال الفضلي", "عبدالعزيز البناي", "يعقوب الكندري", "منصور الظفيري", "حسين بوشهري", "جاسم الخالدي", "صالح العتيبي",
  "راشد السبيعي", "عمر الشطي", "فيصل الرومي", "أحمد الصانع", "مبارك الحربي",
];
const names = [...demo.players.map((p) => p.displayName), ...extra];

const teamDefs: Omit<Team, "captainId">[] = [
  { id: "t-salmiya", name: "Salmiya Lights", shortName: "SAL", logo: null, color: "#0F5B3A" },
  { id: "t-hawalli", name: "Hawalli Harbour", shortName: "HAW", logo: null, color: "#2B59C3" },
  { id: "t-jabriya", name: "Jabriya Nights", shortName: "JAB", logo: null, color: "#6A4FC2" },
  { id: "t-gulfroad", name: "Gulf Road Rovers", shortName: "GRR", logo: null, color: "#C94A22" },
  { id: "t-mishref", name: "Mishref Sand", shortName: "MSH", logo: null, color: "#8A5C00" },
  { id: "t-fintas", name: "Fintas Tide", shortName: "FIN", logo: null, color: "#16181A" },
];
const SQUAD: Position[] = ["GK", "DEF", "DEF", "DEF", "MID", "MID", "MID", "FWD", "FWD", "FWD"];

const players: Player[] = [];
const teams: Team[] = teamDefs.map((t, ti) => {
  const numbers = shuffle(Array.from({ length: 22 }, (_, i) => i + 2));
  const squad = SQUAD.map((position, i) => {
    const p: Player = { id: `p-${t.shortName.toLowerCase()}-${i + 1}`, name: names[ti * 10 + i]!, number: position === "GK" ? 1 : numbers[i]!, position, teamId: t.id, photo: null };
    players.push(p);
    return p;
  });
  return { ...t, captainId: squad[4]!.id }; // first midfielder captains
});

// ── schedule: circle method round-robin, rounds 1–3 played, round 4 upcoming ─
const ids = teams.map((t) => t.id);
const rounds: [string, string][][] = [];
for (let r = 0; r < ids.length - 1; r++) {
  const rot = [ids[0]!, ...ids.slice(1).slice(r).concat(ids.slice(1).slice(0, r))];
  const pairs: [string, string][] = [];
  for (let i = 0; i < ids.length / 2; i++) pairs.push(r % 2 ? [rot[ids.length - 1 - i]!, rot[i]!] : [rot[i]!, rot[ids.length - 1 - i]!]);
  rounds.push(pairs);
}
const ROUND_DATES = ["2026-11-06", "2026-11-13", "2026-11-20", "2026-12-04"]; // Fridays (Kuwait weekend)
const KICKOFFS = ["17:00", "18:15", "19:30"]; // UTC (20:00–22:30 Kuwait time)
const HALF = 25;

const matches: Match[] = [];
const goals: Goal[] = [];
const lineups: Lineup[] = [];
const ratings: Rating[] = [];
const squadOf = (teamId: string) => players.filter((p) => p.teamId === teamId);

for (let r = 0; r < 4; r++) {
  rounds[r]!.forEach(([home, away], i) => {
    const id = `m-r${r + 1}-${i + 1}`;
    const finished = r < 3;
    const match: Match = { id, round: r + 1, date: `${ROUND_DATES[r]}T${KICKOFFS[i]}:00Z`, homeTeamId: home, awayTeamId: away, homeScore: null, awayScore: null, status: finished ? "finished" : "upcoming", highlightUrl: "" };
    matches.push(match);
    if (!finished) return;

    // line-ups
    const onPitch: Record<string, (minute: number) => Player[]> = {};
    for (const teamId of [home, away]) {
      const formation = pick([...FORMATIONS[7]]);
      const squad = squadOf(teamId);
      const free = new Set(squad.map((p) => p.id));
      const starters = formationSlots(formation).map((slot) => {
        const cands = squad.filter((p) => free.has(p.id) && p.position === slot.position);
        const p = cands[0] ?? squad.find((x) => free.has(x.id) && x.position !== "GK")!;
        free.delete(p.id);
        return { playerId: p.id, x: slot.x, y: slot.y };
      });
      const bench = squad.filter((p) => free.has(p.id) && p.position !== "GK");
      const outfield = shuffle(starters.slice(1).map((s) => s.playerId));
      const subs = bench.slice(0, 3).map((b, k) => ({ playerId: b.id, minuteIn: int(28, 46), replacedPlayerId: outfield[k]! }));
      lineups.push({ matchId: id, teamId, formation, starters, subs });
      onPitch[teamId] = (minute) =>
        squad.filter(
          (p) =>
            (starters.some((s) => s.playerId === p.id) && !subs.some((s) => s.replacedPlayerId === p.id && s.minuteIn <= minute)) ||
            subs.some((s) => s.playerId === p.id && s.minuteIn <= minute),
        );
    }

    // goals
    const tally: Record<string, number> = { [home]: 0, [away]: 0 };
    const nGoals = { [home]: weighted([0, 1, 2, 3, 4, 5], (n) => [8, 16, 18, 14, 8, 4][n]!), [away]: weighted([0, 1, 2, 3, 4], (n) => [10, 17, 16, 11, 5][n]!) };
    const scoring = [home, away].flatMap((teamId) => Array.from({ length: nGoals[teamId]! }, () => ({ teamId, minute: int(2, 2 * HALF) })));
    scoring.sort((a, b) => a.minute - b.minute);
    scoring.forEach((s, k) => {
      const opp = s.teamId === home ? away : home;
      const ownGoal = rnd() < 0.05;
      const penalty = !ownGoal && rnd() < 0.12;
      const mates = onPitch[s.teamId]!(s.minute);
      const scorer = ownGoal
        ? pick(onPitch[opp]!(s.minute).filter((p) => p.position !== "GK"))
        : weighted(mates, (p) => ({ GK: 0, DEF: 1, MID: 3, FWD: 6 })[p.position]);
      const assister = !ownGoal && !penalty && rnd() < 0.7 ? pick(mates.filter((p) => p.id !== scorer.id && p.position !== "GK")) : undefined;
      goals.push({ id: `${id}-g${k + 1}`, matchId: id, scorerId: scorer.id, ...(assister ? { assisterId: assister.id } : {}), minute: s.minute, type: ownGoal ? "own_goal" : penalty ? "penalty" : "normal", teamId: s.teamId });
      tally[s.teamId]!++;
    });
    match.homeScore = tally[home]!;
    match.awayScore = tally[away]!;

    // ratings for everyone who played (mock rater), 5.5–8.5, step 0.1
    for (const l of lineups.filter((x) => x.matchId === id)) {
      const result = Math.sign((l.teamId === home ? 1 : -1) * (match.homeScore - match.awayScore));
      for (const pid of [...l.starters.map((s) => s.playerId), ...l.subs.map((s) => s.playerId)]) {
        const g = goals.filter((x) => x.matchId === id && x.scorerId === pid && x.type !== "own_goal").length;
        const og = goals.filter((x) => x.matchId === id && x.scorerId === pid && x.type === "own_goal").length;
        const a = goals.filter((x) => x.matchId === id && x.assisterId === pid).length;
        const isSub = l.subs.some((s) => s.playerId === pid);
        const v = 6.4 + (rnd() - 0.5) * 1.4 + 0.6 * g + 0.3 * a - 0.6 * og + 0.3 * result - (isSub ? 0.2 : 0);
        ratings.push({ matchId: id, playerId: pid, raterId: "mock", value: Math.round(Math.min(8.5, Math.max(5.5, v)) * 10) / 10, isSelfRating: false });
      }
    }
  });
}

const data: LeagueData = {
  league: { id: "kw-7s", name: "Kickabout Kuwait 7s", nameAr: "دوري كيك أباوت الكويت للسباعيات", nameTr: "Kickabout Kuveyt 7'li Ligi", logo: null, season: "2026/27", sideSize: 7, halfMinutes: HALF },
  teams,
  players,
  matches,
  goals,
  lineups,
  ratings,
};
writeFileSync(join(root, "data", "league.json"), JSON.stringify(data, null, 1) + "\n");
console.log(`league.json: ${teams.length} teams, ${players.length} players, ${matches.length} matches, ${goals.length} goals, ${ratings.length} ratings`);
