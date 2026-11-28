/** Automatic scheduler maths (§6.4) — pure functions, unit-tested. */

export const WINDOW_BEFORE_MS = 5 * 60_000;
export const WINDOW_AFTER_MS = 130 * 60_000;
export const MIN_AUTO_INTERVAL_MS = 300_000;

export type Interval = [number, number];

/** Union of [kickoff − 5 m, kickoff + 130 m] windows, merged and sorted. */
export function liveWindows(kickoffs: Date[]): Interval[] {
  const iv = kickoffs.map((k) => [k.getTime() - WINDOW_BEFORE_MS, k.getTime() + WINDOW_AFTER_MS] as Interval).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const w of iv) {
    const last = out[out.length - 1];
    if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]);
    else out.push([w[0], w[1]]);
  }
  return out;
}

const overlap = (a: Interval, b: Interval) => Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));

/** Milliseconds between `from` and `to` that lie inside `windows` but outside `exclude`. */
export function msInside(windows: Interval[], from: number, to: number, exclude: Interval[] = []): number {
  let total = 0;
  for (const w of windows) {
    const seg: Interval = [Math.max(w[0], from), Math.min(w[1], to)];
    if (seg[1] <= seg[0]) continue;
    total += seg[1] - seg[0] - exclude.reduce((s, e) => s + overlap(seg, e), 0);
  }
  return Math.max(0, total);
}

export type ShowcaseState = { id: string; startUtc: Date; durationMin: number; reserveCalls: number; usedCalls: number; status: string };

export type ScheduleInput = {
  now: Date;
  kickoffs: Date[];
  autoLive: { limit: number; used: number; reserved: number; exhausted: boolean };
  showcases: ShowcaseState[];
};

export type ScheduleDecision =
  | { mode: "showcase"; intervalMs: number; showcaseId: string; remainingReserve: number }
  | { mode: "auto"; intervalMs: number; remainingLive: number }
  | { mode: "none"; reason: string };

export function decideSchedule(i: ScheduleInput): ScheduleDecision {
  const now = i.now.getTime();
  const active = i.showcases.find((s) => s.status === "active" && now >= s.startUtc.getTime() && now < s.startUtc.getTime() + s.durationMin * 60_000);
  if (active) {
    const remainingReserve = active.reserveCalls - active.usedCalls;
    if (remainingReserve >= 2 && active.reserveCalls >= 2)
      return { mode: "showcase", intervalMs: Math.round((active.durationMin * 60_000) / Math.floor(active.reserveCalls / 2)), showcaseId: active.id, remainingReserve };
  }
  if (i.autoLive.exhausted) return { mode: "none", reason: "auto_live exhausted" };
  const remainingLive = i.autoLive.limit - i.autoLive.used - i.autoLive.reserved;
  const windows = liveWindows(i.kickoffs);
  const inWindow = windows.some((w) => now >= w[0] && now <= w[1]);
  if (!inWindow) return { mode: "none", reason: "outside live windows" };
  if (remainingLive < 2) return { mode: "none", reason: "auto_live budget below one tick" };
  const endOfDay = Date.UTC(i.now.getUTCFullYear(), i.now.getUTCMonth(), i.now.getUTCDate() + 1);
  const exclude: Interval[] = i.showcases
    .filter((s) => s.status === "scheduled" || s.status === "active")
    .map((s) => [s.startUtc.getTime(), s.startUtc.getTime() + s.durationMin * 60_000]);
  const remainingMs = msInside(windows, now, endOfDay, exclude);
  const intervalMs = Math.max(MIN_AUTO_INTERVAL_MS, Math.round(remainingMs / Math.floor(remainingLive / 2)));
  return { mode: "auto", intervalMs, remainingLive };
}

export type PriorityInput = { id: string; followers: number; leagueAfId: number | null; kickoffUtc: string };

/** Priority set for the details call (§6.3): followed → featured leagues → highest tier → kickoff. */
export function prioritySet(list: PriorityInput[], featured: number[], tierRank: Record<number, number>, max = 20): string[] {
  const feat = new Set(featured);
  return [...list]
    .sort((a, b) => {
      const fa = a.followers > 0 ? 0 : 1;
      const fb = b.followers > 0 ? 0 : 1;
      if (fa !== fb) return fa - fb;
      const ea = a.leagueAfId !== null && feat.has(a.leagueAfId) ? 0 : 1;
      const eb = b.leagueAfId !== null && feat.has(b.leagueAfId) ? 0 : 1;
      if (ea !== eb) return ea - eb;
      const ta = (a.leagueAfId !== null ? tierRank[a.leagueAfId] : undefined) ?? 9;
      const tb = (b.leagueAfId !== null ? tierRank[b.leagueAfId] : undefined) ?? 9;
      if (ta !== tb) return ta - tb;
      return a.kickoffUtc.localeCompare(b.kickoffUtc);
    })
    .slice(0, max)
    .map((x) => x.id);
}
