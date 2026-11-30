// Matches data layer. One place that knows the backend shape:
//  • v1 (today on main): GET /fixtures?date= → FixtureSummary[] (league only), GET /fixtures/live, no /competitions.
//  • v2 (ESPN + TheSportsDB workstream): same endpoints plus `competition`/`minuteLabel` on every row, `tz`,
//    `competition=` and `followed=1` filters, GET /competitions, replay rows only with `replay=1`.
// Everything else in the feature reads `MatchFixture` / `Competition` from model.ts and never branches on the version.
import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { get, qs } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";
import { realtime } from "../../lib/ws.ts";
import { useFollows } from "../live/api.ts";
import { useLive, useLiveSync } from "../live/store.ts";
import { competitionsOf, localDay, mergeDay, type Competition, type FollowSets, type MatchFixture } from "./model.ts";
import { applyGlobeHint, useMatchPrefs } from "./prefs.ts";

export const matchKeys = {
  day: (day: string) => ["matches", "day", day] as const,
  competitions: ["matches", "competitions"] as const,
};

const tz = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

/** Accepts a flat array (v1 and v2) or a grouped `{competitions:[{…, fixtures}]}` / `{fixtures}` body. */
export function normalizeFixtures(body: unknown): MatchFixture[] {
  if (Array.isArray(body)) return body as MatchFixture[];
  if (body && typeof body === "object") {
    const o = body as { fixtures?: unknown; competitions?: unknown; groups?: unknown };
    if (Array.isArray(o.fixtures)) return o.fixtures as MatchFixture[];
    const groups = Array.isArray(o.competitions) ? o.competitions : Array.isArray(o.groups) ? o.groups : null;
    if (groups)
      return (groups as { fixtures?: MatchFixture[]; competition?: Competition }[]).flatMap((g) => {
        const comp = g.competition ?? (g as unknown as Competition);
        return (g.fixtures ?? []).map((f) => ({ ...f, competition: f.competition ?? { ...comp } }));
      });
  }
  return [];
}

/** GET /fixtures?date= (local calendar day). Today refreshes every 60 s on top of the realtime deltas. */
export function useDayFixtures(day: string) {
  const today = localDay();
  return useQuery({
    queryKey: matchKeys.day(day),
    queryFn: async () => normalizeFixtures(await get<unknown>(`/fixtures${qs({ date: day, tz: tz() })}`)),
    staleTime: 20_000,
    refetchInterval: day === today ? (realtime.status === "open" ? 60_000 : 30_000) : day < today ? false : 600_000,
    placeholderData: (prev) => prev,
  });
}

/** GET /competitions when the backend has it (v2); otherwise null and callers derive competitions from the rows. */
export function useCompetitionList() {
  return useQuery({
    queryKey: matchKeys.competitions,
    queryFn: async () => {
      try {
        const body = await get<unknown>(`/competitions${qs({ tz: tz() })}`);
        return Array.isArray(body) ? (body as (Competition & { id: string | null })[]).filter((c): c is Competition => !!c.id) : null;
      } catch {
        return null;
      }
    },
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/** Followed teams / leagues / fixtures as id sets. */
export function useFollowSets(): FollowSets & { loggedIn: boolean } {
  const { data: me } = useMe();
  const follows = useFollows();
  return useMemo(() => {
    const s: FollowSets = { teams: new Set(), leagues: new Set(), fixtures: new Set() };
    for (const f of follows.data ?? []) {
      if (f.entityType === "team") s.teams.add(f.entityId);
      else if (f.entityType === "league") s.leagues.add(f.entityId);
      else if (f.entityType === "fixture") s.fixtures.add(f.entityId);
    }
    return { ...s, loggedIn: !!me };
  }, [follows.data, me]);
}

/** Pinned competitions = local pins + followed leagues. */
export function usePinned(): Set<string> {
  const pins = useMatchPrefs((s) => s.pins);
  const { leagues } = useFollowSets();
  return useMemo(() => new Set([...pins, ...leagues]), [pins, leagues]);
}

/**
 * The day's matches: REST day list merged with the live store (WS `live` room + polling fallback, SeqTracker), so
 * scores and minutes update without refetching the day.
 */
export function useMatches(day: string) {
  useLiveSync();
  const { data: me } = useMe();
  useEffect(() => applyGlobeHint(me?.prefs.globe), [me?.prefs.globe]);
  const q = useDayFixtures(day);
  const live = useLive((s) => s.fixtures) as Record<string, MatchFixture>;
  const liveLoaded = useLive((s) => s.loaded);
  const today = localDay();
  const fixtures = useMemo(() => mergeDay(day, q.data ?? [], live, today), [day, q.data, live, today]);
  const comps = useCompetitionList();
  const competitions = useMemo(() => {
    const fromRows = competitionsOf(fixtures);
    if (!comps.data) return fromRows;
    const seen = new Set(fromRows.map((c) => c.id));
    return [...fromRows, ...comps.data.filter((c) => !seen.has(c.id))];
  }, [fixtures, comps.data]);
  return {
    fixtures,
    competitions,
    loading: q.isPending && !(day === today && liveLoaded && fixtures.length),
    error: q.isError && !fixtures.length,
    refetch: () => void q.refetch(),
  };
}
