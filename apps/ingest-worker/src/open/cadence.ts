/** Polling cadence for the key-less sources (v2 Phase C) — pure functions, unit-tested. */
import { FINISHED_STATUSES, LIVE_STATUSES, type FixtureStatus } from "@pw/contracts";
import type { OpenProvider, TrackedCompetition } from "@pw/providers";

export type OpenCadence = {
  /** full sweep per (competition, date offset): offset → interval */
  sweepMs: Record<number, number>;
  /** board refresh of a competition date with live / imminent matches (ESPN) */
  liveBoardMs: number;
  /** same for TheSportsDB (strict free-key rate limit, data refreshes slowly) */
  tsdbLiveBoardMs: number;
  /** summary (events, lineups, stats) of each live ESPN match */
  liveSummaryMs: number;
  /** a not-started match counts as "imminent" this long before kick-off */
  imminentMs: number;
  /** a not-started match whose kick-off passed less than this ago is still treated as hot (late status update) */
  lateStartMs: number;
};

export const DEFAULT_CADENCE: OpenCadence = {
  sweepMs: { [-1]: 30 * 60_000, 0: 10 * 60_000, 1: 10 * 60_000, 2: 60 * 60_000 },
  liveBoardMs: 30_000,
  tsdbLiveBoardMs: 120_000,
  liveSummaryMs: 60_000,
  imminentMs: 15 * 60_000,
  lateStartMs: 3 * 3600_000,
};

export type OpenFixtureState = {
  provider: OpenProvider;
  id: string;
  compKey: string;
  /** date key of the board the fixture was listed on (YYYY-MM-DD) */
  date: string;
  status: FixtureStatus;
  kickoffMs: number;
};

export type OpenTask =
  | { kind: "board"; comp: TrackedCompetition; date: string; reason: "sweep" | "live" }
  | { kind: "summary"; comp: TrackedCompetition; eventId: string; reason: "live" | "ft" };

export const boardKey = (compKey: string, date: string) => `${compKey}|${date}`;
export const fixtureKey = (provider: string, id: string) => `${provider}:${id}`;
export const taskKey = (t: OpenTask) => (t.kind === "board" ? `board|${boardKey(t.comp.key, t.date)}` : `summary|${t.comp.key}|${t.eventId}`);

export const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Date keys polled: UTC today −1 … +2 with their offsets. */
export function pollDates(now: number): { date: string; offset: number }[] {
  return [-1, 0, 1, 2].map((offset) => ({ date: utcDate(now + offset * 86400_000), offset }));
}

const isLive = (s: FixtureStatus) => LIVE_STATUSES.includes(s);
const isFinished = (s: FixtureStatus) => FINISHED_STATUSES.includes(s);

/** A fixture whose competition date must be refreshed at the live cadence. */
export function isHot(f: OpenFixtureState, now: number, c: OpenCadence = DEFAULT_CADENCE): boolean {
  if (isLive(f.status)) return now - f.kickoffMs < 4 * 3600_000; // guard against providers stuck "in play"
  if (f.status !== "NS") return false;
  return f.kickoffMs - now <= c.imminentMs && now - f.kickoffMs <= c.lateStartMs;
}

export type PlanInput = {
  now: number;
  comps: TrackedCompetition[];
  /** board key → last fetch start (ms) */
  boardAt: ReadonlyMap<string, number>;
  /** fixture key → state from the latest board/summary */
  fixtures: ReadonlyMap<string, OpenFixtureState>;
  /** fixture key → last summary fetch (ms) */
  summaryAt: ReadonlyMap<string, number>;
  /** fixture keys whose final (FT) summary is stored */
  ftDone: ReadonlySet<string>;
  /** task keys currently running (never planned twice) */
  pending?: ReadonlySet<string>;
  cadence?: OpenCadence;
};

/** Everything due now, live work first. */
export function planOpenTasks(i: PlanInput): OpenTask[] {
  const c = i.cadence ?? DEFAULT_CADENCE;
  const byKey = new Map(i.comps.map((x) => [x.key, x]));
  const live: OpenTask[] = [];
  const sweep: OpenTask[] = [];
  const summaries: OpenTask[] = [];
  const hotBoards = new Set<string>();
  const dates = pollDates(i.now);
  const dateSet = new Set(dates.map((d) => d.date));

  for (const [fk, f] of i.fixtures) {
    const comp = byKey.get(f.compKey);
    if (!comp) continue;
    if (isHot(f, i.now, c) && dateSet.has(f.date)) hotBoards.add(boardKey(comp.key, f.date));
    if (comp.provider !== "espn") continue;
    if (isLive(f.status) && isHot(f, i.now, c)) {
      const last = i.summaryAt.get(fk);
      if (last === undefined || i.now - last >= c.liveSummaryMs) summaries.push({ kind: "summary", comp, eventId: f.id, reason: "live" });
    } else if (isFinished(f.status) && !i.ftDone.has(fk)) {
      // retried at the summary cadence when the summary header still lags behind the board's FT
      const last = i.summaryAt.get(fk);
      if (last !== undefined && i.now - last < c.liveSummaryMs) continue;
      summaries.push({ kind: "summary", comp, eventId: f.id, reason: "ft" });
    }
  }

  for (const comp of i.comps) {
    for (const { date, offset } of dates) {
      const bk = boardKey(comp.key, date);
      const last = i.boardAt.get(bk);
      const age = last === undefined ? Infinity : i.now - last;
      if (hotBoards.has(bk) && age >= (comp.provider === "espn" ? c.liveBoardMs : c.tsdbLiveBoardMs)) live.push({ kind: "board", comp, date, reason: "live" });
      else if (age >= (c.sweepMs[offset] ?? c.sweepMs[0]!)) sweep.push({ kind: "board", comp, date, reason: "sweep" });
    }
  }
  // today first within the sweep, then by competition priority
  const today = utcDate(i.now);
  sweep.sort((a, b) => Number(b.kind === "board" && b.date === today) - Number(a.kind === "board" && a.date === today) || a.comp.priority - b.comp.priority);
  const all = [...live, ...summaries.filter((s) => s.kind === "summary" && s.reason === "live"), ...sweep, ...summaries.filter((s) => s.kind === "summary" && s.reason === "ft")];
  return i.pending ? all.filter((t) => !i.pending!.has(taskKey(t))) : all;
}
