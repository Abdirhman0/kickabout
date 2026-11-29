import { useCallback, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  EVENT_TYPES,
  type EventEnvelope,
  type FixtureDetail,
  type FixtureUpdatedPayload,
  type FollowBody,
  type FollowItem,
  type GoalPayload,
} from "@pw/contracts";
import { del, get, post } from "../../lib/api.ts";
import { useAuthActions, useMe } from "../../lib/auth.ts";
import { safeStorage } from "../../lib/storage.ts";
import { realtime, SeqTracker } from "../../lib/ws.ts";

export const liveKeys = {
  detail: (id: string) => ["live", "fixture", id] as const,
  follows: ["live", "follows"] as const,
};

/** Merges a `fixture.updated` delta into a cached FixtureDetail. */
export function mergeDetail(d: FixtureDetail, p: FixtureUpdatedPayload): FixtureDetail {
  const known = new Set(d.events.map((e) => e.id));
  const events = [...d.events, ...p.newEvents.filter((e) => !known.has(e.id))].sort(
    (a, b) => a.minute - b.minute || (a.extra ?? 0) - (b.extra ?? 0),
  );
  return { ...d, ...p.fixture, events };
}

/**
 * Fixture detail: REST snapshot + `fixture:{id}` room deltas with SeqTracker (§3.4). Gap → refetch GET /fixtures/:id;
 * stats/lineup changes → refetch (the delta carries only the summary and new events).
 */
export function useFixtureDetail(id: string | undefined) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: liveKeys.detail(id ?? ""),
    queryFn: () => get<FixtureDetail>(`/fixtures/${id}`),
    enabled: !!id,
    staleTime: 10_000,
    refetchInterval: () => (realtime.status === "open" ? false : 30_000),
  });
  useEffect(() => {
    if (!id) return;
    const tracker = new SeqTracker();
    const key = liveKeys.detail(id);
    return realtime.subscribe(`fixture:${id}`, (m) => {
      if (m.kind === "snapshot") {
        const d = m.data as FixtureDetail;
        tracker.set(id, d.seq);
        qc.setQueryData(key, d);
        return;
      }
      const env = m.envelope as EventEnvelope<unknown>;
      const cur = qc.getQueryData<FixtureDetail>(key);
      if (cur && tracker.get(id) === undefined) tracker.set(id, cur.seq);
      const v = tracker.check(id, env.seq);
      if (v === "stale") return;
      if (v === "gap" || !cur) {
        void qc.invalidateQueries({ queryKey: key });
        return;
      }
      if (env.type === EVENT_TYPES.fixtureUpdated) {
        const p = env.payload as FixtureUpdatedPayload;
        qc.setQueryData(key, mergeDetail(cur, p));
        if (p.statsChanged || p.lineupsChanged) void qc.invalidateQueries({ queryKey: key });
      } else if (env.type === EVENT_TYPES.goalScored || env.type === EVENT_TYPES.goalEnriched) {
        const g = env.payload as GoalPayload;
        qc.setQueryData(key, { ...cur, homeGoals: g.homeGoals, awayGoals: g.awayGoals, seq: env.seq });
        if (env.type === EVENT_TYPES.goalEnriched) void qc.invalidateQueries({ queryKey: key });
      }
    });
  }, [id, qc]);
  return q;
}

// ── follows ───────────────────────────────────────────────────────────────────
export function useFollows() {
  const { data: me } = useMe();
  return useQuery({
    queryKey: liveKeys.follows,
    queryFn: () => get<FollowItem[]>("/follows"),
    enabled: !!me,
    staleTime: 30_000,
  });
}

export function useFollowToggle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ follow, ...b }: FollowBody & { follow: boolean }) =>
      follow ? post<FollowItem>("/follows", b) : del<void>("/follows", b),
    onMutate: async ({ follow, entityType, entityId }) => {
      await qc.cancelQueries({ queryKey: liveKeys.follows });
      const prev = qc.getQueryData<FollowItem[]>(liveKeys.follows);
      qc.setQueryData<FollowItem[]>(liveKeys.follows, (cur = []) =>
        follow
          ? [
              { entityType, entityId, createdAt: new Date().toISOString(), label: null, shortLabel: null },
              ...cur,
            ]
          : cur.filter((f) => !(f.entityType === entityType && f.entityId === entityId)),
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(liveKeys.follows, ctx?.prev),
    onSettled: () => void qc.invalidateQueries({ queryKey: liveKeys.follows }),
  });
}

export function isFollowing(
  list: FollowItem[] | undefined,
  entityType: FollowBody["entityType"],
  entityId: string,
): boolean {
  return !!list?.some((f) => f.entityType === entityType && f.entityId === entityId);
}

// ── globe on/off (§11.2): URL `view` → localStorage → me.prefs.globe → globe ─────────────
const VIEW_KEY = "pw.live.view";
export type LiveView = "globe" | "list";

export function resolveView(
  urlView: LiveView | undefined,
  stored: string | null,
  prefGlobe: boolean | undefined,
): LiveView {
  if (urlView) return urlView;
  if (stored === "globe" || stored === "list") return stored;
  if (prefGlobe === false) return "list";
  return "globe";
}

export function useLiveView(): [LiveView, (v: LiveView) => void] {
  const search = useSearch({ from: "/matches" });
  const navigate = useNavigate({ from: "/matches" });
  const { data: me } = useMe();
  const { update } = useAuthActions();
  const view = resolveView(search.view, safeStorage.get(VIEW_KEY), me?.prefs.globe);
  const setView = useCallback(
    (v: LiveView) => {
      safeStorage.set(VIEW_KEY, v);
      if (me && me.prefs.globe !== (v === "globe")) update.mutate({ prefs: { globe: v === "globe" } });
      void navigate({ search: (s) => ({ ...s, view: v }), replace: true });
    },
    [me, navigate, update],
  );
  return [view, setView];
}
