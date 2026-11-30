import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Me, PatchMeBody } from "@pw/contracts";
import i18n from "./i18n.ts";
import { ApiError, get, patch, post } from "./api.ts";
import { realtime } from "./ws.ts";
import { useFirstRun } from "./firstRun.ts";

export const meKey = ["me"] as const;

export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => {
      try {
        return await get<Me>("/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useAuthActions() {
  const qc = useQueryClient();
  const onAuthed = (me: Me) => {
    qc.setQueryData(meKey, me);
    if (me.locale !== i18n.language) void i18n.changeLanguage(me.locale);
    realtime.reconnect();
    void qc.invalidateQueries();
    // an area picked while logged out (welcome flow) moves into the profile once
    const local = useFirstRun.getState().home;
    if (!me.home && local) {
      void patch<Me>("/me", { home: { lat: local.lat, lng: local.lng }, homeLabel: local.label }).then((m) => qc.setQueryData(meKey, m)).catch(() => undefined);
    }
  };
  const login = useMutation({ mutationFn: (b: { email: string; password: string }) => post<Me>("/auth/login", b), onSuccess: onAuthed });
  const register = useMutation({
    mutationFn: (b: { email: string; password: string; displayName: string; locale: string; consent: boolean }) => post<Me>("/auth/register", b),
    onSuccess: onAuthed,
  });
  const logout = useMutation({
    mutationFn: () => post<void>("/auth/logout"),
    onSuccess: () => {
      qc.setQueryData(meKey, null);
      realtime.reconnect();
      void qc.invalidateQueries();
    },
  });
  const update = useMutation({
    mutationFn: (b: PatchMeBody) => patch<Me>("/me", b),
    onSuccess: (me) => {
      qc.setQueryData(meKey, me);
      void qc.invalidateQueries({ queryKey: ["play", "card"] });
    },
  });
  return { login, register, logout, update };
}
