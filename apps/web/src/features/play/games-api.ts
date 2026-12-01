// v2 Play data layer: groups, pickup games, people (docs/API_GROUPS_GAMES.md). Every query key lives under ["play", …]
// so v1 sync keeps working; `usePlayLive` invalidates only what a `play.changed` event touched.
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  EVENT_TYPES, type CreateGameBody, type GameDetail, type GameFormat, type GameLevel, type GamePlayerDTO, type GameSummary, type GroupDetail,
  type GroupInviteDTO, type GroupSummary, type PersonNearbyDTO, type PersonSearchDTO, type PlayerCardDTO, type PlayProfileDTO, type PositionHint,
  type RatePlayerBody, type SplitTeamsDTO,
} from "@pw/contracts";
import { toast } from "@pw/ui";
import { ApiError, del, get, patch, post, put, qs } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";

export type Area = { lat: number; lng: number };
export type GameFilters = { days: 1 | 3 | 7 | 14; radiusKm: number; format?: GameFormat; level?: GameLevel; freeSpots?: boolean };

export const gk = {
  gamesNearby: (a: Area, f: GameFilters) => ["play", "games", "nearby", a.lat, a.lng, f.radiusKm, f.days, f.format ?? "", f.level ?? "", f.freeSpots ? 1 : 0] as const,
  gamesMine: (past = false) => ["play", "games", "mine", past] as const,
  game: (id: string) => ["play", "game", id] as const,
  groupsNearby: (a: Area, r: number) => ["play", "groups", "nearby", a.lat, a.lng, r] as const,
  groupsMine: ["play", "groups", "mine"] as const,
  group: (id: string) => ["play", "group", id] as const,
  invite: (id: string) => ["play", "group", id, "invite"] as const,
  peopleNearby: (a: Area, r: number, pos?: string) => ["play", "people", "nearby", a.lat, a.lng, r, pos ?? ""] as const,
  peopleSearch: (q: string) => ["play", "people", "search", q] as const,
  profile: ["play", "people", "profile"] as const,
  card: (userId: string) => ["play", "card", userId] as const,
};

const LIVE = { refetchOnWindowFocus: true, staleTime: 5_000, refetchInterval: 30_000 } as const;

export function invalidateFor(qc: QueryClient, p: { gameId?: string | null; groupIds?: string[] | null; kind?: string }) {
  if (!p.gameId && !p.groupIds?.length) {
    void qc.invalidateQueries({ queryKey: ["play"] });
    void qc.invalidateQueries({ queryKey: ["owner"] });
    return;
  }
  if (p.gameId) void qc.invalidateQueries({ queryKey: gk.game(p.gameId) });
  for (const g of p.groupIds ?? []) void qc.invalidateQueries({ queryKey: gk.group(g) });
  void qc.invalidateQueries({ queryKey: ["play", "games"] });
  void qc.invalidateQueries({ queryKey: ["play", "groups"] });
}

/** Realtime: `play.changed` on the user room refreshes the touched game/group and the lists, in every open window. */
export function usePlayLive(): void {
  const qc = useQueryClient();
  const { data: me } = useMe();
  useEffect(() => {
    if (!me) return;
    let off: (() => void) | undefined;
    let dead = false;
    void import("../../lib/ws.ts").then(({ realtime }) => {
      if (dead) return;
      off = realtime.subscribe("user", (m) => {
        if (m.kind !== "event" || m.envelope.type !== EVENT_TYPES.playChanged) return;
        invalidateFor(qc, m.envelope.payload as { gameId?: string; groupIds?: string[]; kind?: string });
      });
    });
    return () => {
      dead = true;
      off?.();
    };
  }, [me, qc]);
}

// ── queries ─────────────────────────────────────────────────────────────────
export const useGamesNearby = (a: Area | null, f: GameFilters) =>
  useQuery({
    queryKey: gk.gamesNearby(a ?? { lat: 0, lng: 0 }, f),
    queryFn: () => {
      const from = new Date();
      const to = new Date(from.getTime() + f.days * 86_400_000);
      return get<GameSummary[]>(`/games/nearby${qs({ lat: a!.lat, lng: a!.lng, radiusKm: f.radiusKm, from: from.toISOString(), to: to.toISOString(), format: f.format, level: f.level, freeSpots: f.freeSpots || undefined })}`);
    },
    enabled: !!a,
    ...LIVE,
  });
export const useMyGames = (enabled: boolean, past = false) => useQuery({ queryKey: gk.gamesMine(past), queryFn: () => get<GameSummary[]>(`/games/mine${qs({ past: past || undefined })}`), enabled, ...LIVE });
export const useGame = (id: string) => useQuery({ queryKey: gk.game(id), queryFn: () => get<GameDetail>(`/games/${id}`), ...LIVE });
export const useGroupsNearby = (a: Area | null, radiusKm: number) =>
  useQuery({ queryKey: gk.groupsNearby(a ?? { lat: 0, lng: 0 }, radiusKm), queryFn: () => get<GroupSummary[]>(`/groups/nearby${qs({ lat: a!.lat, lng: a!.lng, radiusKm })}`), enabled: !!a, ...LIVE });
export const useMyGroups = (enabled: boolean) => useQuery({ queryKey: gk.groupsMine, queryFn: () => get<GroupSummary[]>("/groups/mine"), enabled, ...LIVE });
export const useGroup = (id: string) => useQuery({ queryKey: gk.group(id), queryFn: () => get<GroupDetail>(`/groups/${id}`), ...LIVE });
export const useGroupInvite = (id: string, enabled: boolean) => useQuery({ queryKey: gk.invite(id), queryFn: () => get<GroupInviteDTO>(`/groups/${id}/invite`), enabled });
export const usePeopleNearby = (a: Area | null, radiusKm: number, position?: PositionHint, enabled = true) =>
  useQuery({
    queryKey: gk.peopleNearby(a ?? { lat: 0, lng: 0 }, radiusKm, position),
    queryFn: () => get<PersonNearbyDTO[]>(`/people/nearby${qs({ lat: a!.lat, lng: a!.lng, radiusKm, position })}`),
    enabled: !!a && enabled,
    ...LIVE,
  });
export const usePeopleSearch = (q: string) =>
  useQuery({ queryKey: gk.peopleSearch(q), queryFn: () => get<PersonSearchDTO[]>(`/people/search${qs({ q, limit: 8 })}`), enabled: q.trim().length >= 2, staleTime: 10_000 });
export const usePlayProfile = (enabled: boolean) => useQuery({ queryKey: gk.profile, queryFn: () => get<PlayProfileDTO>("/people/me/profile"), enabled });
export const usePlayerCard = (userId: string, enabled = true) =>
  useQuery({
    queryKey: gk.card(userId),
    queryFn: () => get<PlayerCardDTO>(`/people/${userId}/card`),
    enabled: !!userId && enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: (count, err) => !(err instanceof ApiError && (err.status === 404 || err.status === 400)) && count < 2,
  });

export function useRatePlayer(userId: string) {
  const qc = useQueryClient();
  const { t } = useTranslation("play");
  const errorText = useErrorText();
  return useMutation({
    mutationFn: (b: RatePlayerBody) => post<PlayerCardDTO>(`/people/${userId}/ratings`, b),
    onSuccess: (card) => {
      qc.setQueryData(gk.card(userId), card);
      void qc.invalidateQueries({ queryKey: ["play", "card", userId] });
      toast.success(t("v2.card.ratingSaved"), { testId: "toast" });
    },
    onError: (e) => toast.error(errorText(e), { testId: "toast" }),
  });
}

// ── mutations ───────────────────────────────────────────────────────────────
export function useErrorText() {
  const { t } = useTranslation("play");
  return (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "INTERNAL";
    return t(`errors.${code}`, { defaultValue: t("errors.generic") });
  };
}

/** Write that toasts its own success line, refreshes the touched game/group and toasts translated errors. */
export function useAction<V, R = unknown>(fn: (v: V) => Promise<R>, opts: { ok?: string | ((r: R, v: V) => string | null); gameId?: string; groupId?: string; onSuccess?: (r: R, v: V) => void } = {}) {
  const qc = useQueryClient();
  const errorText = useErrorText();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      if (opts.gameId && r && typeof r === "object" && "players" in (r as object)) qc.setQueryData(gk.game(opts.gameId), r);
      if (opts.groupId && r && typeof r === "object" && "members" in (r as object)) qc.setQueryData(gk.group(opts.groupId), r);
      invalidateFor(qc, { gameId: opts.gameId, groupIds: opts.groupId ? [opts.groupId] : [] });
      const msg = typeof opts.ok === "function" ? opts.ok(r, v) : opts.ok;
      if (msg) toast.success(msg, { testId: "toast" });
      opts.onSuccess?.(r, v);
    },
    onError: (e) => toast.error(errorText(e), { testId: "toast" }),
  });
}

/**
 * Join / request / leave with an optimistic update: the button, the meter and the list change at once and roll back
 * if the server says no.
 */
export function useJoinLeave(game: GameDetail | undefined) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const { t } = useTranslation("play");
  const errorText = useErrorText();
  return useMutation({
    mutationFn: (v: { action: "join" | "leave"; message?: string; position?: PositionHint }) =>
      post<{ status: string; game: GameDetail }>(`/games/${game!.id}/${v.action}`, v.action === "join" ? { message: v.message ?? "", position: v.position } : {}),
    onMutate: async (v) => {
      if (!game || !me) return { prev: undefined };
      const key = gk.game(game.id);
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<GameDetail>(key);
      if (!prev) return { prev };
      const next = structuredClone(prev);
      const wasIn = prev.myStatus === "in";
      if (v.action === "join") {
        const status: GameDetail["myStatus"] = prev.joinMode === "instant" ? "in" : prev.joinMode === "waitlist" ? "waitlist" : "requested";
        next.myStatus = status;
        next.joinMode = "closed";
        const row: GamePlayerDTO = { userId: me.id, displayName: me.displayName, avatarSeed: 0, status, side: null, position: v.position ?? "ANY", isOrganizer: false, queuedAt: new Date().toISOString(), message: v.message ?? "", selfLevel: null };
        if (status === "in") {
          next.counts.in += 1;
          next.counts.freeSpots = Math.max(0, next.counts.freeSpots - 1);
          next.players = [...next.players.filter((p) => p.status === "in"), row, ...next.players.filter((p) => p.status !== "in")];
        } else if (status === "waitlist") {
          next.counts.waitlist += 1;
          next.players = [...next.players, row];
        } else next.counts.requested += 1;
      } else {
        next.myStatus = "left";
        next.players = next.players.filter((p) => p.userId !== me.id);
        if (wasIn) {
          next.counts.in = Math.max(0, next.counts.in - 1);
          next.counts.freeSpots += 1;
        }
      }
      qc.setQueryData(key, next);
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (game && ctx?.prev) qc.setQueryData(gk.game(game.id), ctx.prev);
      toast.error(errorText(e), { testId: "toast" });
    },
    onSuccess: (r, v) => {
      if (!game) return;
      qc.setQueryData(gk.game(game.id), r.game);
      const key = v.action === "leave" ? "left" : r.status;
      toast.success(t(`v2.toast.join.${key}`, { defaultValue: t("v2.toast.saved") }), { testId: "toast" });
    },
    onSettled: () => {
      if (game) invalidateFor(qc, { gameId: game.id, groupIds: game.group ? [game.group.id] : [] });
    },
  });
}

export const gameApi = {
  create: (b: CreateGameBody) => post<GameDetail>("/games", b),
  patch: (id: string, b: Record<string, unknown>) => patch<GameDetail>(`/games/${id}`, b),
  cancel: (id: string, reason = "") => post<GameDetail>(`/games/${id}/cancel`, { reason }),
  request: (id: string, userId: string, action: "accept" | "decline") => post<GameDetail>(`/games/${id}/requests/${userId}`, { action }),
  add: (id: string, userId: string) => post<GameDetail>(`/games/${id}/players`, { userId }),
  remove: (id: string, userId: string) => del<GameDetail>(`/games/${id}/players/${userId}`),
  invite: (id: string, userIds: string[]) => post<{ invited: string[]; skipped: string[] }>(`/games/${id}/invite`, { userIds }),
  split: (id: string, b: { seed?: number; save?: boolean }) => post<SplitTeamsDTO>(`/games/${id}/split`, b),
  makeGroup: (id: string, b: { name: string; visibility?: "public" | "invite_only"; includeWaitlist?: boolean }) => post<GroupDetail>(`/games/${id}/make-group`, b),
};
export const groupApi = {
  create: (b: { name: string; visibility?: "public" | "invite_only"; description?: string }) => post<GroupDetail>("/groups", b),
  patch: (id: string, b: Record<string, unknown>) => patch<GroupDetail>(`/groups/${id}`, b),
  remove: (id: string) => del<{ deleted: boolean }>(`/groups/${id}`),
  request: (id: string, message = "") => post<{ id: string; status: string }>(`/groups/${id}/join-requests`, { message }),
  cancelRequest: (id: string) => del<{ id: string }>(`/groups/${id}/join-requests`),
  answer: (id: string, requestId: string, action: "accept" | "decline") => post<GroupDetail>(`/groups/${id}/join-requests/${requestId}`, { action }),
  add: (id: string, userId: string) => post<GroupDetail>(`/groups/${id}/members`, { userId }),
  removeMember: (id: string, userId: string) => del<GroupDetail>(`/groups/${id}/members/${userId}`),
  coach: (id: string, userId: string) => post<GroupDetail>(`/groups/${id}/coaches`, { userId }),
  role: (id: string, userId: string, role: "co_organizer" | "player") => patch<GroupDetail>(`/groups/${id}/members/${userId}`, { role }),
  transfer: (id: string, userId: string) => post<GroupDetail>(`/groups/${id}/transfer-ownership`, { userId }),
  leave: (id: string) => post<{ left: boolean; groupDeleted: boolean }>(`/groups/${id}/leave`, {}),
  regenerate: (id: string) => post<GroupInviteDTO>(`/groups/${id}/invite/regenerate`, {}),
  joinByCode: (inviteCode: string) => post<GroupDetail>("/groups/join", { inviteCode }),
};
export const peopleApi = {
  saveProfile: (b: { preferredPositions?: PositionHint[]; selfLevel?: number | null }) => put<PlayProfileDTO>("/people/me/profile", b),
};
