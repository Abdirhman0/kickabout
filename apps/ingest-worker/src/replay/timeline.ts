/**
 * Historical replay timeline synthesis (§6.6): every fixture kicks off at T0; each event happens at
 * T0 + minute(+extra) of match time; statuses NS → 1H → HT → 2H → FT; scores progress per goal event;
 * statistics progress through recorded checkpoints (or linear interpolation of the final stats when none exist).
 * All times are in MATCH seconds (real seconds × speed).
 */
import type { BundleTimeline, ProviderEvent, ProviderFixture, ProviderFixtureDetail, ProviderStat } from "@pw/providers";
import { statKey, statValue } from "@pw/providers";

/** Half-time break in match seconds (3 min → 30 s real at 6×). Deviation: shortened from 15 min for the demo. */
export const HT_MATCH_SEC = 180;

export type SynthFixture = {
  base: ProviderFixtureDetail;
  events: { ev: ProviderEvent; at: number }[];
  h1End: number;
  h2Start: number;
  ftAt: number;
  checkpoints: { at: number; stats: ProviderStat[] }[];
};

function eventAt(e: { minute: number; extra: number | null }, h2Start: number): number {
  if (e.minute <= 45) return (e.minute - 1 + (e.extra ?? 0)) * 60 + 30;
  return h2Start + (e.minute - 46 + (e.extra ?? 0)) * 60 + 30;
}

export function synthesize(fixtures: ProviderFixtureDetail[], timeline: BundleTimeline | null): SynthFixture[] {
  return fixtures.map((base) => {
    const evs = base.details.events;
    const ext1 = Math.max(2, ...evs.filter((e) => e.minute <= 45).map((e) => (e.extra ?? 0) + 1));
    const ext2 = Math.max(3, ...evs.filter((e) => e.minute > 45).map((e) => (e.extra ?? 0) + 1));
    const h1End = (45 + ext1) * 60;
    const h2Start = h1End + HT_MATCH_SEC;
    const ftAt = h2Start + (45 + ext2) * 60;
    const events = evs.map((ev) => ({ ev, at: eventAt(ev, h2Start) })).sort((a, b) => a.at - b.at);
    const atOf = (m: number, p: number) => (p === 1 ? (m >= 45 ? h1End : m * 60) : m >= 90 ? ftAt : h2Start + (m - 45) * 60);
    let checkpoints: SynthFixture["checkpoints"];
    const tl = timeline?.fixtures[base.id];
    if (timeline && tl?.length) {
      const keys = timeline.keys.map(statKey);
      checkpoints = tl.map((c) => ({
        at: atOf(c.m, c.p),
        stats: [
          ...keys.map((key, i) => ({ teamId: base.home.id, key, ...statValue(c.h[i]) })),
          ...keys.map((key, i) => ({ teamId: base.away.id, key, ...statValue(c.a[i]) })),
        ],
      }));
    } else {
      // no recorded progression: scale final numeric stats linearly every 5 match minutes (percentages kept)
      const final = base.details.stats;
      checkpoints = [];
      for (let m = 5; m <= 90; m += 5) {
        const f = m / 90;
        checkpoints.push({
          at: atOf(m, m <= 45 ? 1 : 2),
          stats: final.map((s) => (s.valueText?.endsWith("%") || s.valueNum === null ? s : { ...s, valueNum: Math.round(s.valueNum * f * 100) / 100, valueText: null })),
        });
      }
    }
    return { base, events, h1End, h2Start, ftAt, checkpoints: checkpoints.sort((a, b) => a.at - b.at) };
  });
}

export type ReplayState = { fixture: ProviderFixture; checkpoint: number; eventCount: number; finished: boolean };

/** State of a synthesized fixture at match second `g` (g < 0 → not started). */
export function stateAt(fx: SynthFixture, g: number): ReplayState {
  const b = fx.base;
  let status: ProviderFixture["status"];
  let elapsed: number | null;
  if (g < 0) [status, elapsed] = ["NS", null];
  else if (g < fx.h1End) [status, elapsed] = ["1H", Math.min(45, Math.floor(g / 60) + 1)];
  else if (g < fx.h2Start) [status, elapsed] = ["HT", 45];
  else if (g < fx.ftAt) [status, elapsed] = ["2H", Math.min(90, 45 + Math.floor((g - fx.h2Start) / 60) + 1)];
  else [status, elapsed] = ["FT", 90];
  const events = fx.events.filter((e) => e.at <= g).map((e) => e.ev);
  const goals = events.filter((e) => e.type === "goal");
  let homeGoals = g < 0 ? null : goals.filter((e) => e.teamId === b.home.id).length;
  let awayGoals = g < 0 ? null : goals.filter((e) => e.teamId === b.away.id).length;
  if (status === "FT") [homeGoals, awayGoals] = [b.homeGoals ?? homeGoals, b.awayGoals ?? awayGoals];
  let checkpoint = -1;
  for (let i = 0; i < fx.checkpoints.length; i++) if (fx.checkpoints[i]!.at <= g) checkpoint = i;
  const stats = checkpoint >= 0 ? fx.checkpoints[checkpoint]!.stats : [];
  return {
    fixture: { ...b, status, elapsed, homeGoals, awayGoals, details: { events, lineups: b.details.lineups, stats } },
    checkpoint,
    eventCount: events.length,
    finished: status === "FT",
  };
}
