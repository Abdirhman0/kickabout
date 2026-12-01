// Notification centre data: the bell's unread count (kept fresh by the realtime user room) and the list.
import { useEffect } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationsPage } from "@pw/contracts";
import { EVENT_TYPES } from "@pw/contracts/consts";
import { get, post, qs } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";

export const nk = {
  all: ["notifications"] as const,
  unread: ["notifications", "unread"] as const,
  list: (unreadOnly: boolean) => ["notifications", "list", unreadOnly] as const,
};

export const useUnreadCount = () => {
  const { data: me } = useMe();
  return useQuery({
    queryKey: nk.unread,
    queryFn: () => get<{ unread: number }>("/notifications/unread-count"),
    enabled: !!me,
    staleTime: 15_000,
    refetchInterval: 60_000,
    select: (d) => d.unread,
  });
};

export const useNotifications = (unreadOnly = false, limit = 30) => {
  const { data: me } = useMe();
  return useInfiniteQuery({
    queryKey: nk.list(unreadOnly),
    queryFn: ({ pageParam }) => get<NotificationsPage>(`/notifications${qs({ limit, before: pageParam ?? undefined, unread: unreadOnly ? "1" : undefined })}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled: !!me,
  });
};

export function useNotificationActions() {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: nk.all });
  const markRead = useMutation({ mutationFn: (id: string) => post<{ unread: number }>(`/notifications/${id}/read`), onSuccess: done });
  const markAll = useMutation({ mutationFn: () => post<{ unread: number }>("/notifications/read-all"), onSuccess: done });
  return { markRead, markAll };
}

/** New notifications (and reads in other tabs) refresh the bell and the open list. */
export function useNotificationsLive(): void {
  const qc = useQueryClient();
  const { data: me } = useMe();
  useEffect(() => {
    if (!me) return;
    let off: (() => void) | undefined;
    let dead = false;
    void import("../../lib/ws.ts").then(({ realtime }) => {
      if (dead) return;
      off = realtime.subscribe("user", (m) => {
        if (m.kind === "snapshot") {
          const n = (m.data as { unreadNotifications?: number } | null)?.unreadNotifications;
          if (typeof n === "number") qc.setQueryData(nk.unread, { unread: n });
          return;
        }
        const type = m.envelope.type;
        if (type === EVENT_TYPES.notification || type === EVENT_TYPES.notificationsRead) void qc.invalidateQueries({ queryKey: nk.all });
      });
    });
    return () => {
      dead = true;
      off?.();
    };
  }, [me, qc]);
}
