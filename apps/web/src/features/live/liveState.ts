import {
  EVENT_TYPES,
  FINISHED_STATUSES,
  FixtureSummary as FixtureSummarySchema,
  LIVE_STATUSES,
  type EventEnvelope,
  type FixtureSummary,
  type FixtureUpdatedPayload,
  type GoalPayload,
} from "@pw/contracts";
import type { SeqTracker } from "../../lib/ws.ts";

/** Pure reducer logic for the live store (§3.4) — kept free of React/zustand so it is unit-testable. */

export type FixtureMap = Record<string, FixtureSummary>;
export type MarkerState = "live" | "upcoming" | "finished";

export function markerState(f: Pick<FixtureSummary, "status">): MarkerState {
  if (LIVE_STATUSES.includes(f.status)) return "live";
  if (FINISHED_STATUSES.includes(f.status)) return "finished";
  return "upcoming";
}

export function fromList(list: FixtureSummary[], tracker: SeqTracker): FixtureMap {
  const out: FixtureMap = {};
  for (const f of list) {
    out[f.id] = f;
    tracker.set(f.id, f.seq);
  }
  return out;
}

export type ApplyResult = {
  fixtures: FixtureMap;
  /** fixture ids whose seq jumped → caller refetches GET /fixtures/:id */
  gaps: string[];
  /** goals to signal (glow + toast) */
  goals: GoalPayload[];
  changed: boolean;
};

const summaryOf = (env: EventEnvelope<unknown>): FixtureSummary | null => {
  if (env.type === EVENT_TYPES.fixtureSummary) return env.payload as FixtureSummary;
  if (env.type === EVENT_TYPES.fixtureUpdated) return (env.payload as FixtureUpdatedPayload).fixture;
  return null;
};

/**
 * Applies one envelope from the `live` room. Apply-if-newer per fixture: stale → ignored; gap → the summary payload is
 * still applied when it carries a full summary (it is a complete state), and the fixture is reported for a refetch.
 */
export function applyEnvelope(
  fixtures: FixtureMap,
  env: EventEnvelope<unknown>,
  tracker: SeqTracker,
): ApplyResult {
  const verdict = tracker.check(env.entityId, env.seq);
  const res: ApplyResult = { fixtures, gaps: [], goals: [], changed: false };
  if (verdict === "stale") return res;
  if (verdict === "gap") res.gaps.push(env.entityId);
  const s = summaryOf(env);
  if (s) {
    res.fixtures = { ...fixtures, [s.id]: { ...s, seq: Math.max(s.seq, env.seq) } };
    res.changed = true;
    return res;
  }
  if (env.type === EVENT_TYPES.goalScored || env.type === EVENT_TYPES.goalEnriched) {
    const g = env.payload as GoalPayload;
    const cur = fixtures[g.fixtureId];
    if (cur) {
      res.fixtures = {
        ...fixtures,
        [cur.id]: { ...cur, homeGoals: g.homeGoals, awayGoals: g.awayGoals, seq: env.seq },
      };
      res.changed = true;
    } else res.gaps.push(g.fixtureId);
    if (env.type === EVENT_TYPES.goalScored) res.goals.push(g); // a goal after a gap is still a goal
  }
  return res;
}

export const goalKey = (fixtureId: string, h: number | null, a: number | null) =>
  `goal:${fixtureId}:${h ?? 0}-${a ?? 0}`;

/** Fixtures grouped by league for the list view: live first, then upcoming by kickoff, then finished. */
export function groupByLeague(
  list: FixtureSummary[],
): { league: FixtureSummary["league"]; fixtures: FixtureSummary[] }[] {
  const rank: Record<MarkerState, number> = { live: 0, upcoming: 1, finished: 2 };
  const groups = new Map<string, { league: FixtureSummary["league"]; fixtures: FixtureSummary[] }>();
  for (const f of list) {
    let g = groups.get(f.league.id);
    if (!g) groups.set(f.league.id, (g = { league: f.league, fixtures: [] }));
    g.fixtures.push(f);
  }
  const out = [...groups.values()];
  for (const g of out)
    g.fixtures.sort(
      (a, b) =>
        rank[markerState(a)] - rank[markerState(b)] ||
        a.kickoffUtc.localeCompare(b.kickoffUtc) ||
        a.home.name.localeCompare(b.home.name),
    );
  out.sort(
    (a, b) =>
      (a.league.tier ?? 9) - (b.league.tier ?? 9) ||
      (a.league.countryIso2 ?? "").localeCompare(b.league.countryIso2 ?? "") ||
      a.league.name.localeCompare(b.league.name),
  );
  return out;
}

/** True if any shown fixture comes from a replay (→ persistent REPLAY badge, §15). */
export const hasReplay = (list: Pick<FixtureSummary, "source">[]) => list.some((f) => f.source !== "live");

/** Strips detail-only fields (events, stats, lineups…) from a FixtureDetail. */
export const toSummary = (d: FixtureSummary): FixtureSummary => FixtureSummarySchema.parse(d);
