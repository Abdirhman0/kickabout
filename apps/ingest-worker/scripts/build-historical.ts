/**
 * Builds the offline historical replay bundle from StatsBomb Open Data
 * (https://github.com/statsbomb/open-data — "Data: StatsBomb Open Data", attribution required).
 *
 * Output (committed): data/seed/historical/<date>/
 *   fixtures-date.json  — API-Football `/fixtures?date=` response shape (summaries)
 *   fixtures-ids.json   — API-Football `/fixtures?ids=` response shape (events, lineups, statistics)
 *   timeline.json       — cumulative statistics checkpoints per fixture (every 5 match minutes) for Match Pulse
 *   venues.json         — venue coordinates/capacity (well-known stadium coordinates) → geo_precision=venue
 *   meta.json           — source, attribution, id namespaces
 *
 * Raw StatsBomb files are cached in $DATA_DIR/statsbomb (downloaded from raw.githubusercontent.com if missing).
 * Usage: pnpm --filter @pw/ingest-worker build:historical
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { env, repoRoot } from "@pw/runtime";

const DATE = "2016-02-06";
const MATCH_IDS = [
  3890431, 3825760, 3825763, 3825761, 3825762, 3900625, 3900624, 3900623, 3900622, 3900620, 3754080, 3754120, 3754127, 3754290,
  3754292, 3754303, 3754306, 3754316, 3879728, 3879727,
];
const RAW_BASE = "https://raw.githubusercontent.com/statsbomb/open-data/master/data";

/** StatsBomb competition id → API-Football league (documented AF league ids). */
const LEAGUES: Record<number, { afId: number; name: string; country: string; code: string; utcOffsetH: number }> = {
  2: { afId: 39, name: "Premier League", country: "England", code: "GB", utcOffsetH: 0 },
  11: { afId: 140, name: "La Liga", country: "Spain", code: "ES", utcOffsetH: 1 },
  12: { afId: 135, name: "Serie A", country: "Italy", code: "IT", utcOffsetH: 1 },
  9: { afId: 78, name: "Bundesliga", country: "Germany", code: "DE", utcOffsetH: 1 },
  7: { afId: 61, name: "Ligue 1", country: "France", code: "FR", utcOffsetH: 1 },
};

const TEAMS: Record<string, { code: string; color: string }> = {
  "Bayer Leverkusen": { code: "B04", color: "#E32221" }, "Bayern Munich": { code: "FCB", color: "#DC052D" },
  "Atlético Madrid": { code: "ATM", color: "#CB3524" }, Eibar: { code: "EIB", color: "#0A3A82" },
  "Rayo Vallecano": { code: "RAY", color: "#E53027" }, "Las Palmas": { code: "LPA", color: "#FFE400" },
  "Athletic Club": { code: "ATH", color: "#EE2523" }, Villarreal: { code: "VIL", color: "#FFE667" },
  "Sporting Gijón": { code: "SPG", color: "#E2001A" }, "RC Deportivo La Coruña": { code: "DEP", color: "#1D5BA4" },
  "AS Monaco": { code: "ASM", color: "#E7192A" }, "OGC Nice": { code: "NIC", color: "#C8102E" },
  Angers: { code: "ANG", color: "#111111" }, Lyon: { code: "OL", color: "#1B3D8F" },
  Lorient: { code: "FCL", color: "#F58220" }, Montpellier: { code: "MHS", color: "#F26722" },
  Bastia: { code: "BAS", color: "#0055A4" }, Troyes: { code: "TRO", color: "#1D4A9A" },
  "Stade Malherbe Caen": { code: "SMC", color: "#1B2A57" }, "Stade de Reims": { code: "SDR", color: "#E2001A" },
  "Tottenham Hotspur": { code: "TOT", color: "#132257" }, Watford: { code: "WAT", color: "#FBEE23" },
  Southampton: { code: "SOU", color: "#D71920" }, "West Ham United": { code: "WHU", color: "#7A263A" },
  "Stoke City": { code: "STK", color: "#E03A3E" }, Everton: { code: "EVE", color: "#003399" },
  "Manchester City": { code: "MCI", color: "#6CABDD" }, "Leicester City": { code: "LEI", color: "#003090" },
  "Newcastle United": { code: "NEW", color: "#241F20" }, "West Bromwich Albion": { code: "WBA", color: "#122F67" },
  "Swansea City": { code: "SWA", color: "#EEEEEE" }, "Crystal Palace": { code: "CRY", color: "#1B458F" },
  "Aston Villa": { code: "AVL", color: "#670E36" }, "Norwich City": { code: "NOR", color: "#FFF200" },
  Liverpool: { code: "LIV", color: "#C8102E" }, Sunderland: { code: "SUN", color: "#EB172B" },
  Bologna: { code: "BOL", color: "#1A2F48" }, Fiorentina: { code: "FIO", color: "#482E92" },
  Genoa: { code: "GEN", color: "#A21C26" }, Lazio: { code: "LAZ", color: "#87D8F7" },
};

/** Well-known stadium coordinates (WGS84) by StatsBomb stadium id. */
const VENUES: Record<number, { name: string; city: string; lat: number; lng: number; capacity: number }> = {
  377: { name: "BayArena", city: "Leverkusen", lat: 51.0383, lng: 7.0022, capacity: 30210 },
  625: { name: "Estadio Vicente Calderón", city: "Madrid", lat: 40.4017, lng: -3.7206, capacity: 54907 },
  4640: { name: "Estadio de Vallecas", city: "Madrid", lat: 40.3919, lng: -3.6589, capacity: 14708 },
  345: { name: "San Mamés", city: "Bilbao", lat: 43.2641, lng: -2.9494, capacity: 53289 },
  4656: { name: "Estadio El Molinón", city: "Gijón", lat: 43.5361, lng: -5.6372, capacity: 29371 },
  4175: { name: "Stade Louis II", city: "Monaco", lat: 43.7276, lng: 7.4156, capacity: 18523 },
  153: { name: "Stade Raymond-Kopa", city: "Angers", lat: 47.4604, lng: -0.5307, capacity: 18752 },
  204: { name: "Stade Yves Allainmat - Le Moustoir", city: "Lorient", lat: 47.7489, lng: -3.3693, capacity: 18890 },
  29068: { name: "Stade Armand-Césari", city: "Bastia", lat: 42.6514, lng: 9.4429, capacity: 16480 },
  4827: { name: "Stade Michel d'Ornano", city: "Caen", lat: 49.1797, lng: -0.3967, capacity: 20300 },
  99148: { name: "White Hart Lane", city: "London", lat: 51.6033, lng: -0.0658, capacity: 36284 },
  4591: { name: "St Mary's Stadium", city: "Southampton", lat: 50.9058, lng: -1.3911, capacity: 32384 },
  29: { name: "Britannia Stadium", city: "Stoke-on-Trent", lat: 52.9884, lng: -2.1755, capacity: 27902 },
  4715: { name: "Etihad Stadium", city: "Manchester", lat: 53.4831, lng: -2.2004, capacity: 55097 },
  4674: { name: "St James' Park", city: "Newcastle upon Tyne", lat: 54.9756, lng: -1.6217, capacity: 52305 },
  45: { name: "Liberty Stadium", city: "Swansea", lat: 51.6428, lng: -3.9347, capacity: 20750 },
  211: { name: "Villa Park", city: "Birmingham", lat: 52.5092, lng: -1.8848, capacity: 42682 },
  6: { name: "Anfield", city: "Liverpool", lat: 53.4308, lng: -2.9608, capacity: 54074 },
  380: { name: "Stadio Renato Dall'Ara", city: "Bologna", lat: 44.4924, lng: 11.3097, capacity: 38279 },
  387: { name: "Stadio Luigi Ferraris", city: "Genoa", lat: 44.4165, lng: 8.9525, capacity: 36599 },
};

// ── StatsBomb types (only what we read) ─────────────────────────────────────
type Named = { id: number; name: string };
type SbMatch = {
  match_id: number; match_date: string; kick_off: string; match_week: number;
  competition: { competition_id: number }; home_score: number; away_score: number;
  home_team: { home_team_id: number; home_team_name: string; managers?: { id: number; name: string; nickname: string | null }[] };
  away_team: { away_team_id: number; away_team_name: string; managers?: { id: number; name: string; nickname: string | null }[] };
  stadium?: { id: number; name: string }; referee?: { name: string };
};
type SbEvent = {
  id: string; index: number; period: number; minute: number; second: number; type: Named; team: Named; player?: Named;
  location?: [number, number];
  tactics?: { formation: number; lineup: { player: Named; position: Named; jersey_number: number }[] };
  shot?: { outcome: Named; type: Named; key_pass_id?: string; statsbomb_xg?: number };
  pass?: { type?: Named; outcome?: Named; goal_assist?: boolean };
  substitution?: { replacement: Named };
  foul_committed?: { card?: Named }; bad_behaviour?: { card?: Named };
};
type SbLineup = {
  team_id: number; team_name: string;
  lineup: { player_id: number; player_name: string; player_nickname: string | null; jersey_number: number; positions: { position_id: number; start_reason: string }[] }[];
}[];

const dataDir = env.str("DATA_DIR", join(repoRoot(), "data", "raw"));
const rawDir = join(dataDir, "statsbomb");
const fix = (s: string) => s.replace(/''/g, "'");

async function cached<T>(rel: string): Promise<T> {
  const p = join(rawDir, rel);
  if (!existsSync(p)) {
    mkdirSync(dirname(p), { recursive: true });
    const r = await fetch(`${RAW_BASE}/${rel}`, { headers: { "User-Agent": "PitchWorldShowcase/1.0" } });
    if (!r.ok) throw new Error(`download ${rel}: HTTP ${r.status}`);
    writeFileSync(p, Buffer.from(await r.arrayBuffer()));
  }
  return JSON.parse(readFileSync(p, "utf8")) as T;
}

/** StatsBomb cumulative minute → API-Football {elapsed, extra}. */
function afTime(period: number, minute: number): { elapsed: number; extra: number | null } {
  if (period === 1) return minute < 45 ? { elapsed: minute + 1, extra: null } : { elapsed: 45, extra: minute - 45 + 1 };
  return minute < 90 ? { elapsed: minute + 1, extra: null } : { elapsed: 90, extra: minute - 90 + 1 };
}

// position id → [depth (0 GK … 5 FW), lateral (0 right … 4 left)]
const POS: Record<number, [number, number]> = {
  1: [0, 2], 2: [1, 0], 3: [1, 1], 4: [1, 2], 5: [1, 3], 6: [1, 4], 7: [1, 0], 8: [1, 4], 9: [2, 1], 10: [2, 2], 11: [2, 3],
  12: [3, 0], 13: [3, 1], 14: [3, 2], 15: [3, 3], 16: [3, 4], 17: [4, 0], 18: [4, 1], 19: [4, 2], 20: [4, 3], 21: [4, 4],
  22: [5, 1], 23: [5, 2], 24: [5, 3], 25: [5, 2],
};
const posLetter = (id: number) => (id === 1 ? "G" : id <= 8 ? "D" : id <= 21 ? "M" : "F");

function grids(formation: number, xi: { player: Named; position: Named }[]): Map<number, { grid: string; pos: string }> {
  const rows = [1, ...String(formation).split("").map(Number)];
  const sorted = [...xi].sort((a, b) => {
    const pa = POS[a.position.id] ?? [3, 2];
    const pb = POS[b.position.id] ?? [3, 2];
    return pa[0] - pb[0] || pa[1] - pb[1];
  });
  const out = new Map<number, { grid: string; pos: string }>();
  let i = 0;
  rows.forEach((n, r) => {
    const chunk = sorted.slice(i, i + n).sort((a, b) => (POS[a.position.id]?.[1] ?? 2) - (POS[b.position.id]?.[1] ?? 2));
    chunk.forEach((p, c) => out.set(p.player.id, { grid: `${r + 1}:${c + 1}`, pos: posLetter(p.position.id) }));
    i += n;
  });
  return out;
}

const STAT_KEYS = [
  "Shots on Goal", "Shots off Goal", "Total Shots", "Blocked Shots", "Shots insidebox", "Shots outsidebox", "Fouls", "Corner Kicks",
  "Offsides", "Ball Possession", "Yellow Cards", "Red Cards", "Goalkeeper Saves", "Total passes", "Passes accurate", "Passes %", "expected_goals",
] as const;
type Counters = { on: number; off: number; blocked: number; inbox: number; fouls: number; corners: number; offsides: number; passes: number; passOk: number; yellow: number; red: number; xg: number; goals: number };
const zero = (): Counters => ({ on: 0, off: 0, blocked: 0, inbox: 0, fouls: 0, corners: 0, offsides: 0, passes: 0, passOk: 0, yellow: 0, red: 0, xg: 0, goals: 0 });

function statValues(me: Counters, opp: Counters): (number | string | null)[] {
  const total = me.on + me.off + me.blocked;
  const poss = me.passes + opp.passes ? Math.round((100 * me.passes) / (me.passes + opp.passes)) : 50;
  return [
    me.on, me.off, total, me.blocked, me.inbox, total - me.inbox, me.fouls, me.corners, me.offsides, `${poss}%`, me.yellow, me.red,
    Math.max(0, opp.on - opp.goals), me.passes, me.passOk, me.passes ? `${Math.round((100 * me.passOk) / me.passes)}%` : "0%", me.xg.toFixed(2),
  ];
}

async function main() {
  const out = join(repoRoot(), "data", "seed", "historical", DATE);
  mkdirSync(out, { recursive: true });
  const matches = new Map<number, { m: SbMatch; comp: number }>();
  for (const comp of Object.keys(LEAGUES).map(Number)) {
    for (const m of await cached<SbMatch[]>(`matches/${comp}/27.json`)) if (MATCH_IDS.includes(m.match_id)) matches.set(m.match_id, { m, comp });
  }
  const summaries: unknown[] = [];
  const details: unknown[] = [];
  const timeline: Record<string, { m: number; p: number; h: (number | string | null)[]; a: (number | string | null)[] }[]> = {};
  const venues: Record<string, unknown> = {};

  for (const id of MATCH_IDS) {
    const found = matches.get(id);
    if (!found) throw new Error(`match ${id} not found`);
    const { m, comp } = found;
    const lg = LEAGUES[comp]!;
    const events = (await cached<SbEvent[]>(`events/${id}.json`)).sort((a, b) => a.index - b.index);
    const lineups = await cached<SbLineup>(`lineups/${id}.json`);
    const nick = new Map<number, string>();
    for (const t of lineups) for (const p of t.lineup) nick.set(p.player_id, fix(p.player_nickname ?? p.player_name));
    const pname = (p?: Named) => (p ? (nick.get(p.id) ?? fix(p.name)) : null);

    const homeId = m.home_team.home_team_id;
    const awayId = m.away_team.away_team_id;
    const teamObj = (tid: number, name: string) => ({ id: tid, name: fix(name), code: TEAMS[fix(name)]?.code ?? fix(name).slice(0, 3).toUpperCase(), logo: null });
    const home = teamObj(homeId, m.home_team.home_team_name);
    const away = teamObj(awayId, m.away_team.away_team_name);
    const tref = (tid: number) => (tid === homeId ? { id: home.id, name: home.name, logo: null } : { id: away.id, name: away.name, logo: null });

    const [hh, mm] = m.kick_off.split(":").map(Number) as [number, number];
    const kickoff = new Date(Date.UTC(Number(DATE.slice(0, 4)), Number(DATE.slice(5, 7)) - 1, Number(DATE.slice(8, 10)), hh - lg.utcOffsetH, mm));
    const sv = m.stadium ? VENUES[m.stadium.id] : undefined;
    if (!sv) throw new Error(`venue coordinates missing for ${m.stadium?.id} ${m.stadium?.name}`);
    const venueId = m.stadium!.id;
    venues[String(venueId)] = { ...sv };

    const byId = new Map(events.map((e) => [e.id, e]));
    const afEvents: unknown[] = [];
    const subCount = new Map<number, number>();
    const c = new Map<number, Counters>([[homeId, zero()], [awayId, zero()]]);
    const cp: { m: number; p: number; h: (number | string | null)[]; a: (number | string | null)[] }[] = [];
    const snap = (minute: number, period: number) =>
      cp.push({ m: minute, p: period, h: statValues(c.get(homeId)!, c.get(awayId)!), a: statValues(c.get(awayId)!, c.get(homeId)!) });
    let nextMark = 5;
    let period = 1;
    let goalsH = 0;
    let goalsA = 0;
    for (const e of events) {
      if (e.period > 2) break;
      if (e.period !== period) {
        snap(45, 1); // end of first half
        period = e.period;
        nextMark = 50;
      }
      while (e.minute >= nextMark && (period === 1 ? nextMark < 45 : nextMark < 90)) {
        snap(nextMark, period);
        nextMark += 5;
      }
      const me = c.get(e.team.id);
      const opp = e.team.id === homeId ? awayId : homeId;
      const t = afTime(e.period, e.minute);
      const card = e.foul_committed?.card ?? e.bad_behaviour?.card;
      if (e.type.name === "Shot" && e.shot && me) {
        const o = e.shot.outcome.name;
        if (["Goal", "Saved", "Saved to Post"].includes(o)) me.on++;
        else if (o === "Blocked") me.blocked++;
        else me.off++;
        if (e.location && e.location[0] >= 102 && e.location[1] >= 18 && e.location[1] <= 62) me.inbox++;
        me.xg += e.shot.statsbomb_xg ?? 0;
        if (o === "Goal") {
          me.goals++;
          if (e.team.id === homeId) goalsH++;
          else goalsA++;
          const kp = e.shot.key_pass_id ? byId.get(e.shot.key_pass_id) : undefined;
          const assist = kp?.player && kp.pass?.goal_assist !== false ? { id: kp.player.id, name: pname(kp.player) } : { id: null, name: null };
          afEvents.push({
            time: t, team: tref(e.team.id), player: { id: e.player?.id ?? null, name: pname(e.player) }, assist, type: "Goal",
            detail: e.shot.type.name === "Penalty" ? "Penalty" : "Normal Goal", comments: null,
          });
        }
      } else if (e.type.name === "Own Goal Against") {
        const benefiting = opp;
        c.get(benefiting)!.goals++;
        if (benefiting === homeId) goalsH++;
        else goalsA++;
        afEvents.push({ time: t, team: tref(benefiting), player: { id: e.player?.id ?? null, name: pname(e.player) }, assist: { id: null, name: null }, type: "Goal", detail: "Own Goal", comments: null });
      } else if (e.type.name === "Pass" && e.pass && me) {
        me.passes++;
        if (!e.pass.outcome) me.passOk++;
        if (e.pass.outcome?.name === "Pass Offside") me.offsides++;
        if (e.pass.type?.name === "Corner") me.corners++;
      } else if (e.type.name === "Offside" && me) me.offsides++;
      else if (e.type.name === "Foul Committed" && me) me.fouls++;
      else if (e.type.name === "Substitution" && e.substitution) {
        const n = (subCount.get(e.team.id) ?? 0) + 1;
        subCount.set(e.team.id, n);
        afEvents.push({
          time: t, team: tref(e.team.id), player: { id: e.player?.id ?? null, name: pname(e.player) },
          assist: { id: e.substitution.replacement.id, name: pname(e.substitution.replacement) }, type: "subst", detail: `Substitution ${n}`, comments: null,
        });
      }
      if (card && me) {
        const red = card.name !== "Yellow Card";
        if (red) me.red++;
        else me.yellow++;
        afEvents.push({
          time: t, team: tref(e.team.id), player: { id: e.player?.id ?? null, name: pname(e.player) }, assist: { id: null, name: null }, type: "Card",
          detail: red ? "Red Card" : "Yellow Card", comments: card.name === "Second Yellow" ? "Second Yellow card" : null,
        });
      }
    }
    while (nextMark < 90) {
      snap(nextMark, 2);
      nextMark += 5;
    }
    snap(90, 2);
    if (goalsH !== m.home_score || goalsA !== m.away_score) throw new Error(`goal mismatch ${id}: ${goalsH}-${goalsA} vs ${m.home_score}-${m.away_score}`);
    timeline[String(id)] = cp;

    const firstHalfExtra = Math.max(1, ...events.filter((e) => e.period === 1).map((e) => e.minute - 44));
    const secondHalfExtra = Math.max(2, ...events.filter((e) => e.period === 2).map((e) => e.minute - 89));
    const fixture = {
      id, referee: m.referee ? fix(m.referee.name) : null, timezone: "UTC", date: kickoff.toISOString().replace(".000Z", "+00:00"),
      timestamp: Math.floor(kickoff.getTime() / 1000),
      periods: { first: Math.floor(kickoff.getTime() / 1000), second: Math.floor(kickoff.getTime() / 1000) + 60 * (45 + firstHalfExtra + 15) },
      venue: { id: venueId, name: sv.name, city: sv.city },
      status: { long: "Match Finished", short: "FT", elapsed: 90, extra: secondHalfExtra },
    };
    const league = { id: lg.afId, name: lg.name, country: lg.country, logo: null, flag: null, season: 2015, round: `Regular Season - ${m.match_week}` };
    const teams = { home: { ...home, winner: m.home_score > m.away_score ? true : m.home_score < m.away_score ? false : null }, away: { ...away, winner: m.away_score > m.home_score ? true : m.away_score < m.home_score ? false : null } };
    const goals = { home: m.home_score, away: m.away_score };
    const score = { halftime: { home: null, away: null }, fulltime: goals, extratime: { home: null, away: null }, penalty: { home: null, away: null } };
    summaries.push({ fixture, league, teams, goals, score });

    const afLineups = lineups.map((t) => {
      const xiEv = events.find((e) => e.type.name === "Starting XI" && e.team.id === t.team_id);
      const xi = xiEv?.tactics?.lineup ?? [];
      const g = grids(xiEv?.tactics?.formation ?? 442, xi);
      const mgr = (t.team_id === homeId ? m.home_team.managers : m.away_team.managers)?.[0];
      const p = (x: SbLineup[number]["lineup"][number], starter: boolean) => ({
        player: { id: x.player_id, name: fix(x.player_nickname ?? x.player_name), number: x.jersey_number, pos: starter ? (g.get(x.player_id)?.pos ?? null) : posLetter(x.positions[0]?.position_id ?? 14), grid: starter ? (g.get(x.player_id)?.grid ?? null) : null },
      });
      const isXi = (x: SbLineup[number]["lineup"][number]) => xi.some((s) => s.player.id === x.player_id);
      const name = fix(t.team_name);
      return {
        team: { id: t.team_id, name, logo: null, colors: { player: { primary: (TEAMS[name]?.color ?? "#888888").slice(1).toLowerCase(), number: "ffffff", border: "000000" } } },
        coach: mgr ? { id: mgr.id, name: fix(mgr.nickname ?? mgr.name), photo: null } : null,
        formation: String(xiEv?.tactics?.formation ?? "").split("").join("-"),
        startXI: t.lineup.filter(isXi).map((x) => p(x, true)),
        substitutes: t.lineup.filter((x) => !isXi(x)).map((x) => p(x, false)),
      };
    });
    const last = cp[cp.length - 1]!;
    const statistics = [
      { team: tref(homeId), statistics: STAT_KEYS.map((type, i) => ({ type, value: last.h[i] ?? null })) },
      { team: tref(awayId), statistics: STAT_KEYS.map((type, i) => ({ type, value: last.a[i] ?? null })) },
    ];
    details.push({ fixture, league, teams, goals, score, events: afEvents, lineups: afLineups, statistics, players: [] });
  }

  const envelope = (params: Record<string, string>, response: unknown[]) => ({ get: "fixtures", parameters: params, errors: [], results: response.length, paging: { current: 1, total: 1 }, response });
  writeFileSync(join(out, "fixtures-date.json"), JSON.stringify(envelope({ date: DATE }, summaries)));
  writeFileSync(join(out, "fixtures-ids.json"), JSON.stringify(envelope({ ids: MATCH_IDS.join("-") }, details)));
  writeFileSync(join(out, "timeline.json"), JSON.stringify({ keys: STAT_KEYS, fixtures: timeline }));
  writeFileSync(join(out, "venues.json"), JSON.stringify(venues, null, 1));
  writeFileSync(
    join(out, "meta.json"),
    JSON.stringify(
      {
        date: DATE,
        source: "statsbomb-open-data",
        attribution: "Data: StatsBomb Open Data (https://github.com/statsbomb/open-data)",
        shape: "api-football v3 /fixtures",
        idNamespace: { fixture: "statsbomb", team: "statsbomb", player: "statsbomb", venue: "statsbomb", league: "apifootball" },
        notes: "Possession estimated from pass share; kickoff times approximate (StatsBomb local kick-off → UTC); venue coordinates are well-known stadium coordinates.",
        fixtures: MATCH_IDS.length,
      },
      null,
      1,
    ),
  );
  console.log(`historical bundle ${DATE}: ${MATCH_IDS.length} fixtures → ${out}`);
}

await main();
