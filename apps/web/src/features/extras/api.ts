// Data hooks for the Extras tray (docs/API_EXTRAS.md). Every query lives under ["extras", …] so the realtime hook can
// refresh exactly the kind that changed.
import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient, useIsMutating, type QueryKey } from "@tanstack/react-query";
import {
  EVENT_TYPES, type ExtrasLayout, type ExtrasLayoutDTO, type GameCostsDTO, type GameDetail, type GameItemsDTO, type GameSummary, type GroupDetail,
  type PlayChangedPayload, type PollDTO, type PrayerClashDTO, type PrayerTimesDTO, type PutCostsBody, type WeatherDTO, type AddItemBody, type CreatePollBody,
} from "@pw/contracts";
import { toast } from "@pw/ui";
import { useTranslation } from "react-i18next";
import { ApiError, del, get, post, put, qs } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";
import { useFirstRun } from "../../lib/firstRun.ts";
import { safeStorage } from "../../lib/storage.ts";
import { realtime } from "../../lib/ws.ts";
import { LOCAL_LAYOUT_KEY, sanitizeLayout } from "./layout.ts";

export const xk = {
  layout: ["extras", "layout"] as const,
  weather: (lat: number, lng: number, at: string) => ["extras", "weather", lat, lng, at] as const,
  prayer: (lat: number, lng: number, date: string) => ["extras", "prayer", lat, lng, date] as const,
  clash: (lat: number, lng: number, start: string, dur: number) => ["extras", "prayer-clash", lat, lng, start, dur] as const,
  costs: (gameId: string) => ["extras", "costs", gameId] as const,
  polls: (scope: string, id: string) => ["extras", "polls", scope, id] as const,
  items: (gameId: string) => ["extras", "items", gameId] as const,
  game: (id: string) => ["extras", "game", id] as const,
  group: (id: string) => ["extras", "group", id] as const,
  myGames: ["extras", "my-games"] as const,
};

const LAYOUT_MUTATION = ["extras", "layout", "save"] as const;
const noRetry4xx = (n: number, e: unknown) => !(e instanceof ApiError && e.status < 500) && n < 2;

// ── Realtime ────────────────────────────────────────────────────────────────

/** `play.changed` with kind `extras.*` → refetch the open extras queries of that kind (payload carries no gameId). */
export function extrasQueryFor(kind: string): QueryKey | null {
  if (!kind.startsWith("extras.")) return null;
  const sub = kind.split(".")[1];
  if (sub === "costs") return ["extras", "costs"];
  if (sub === "poll") return ["extras", "polls"];
  if (sub === "items") return ["extras", "items"];
  if (sub === "layout") return xk.layout;
  return ["extras"];
}

export function useExtrasSync(enabled: boolean): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return realtime.subscribe("user", (m) => {
      if (m.kind !== "event" || m.envelope.type !== EVENT_TYPES.playChanged) return;
      const key = extrasQueryFor(String((m.envelope.payload as Partial<PlayChangedPayload> | null)?.kind ?? ""));
      if (!key) return;
      // our own layout save echoes back as extras.layout.changed — never let it overwrite an optimistic drop
      if (key === xk.layout && qc.isMutating({ mutationKey: LAYOUT_MUTATION })) return;
      void qc.invalidateQueries({ queryKey: key });
    });
  }, [enabled, qc]);
}

// ── Layout (server for signed-in users, local storage otherwise) ───────────

function readLocal(): ExtrasLayout {
  try {
    return sanitizeLayout(JSON.parse(safeStorage.get(LOCAL_LAYOUT_KEY) ?? "null"));
  } catch {
    return sanitizeLayout(null);
  }
}

export function useExtrasLayout(): { layout: ExtrasLayout | null; signedIn: boolean; save: (next: ExtrasLayout) => void; saving: boolean } {
  const { t } = useTranslation("extras");
  const qc = useQueryClient();
  const me = useMe();
  const signedIn = !!me.data;
  const [local, setLocal] = useState<ExtrasLayout>(readLocal);
  const remote = useQuery({
    queryKey: xk.layout,
    queryFn: () => get<ExtrasLayoutDTO>("/me/extras-layout"),
    enabled: signedIn,
    staleTime: 30_000,
    retry: noRetry4xx,
  });
  const saving = useIsMutating({ mutationKey: LAYOUT_MUTATION }) > 0;
  const { mutate } = useMutation({
    mutationKey: LAYOUT_MUTATION,
    scope: { id: "extras-layout" }, // saves run one after another, in drop order
    mutationFn: (l: ExtrasLayout) => put<ExtrasLayoutDTO>("/me/extras-layout", { surfaces: l.surfaces }),
    onError: () => {
      // back to the server's truth (the optimistic copy was written in save())
      void qc.invalidateQueries({ queryKey: xk.layout });
      toast.error(t("tray.saveFailed"));
    },
    onSuccess: (dto) => {
      // only the last of several quick drops writes the server copy back
      if (qc.isMutating({ mutationKey: LAYOUT_MUTATION }) <= 1) qc.setQueryData(xk.layout, dto);
    },
  });
  const save = useCallback(
    (next: ExtrasLayout) => {
      if (signedIn) {
        const prev = qc.getQueryData<ExtrasLayoutDTO>(xk.layout);
        void qc.cancelQueries({ queryKey: xk.layout });
        qc.setQueryData<ExtrasLayoutDTO>(xk.layout, { surfaces: next.surfaces, isDefault: false, updatedAt: prev?.updatedAt ?? null });
        mutate(next);
      }
      else {
        setLocal(next);
        safeStorage.set(LOCAL_LAYOUT_KEY, JSON.stringify(next));
      }
    },
    [signedIn, mutate, qc],
  );
  if (me.isLoading) return { layout: null, signedIn, save, saving };
  if (!signedIn) return { layout: local, signedIn, save, saving: false };
  return { layout: remote.data ? sanitizeLayout(remote.data) : remote.isError ? readLocal() : null, signedIn, save, saving };
}

// ── Context: the game a module works with ──────────────────────────────────

export const useGame = (id: string | undefined) =>
  useQuery({ queryKey: xk.game(id ?? ""), queryFn: () => get<GameDetail>(`/games/${id}`), enabled: !!id, staleTime: 15_000, retry: noRetry4xx });

export const useGroup = (id: string | undefined) =>
  useQuery({ queryKey: xk.group(id ?? ""), queryFn: () => get<GroupDetail>(`/groups/${id}`), enabled: !!id, staleTime: 30_000, retry: noRetry4xx });

/** The signed-in user's next upcoming (not cancelled) game, for modules on the Play home. */
export function useNextGameId(enabled: boolean): { id: string | undefined; loading: boolean } {
  const q = useQuery({ queryKey: xk.myGames, queryFn: () => get<GameSummary[]>("/games/mine"), enabled, staleTime: 30_000, retry: noRetry4xx });
  const now = Date.now();
  const next = q.data?.filter((g) => g.status !== "cancelled" && Date.parse(g.endsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  return { id: next?.id, loading: enabled && q.isLoading };
}

/** Area for weather / prayer times without a game: profile home, else the first-run area. */
export function useHomeArea(): { lat: number; lng: number } | null {
  const me = useMe();
  const local = useFirstRun((s) => s.home);
  return me.data?.home ?? (local ? { lat: local.lat, lng: local.lng } : null);
}

// ── Module data ─────────────────────────────────────────────────────────────

const round2 = (n: number) => Math.round(n * 100) / 100;

export function useWeather(p: { lat: number; lng: number; at: string } | null) {
  const lat = p ? round2(p.lat) : 0;
  const lng = p ? round2(p.lng) : 0;
  return useQuery({
    queryKey: xk.weather(lat, lng, p?.at ?? ""),
    queryFn: () => get<WeatherDTO>(`/extras/weather${qs({ lat, lng, at: p!.at })}`),
    enabled: !!p,
    staleTime: 10 * 60_000,
    retry: noRetry4xx,
  });
}

export function usePrayerTimes(p: { lat: number; lng: number; date: string } | null) {
  const lat = p ? round2(p.lat) : 0;
  const lng = p ? round2(p.lng) : 0;
  return useQuery({
    queryKey: xk.prayer(lat, lng, p?.date ?? ""),
    queryFn: () => get<PrayerTimesDTO>(`/extras/prayer-times${qs({ lat, lng, date: p!.date })}`),
    enabled: !!p,
    staleTime: 60 * 60_000,
    retry: noRetry4xx,
  });
}

export function usePrayerClash(p: { lat: number; lng: number; start: string; durationMin: number } | null) {
  const lat = p ? round2(p.lat) : 0;
  const lng = p ? round2(p.lng) : 0;
  return useQuery({
    queryKey: xk.clash(lat, lng, p?.start ?? "", p?.durationMin ?? 0),
    queryFn: () => get<PrayerClashDTO>(`/extras/prayer-clash${qs({ lat, lng, start: p!.start, durationMin: Math.max(15, Math.min(360, p!.durationMin)) })}`),
    enabled: !!p,
    staleTime: 60 * 60_000,
    retry: noRetry4xx,
  });
}

export const useCosts = (gameId: string | undefined) =>
  useQuery({ queryKey: xk.costs(gameId ?? ""), queryFn: () => get<GameCostsDTO>(`/extras/games/${gameId}/costs`), enabled: !!gameId, staleTime: 10_000, retry: noRetry4xx });

export const usePolls = (scope: "game" | "group", id: string | undefined) =>
  useQuery({ queryKey: xk.polls(scope, id ?? ""), queryFn: () => get<PollDTO[]>(`/extras/polls${qs({ scope, scopeId: id })}`), enabled: !!id, staleTime: 10_000, retry: noRetry4xx });

export const useItems = (gameId: string | undefined) =>
  useQuery({ queryKey: xk.items(gameId ?? ""), queryFn: () => get<GameItemsDTO>(`/extras/games/${gameId}/items`), enabled: !!gameId, staleTime: 10_000, retry: noRetry4xx });

/** Mutation that writes the returned DTO into `key` (or invalidates it) and toasts a translated error. */
function useExtrasWrite<V, R>(key: QueryKey, fn: (v: V) => Promise<R>, opts: { setData?: boolean; optimistic?: (prev: unknown, v: V) => unknown } = {}) {
  const qc = useQueryClient();
  const { t } = useTranslation("extras");
  return useMutation({
    mutationFn: fn,
    onMutate: async (v: V) => {
      if (!opts.optimistic) return { prev: undefined as unknown };
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData(key);
      if (prev !== undefined) qc.setQueryData(key, opts.optimistic(prev, v));
      return { prev };
    },
    onError: (e, _v, ctx) => {
      if (opts.optimistic && ctx?.prev !== undefined) qc.setQueryData(key, ctx.prev);
      toast.error(errorText(t, e));
    },
    onSuccess: (r) => {
      if (opts.setData) qc.setQueryData(key, r);
      else void qc.invalidateQueries({ queryKey: key });
    },
  });
}

export function errorText(t: (k: string) => string, e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return t("error.forbidden");
    if (e.status === 409) return t("error.conflict");
    if (e.status === 429) return t("error.slowDown");
  }
  return t("error.generic");
}

export function useCostWrites(gameId: string) {
  const key = xk.costs(gameId);
  return {
    save: useExtrasWrite(key, (b: PutCostsBody) => put<GameCostsDTO>(`/extras/games/${gameId}/costs`, b), { setData: true }),
    clear: useExtrasWrite(key, () => del<GameCostsDTO>(`/extras/games/${gameId}/costs`)),
    mark: useExtrasWrite(key, (v: { userId: string; paid: boolean }) => put<GameCostsDTO>(`/extras/games/${gameId}/costs/players/${v.userId}`, { paid: v.paid }), {
      setData: true,
      optimistic: (prev, v) => {
        const c = prev as GameCostsDTO;
        return { ...c, players: c.players.map((p) => (p.userId === v.userId ? { ...p, paid: v.paid } : p)) };
      },
    }),
  };
}

export function usePollWrites(scope: "game" | "group", scopeId: string) {
  const key = xk.polls(scope, scopeId);
  return {
    create: useExtrasWrite(key, (b: CreatePollBody) => post<PollDTO>("/extras/polls", b)),
    vote: useExtrasWrite(key, (v: { pollId: string; optionIds: string[] }) => put<PollDTO>(`/extras/polls/${v.pollId}/vote`, { optionIds: v.optionIds }), {
      optimistic: (prev, v) =>
        (prev as PollDTO[]).map((p) =>
          p.id !== v.pollId
            ? p
            : {
                ...p,
                options: p.options.map((o) => {
                  const mine = v.optionIds.includes(o.id);
                  return { ...o, mine, votes: o.votes + (mine === o.mine ? 0 : mine ? 1 : -1) };
                }),
              },
        ),
    }),
    close: useExtrasWrite(key, (pollId: string) => post<PollDTO>(`/extras/polls/${pollId}/close`, {})),
    remove: useExtrasWrite(key, (pollId: string) => del<{ ok: true }>(`/extras/polls/${pollId}`)),
  };
}

export function useItemWrites(gameId: string) {
  const key = xk.items(gameId);
  const base = `/extras/games/${gameId}/items`;
  return {
    add: useExtrasWrite(key, (b: AddItemBody) => post<GameItemsDTO>(base, b), { setData: true }),
    remove: useExtrasWrite(key, (itemId: string) => del<GameItemsDTO>(`${base}/${itemId}`), { setData: true }),
    claim: useExtrasWrite(key, (itemId: string) => post<GameItemsDTO>(`${base}/${itemId}/claim`), { setData: true }),
    unclaim: useExtrasWrite(key, (itemId: string) => post<GameItemsDTO>(`${base}/${itemId}/unclaim`), { setData: true }),
  };
}
