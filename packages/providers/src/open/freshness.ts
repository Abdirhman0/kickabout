/**
 * Freshness guard for the key-less sources (v2 backend follow-up B1). The ESPN scoreboard (30 s) and the match summary
 * (60 s, its header often lags behind the board) both carry score / status / minute; applied naively, a lagging read makes
 * a live score go backwards for a poll interval (Celta–Villarreal 1-2 → 1-1 → 1-2). Pure functions, unit-tested.
 *
 * Rules, per fixture, for the two header groups SCORE (home/away goals) and PHASE (status, elapsed, provider labels):
 * - a forward move (more goals, later status, later minute in the same status) is accepted from any read;
 * - a backward move is accepted only from the scoreboard (the authoritative source), and only when two consecutive,
 *   fresh scoreboard reads agree on the lower value (e.g. a VAR-disallowed goal); the summary never moves a header back;
 * - a read that was fetched before the last applied read (`fetchedAt` older) never moves a header back and never counts
 *   as a confirmation;
 * - whenever the score was held, event pruning is switched off for that read (its event list lacks the kept goal).
 */
import type { FixtureStatus } from "@pw/contracts";
import type { ProviderFixture } from "../types.ts";

export type ReadKind = "board" | "summary";

type Score = { home: number | null; away: number | null };
type Phase = { status: FixtureStatus; elapsed: number | null; statusLong: string | null; minuteLabel: string | null };

export type FreshnessState = {
  score: Score;
  phase: Phase;
  /** fetch start (ms) of the newest read applied so far */
  lastAt: number;
  /** lower score seen once by a fresh board read, waiting for confirmation by the next board read */
  pendingScore: Score | null;
  /** earlier phase seen once by a fresh board read, waiting for confirmation */
  pendingStatus: FixtureStatus | null;
};

export type ReconcileResult = {
  fixture: ProviderFixture;
  state: FreshnessState;
  /** header fields kept from the previous state instead of this read */
  held: { score: boolean; phase: boolean };
  stale: boolean;
};

/** Match progression order. Unranked statuses (PST, CANC, ABD, SUSP, INT, LIVE) are explicit provider states → accepted. */
const RANK: Partial<Record<FixtureStatus, number>> = { NS: 0, "1H": 1, HT: 2, "2H": 3, ET: 4, BT: 5, P: 6, FT: 7, AET: 7, PEN: 7, AWD: 7, WO: 7 };
export const statusRank = (s: FixtureStatus): number | null => RANK[s] ?? null;

const sameScore = (a: Score, b: Score) => a.home === b.home && a.away === b.away;
const scoreOf = (f: ProviderFixture): Score => ({ home: f.homeGoals, away: f.awayGoals });
const phaseOf = (f: ProviderFixture): Phase => ({ status: f.status, elapsed: f.elapsed, statusLong: f.statusLong ?? null, minuteLabel: f.minuteLabel ?? null });

/** -1 backwards, 0 same, 1 forward (a mix of both counts as backwards); unknown (null) goals never replace known ones. */
function scoreMove(prev: Score, next: Score): -1 | 0 | 1 | "unknown" {
  if (next.home === null && next.away === null) return prev.home === null && prev.away === null ? 0 : "unknown";
  const ph = prev.home ?? 0, pa = prev.away ?? 0, nh = next.home ?? 0, na = next.away ?? 0;
  if (nh < ph || na < pa) return -1;
  if (nh > ph || na > pa) return 1;
  return 0;
}

function phaseMove(prev: Phase, next: Phase): -1 | 0 | 1 {
  const pr = statusRank(prev.status);
  const nr = statusRank(next.status);
  if (pr !== null && nr !== null && prev.status !== next.status) return nr < pr ? -1 : nr > pr ? 1 : 0;
  if (prev.status !== next.status) return 1; // explicit provider state (postponed, suspended …)
  if (prev.elapsed !== null && next.elapsed !== null && next.elapsed < prev.elapsed) return -1;
  return 0;
}

/**
 * Reconciles one provider read with the fixture's previous state. Returns the fixture to apply (header possibly held at
 * the previous values) and the next state. `prev` undefined → the read is taken as is.
 */
export function reconcileRead(prev: FreshnessState | undefined, f: ProviderFixture, kind: ReadKind, fetchedAt: number): ReconcileResult {
  if (!prev) {
    return { fixture: f, state: { score: scoreOf(f), phase: phaseOf(f), lastAt: fetchedAt, pendingScore: null, pendingStatus: null }, held: { score: false, phase: false }, stale: false };
  }
  const stale = fetchedAt < prev.lastAt;
  const authoritative = kind === "board" && !stale;
  let { score, phase, pendingScore, pendingStatus } = prev;
  let heldScore = false;
  let heldPhase = false;

  // SCORE
  const inScore = scoreOf(f);
  const sm = scoreMove(score, inScore);
  if (sm === 1 || (sm === 0 && !sameScore(score, inScore))) {
    score = inScore;
    if (authoritative) pendingScore = null;
  } else if (sm === 0) {
    if (authoritative) pendingScore = null;
  } else if (sm === -1 && authoritative && pendingScore && sameScore(pendingScore, inScore)) {
    score = inScore; // confirmed by two consecutive board reads (VAR-disallowed goal, provider correction)
    pendingScore = null;
  } else {
    heldScore = true;
    if (sm === -1 && authoritative) pendingScore = inScore;
  }

  // PHASE
  const inPhase = phaseOf(f);
  const pm = phaseMove(phase, inPhase);
  if (pm >= 0) {
    phase = inPhase;
    if (authoritative) pendingStatus = null;
  } else if (authoritative && inPhase.status !== phase.status && pendingStatus === inPhase.status) {
    phase = inPhase;
    pendingStatus = null;
  } else {
    heldPhase = true;
    if (authoritative && inPhase.status !== phase.status) pendingStatus = inPhase.status;
    else if (authoritative) pendingStatus = null; // only the minute lagged: not a status change to confirm
  }

  let fixture: ProviderFixture = f;
  if (heldScore || heldPhase) {
    fixture = { ...f };
    if (heldScore) {
      fixture.homeGoals = score.home;
      fixture.awayGoals = score.away;
    }
    if (heldPhase) {
      fixture.status = phase.status;
      fixture.elapsed = phase.elapsed;
      fixture.statusLong = phase.statusLong;
      fixture.minuteLabel = phase.minuteLabel;
    }
  }
  // a held or out-of-date read must not prune events (its list may lack the goal we kept)
  if ((heldScore || stale) && fixture.details?.authoritativeTypes?.length) {
    fixture = { ...fixture, details: { ...fixture.details, authoritativeTypes: [] } };
  }
  return {
    fixture,
    state: { score, phase, lastAt: Math.max(prev.lastAt, fetchedAt), pendingScore, pendingStatus },
    held: { score: heldScore, phase: heldPhase },
    stale,
  };
}

/** Per-process guard keyed by fixture (`provider:id`). */
export class FreshnessGuard {
  private readonly states = new Map<string, FreshnessState>();
  apply(key: string, f: ProviderFixture, kind: ReadKind, fetchedAt: number): ReconcileResult {
    const r = reconcileRead(this.states.get(key), f, kind, fetchedAt);
    this.states.set(key, r.state);
    return r;
  }
  get(key: string): FreshnessState | undefined {
    return this.states.get(key);
  }
  delete(key: string): void {
    this.states.delete(key);
  }
}
