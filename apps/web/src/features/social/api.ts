// Social data layer: follow people (one shared "ids I follow" query drives every FollowButton), lists, feed, clips.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ClipDTO, ClipLikeDTO, ClipPermissionDTO, ClipsPage, CreateClipBody, FeedPage, FollowPage, FollowPrivacy, FollowSettingsDTO, FollowStateDTO,
  PatchClipBody, PersonSocialDTO,
} from "@pw/contracts";
import { del, get, patch, post, put, qs } from "../../lib/api.ts";

export const sk = {
  followingIds: ["social", "following-ids"] as const,
  social: (id: string) => ["social", "person", id] as const,
  list: (id: string, dir: "followers" | "following") => ["social", "list", id, dir] as const,
  feed: ["social", "feed"] as const,
  settings: ["social", "settings"] as const,
  clips: (scope: string) => ["clips", scope] as const,
  permission: (scope: string) => ["clips", "permission", scope] as const,
};

/** Ids of everyone the signed-in user follows (null while signed out). */
export function useFollowingIds(enabled: boolean) {
  return useQuery({ queryKey: sk.followingIds, queryFn: () => get<string[]>("/people/me/following/ids"), enabled, staleTime: 60_000 });
}

export const usePersonSocial = (id: string) => useQuery({ queryKey: sk.social(id), queryFn: () => get<PersonSocialDTO>(`/people/${id}/social`) });

/** Follow / unfollow with an optimistic update of the shared id list. */
export function useFollowToggle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, follow }: { userId: string; follow: boolean }) =>
      follow ? post<FollowStateDTO>(`/people/${userId}/follow`) : del<FollowStateDTO>(`/people/${userId}/follow`),
    onMutate: async ({ userId, follow }) => {
      await qc.cancelQueries({ queryKey: sk.followingIds });
      const prev = qc.getQueryData<string[]>(sk.followingIds);
      const base = (prev ?? []).filter((x) => x !== userId);
      qc.setQueryData<string[]>(sk.followingIds, follow ? [userId, ...base] : base);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(sk.followingIds, ctx.prev);
    },
    onSettled: (_d, _e, v) => {
      void qc.invalidateQueries({ queryKey: sk.followingIds });
      void qc.invalidateQueries({ queryKey: ["social", "person"] });
      void qc.invalidateQueries({ queryKey: ["social", "list"] });
      void qc.invalidateQueries({ queryKey: sk.feed });
      void qc.invalidateQueries({ queryKey: ["play", "card", v.userId] });
    },
  });
}

export function useFollowList(userId: string, dir: "followers" | "following", enabled = true) {
  return useInfiniteQuery({
    queryKey: sk.list(userId, dir),
    queryFn: ({ pageParam }) => get<FollowPage>(`/people/${userId}/${dir}${qs({ offset: pageParam, limit: 20 })}`),
    initialPageParam: 0,
    getNextPageParam: (p) => p.nextOffset ?? undefined,
    enabled,
  });
}

export function useFeed(enabled: boolean) {
  return useInfiniteQuery({
    queryKey: sk.feed,
    queryFn: ({ pageParam }) => get<FeedPage>(`/feed${qs({ before: pageParam, limit: 10 })}`),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    enabled,
  });
}

export const useFollowSettings = (enabled = true) => useQuery({ queryKey: sk.settings, queryFn: () => get<FollowSettingsDTO>("/people/me/follow-settings"), enabled });

export function useSocialActions() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["social"] });
    void qc.invalidateQueries({ queryKey: ["play", "card"] });
  };
  return {
    setPrivacy: useMutation({
      mutationFn: (followPrivacy: FollowPrivacy) => put<FollowSettingsDTO>("/people/me/follow-settings", { followPrivacy }),
      onSuccess: (s) => qc.setQueryData(sk.settings, s),
    }),
    block: useMutation({ mutationFn: (id: string) => post(`/people/${id}/block`), onSuccess: refresh }),
    unblock: useMutation({ mutationFn: (id: string) => del(`/people/${id}/block`), onSuccess: refresh }),
    removeFollower: useMutation({ mutationFn: (id: string) => del(`/people/${id}/follower`), onSuccess: refresh }),
  };
}

// ── clips ───────────────────────────────────────────────────────────────────
export type ClipScope = { gameId?: string; leagueMatchId?: string; scope?: "public" | "classic" };
const scopeKey = (s: ClipScope) => JSON.stringify(s);

export const useClips = (s: ClipScope, enabled = true) =>
  useQuery({ queryKey: sk.clips(scopeKey(s)), queryFn: () => get<ClipsPage>(`/clips${qs({ ...s, limit: 20 })}`), enabled, staleTime: 30_000 });

export const useClipPermission = (s: { gameId?: string; leagueMatchId?: string }, enabled: boolean) =>
  useQuery({ queryKey: sk.permission(scopeKey(s)), queryFn: () => get<ClipPermissionDTO>(`/clips/permission${qs(s)}`), enabled, staleTime: 60_000 });

export function useClipActions() {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["clips"] });
    void qc.invalidateQueries({ queryKey: ["admin", "clips"] });
    void qc.invalidateQueries({ queryKey: sk.feed });
  };
  return {
    create: useMutation({ mutationFn: (b: CreateClipBody) => post<ClipDTO>("/clips", b), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, ...b }: PatchClipBody & { id: string }) => patch<ClipDTO>(`/clips/${id}`, b), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: string) => del(`/clips/${id}`), onSuccess: refresh }),
    report: useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => post("/reports", { targetType: "clip", targetId: id, reason }) }),
    like: useMutation({
      mutationFn: ({ id, on }: { id: string; on: boolean }) => (on ? post<ClipLikeDTO>(`/clips/${id}/like`) : del<ClipLikeDTO>(`/clips/${id}/like`)),
      onSuccess: (r) => {
        // patch every cached list holding the clip, refetch when it just went public
        qc.setQueriesData<ClipsPage>({ queryKey: ["clips"] }, (old) =>
          old && "items" in old ? { ...old, items: old.items.map((c) => (c.id === r.id ? { ...c, likes: r.likes, likedByMe: r.likedByMe, status: r.status } : c)) } : old,
        );
        if (r.status === "public") void qc.invalidateQueries({ queryKey: ["clips"] });
      },
    }),
  };
}
