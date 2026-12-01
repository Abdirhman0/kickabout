// Admin console data layer (all routes are admin-only on the API).
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type {
  AdminGroupRef, AdminReportDTO, AdminUserDTO, AdminUserGroupDTO, AdminUsersPage, AppSettingsDTO, ContentType, DemoCountsDTO, Role,
} from "@pw/contracts";
import { toast } from "@pw/ui";
import { ApiError, del, get, patch, post, put, qs } from "../../lib/api.ts";

export const ak = {
  users: (q: string, role: string, page: number) => ["admin", "users", q, role, page] as const,
  userGroups: (id: string) => ["admin", "users", id, "groups"] as const,
  groups: (q: string) => ["admin", "groups", q] as const,
  reports: ["admin", "reports"] as const,
  settings: ["admin", "settings"] as const,
  demo: ["admin", "demo"] as const,
};

export const PAGE_SIZE = 20;
export const useAdminUsers = (q: string, role: Role | "", page: number) =>
  useQuery({
    queryKey: ak.users(q, role, page),
    queryFn: () => get<AdminUsersPage>(`/admin/users${qs({ q: q.trim() || undefined, role: role || undefined, page, pageSize: PAGE_SIZE })}`),
    placeholderData: keepPreviousData,
  });
export const useUserGroups = (id: string, enabled: boolean) => useQuery({ queryKey: ak.userGroups(id), queryFn: () => get<AdminUserGroupDTO[]>(`/admin/users/${id}/groups`), enabled });
export const useAdminGroups = (q: string) =>
  useQuery({ queryKey: ak.groups(q), queryFn: () => get<AdminGroupRef[]>(`/admin/groups${qs({ q: q.trim(), limit: 8 })}`), enabled: q.trim().length >= 1, staleTime: 10_000 });
export const useReports = () => useQuery({ queryKey: ak.reports, queryFn: () => get<AdminReportDTO[]>("/admin/reports") });
export const useAppSettings = () => useQuery({ queryKey: ak.settings, queryFn: () => get<AppSettingsDTO>("/admin/settings") });
export const useDemoCounts = () => useQuery({ queryKey: ak.demo, queryFn: () => get<DemoCountsDTO>("/admin/demo") });

export const adminApi = {
  setRole: (id: string, role: Role) => patch<AdminUserDTO>(`/admin/users/${id}`, { role }),
  attach: (id: string, groupId: string) => post<{ ok: true }>(`/admin/users/${id}/groups`, { groupId }),
  detach: (id: string, groupId: string) => del<{ removed: true }>(`/admin/users/${id}/groups/${groupId}`),
  hide: (type: ContentType, id: string, hidden: boolean) => post<{ hidden: boolean }>(`/admin/content/${type}/${id}/hide`, { hidden }),
  remove: (type: ContentType, id: string) => del<{ deleted: true }>(`/admin/content/${type}/${id}`),
  setHideDemo: (hideDemo: boolean) => put<AppSettingsDTO>("/admin/settings", { hideDemo }),
  deleteDemo: () => post<{ deleted: DemoCountsDTO; remaining: DemoCountsDTO }>("/admin/demo/delete", { confirm: "DELETE" }),
};

export function useAdminErrorText() {
  const { t } = useTranslation("admin");
  return (e: unknown) => {
    const code = e instanceof ApiError ? e.code : "generic";
    return t(`errors.${code}`, { defaultValue: t("errors.generic") });
  };
}

/** Admin write: toasts its own line, refreshes every admin query (and Play lists that hidden/demo rows affect). */
export function useAdminAction<V, R = unknown>(fn: (v: V) => Promise<R>, ok?: (r: R, v: V) => string | null) {
  const qc = useQueryClient();
  const errorText = useAdminErrorText();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      void qc.invalidateQueries({ queryKey: ["admin"] });
      void qc.invalidateQueries({ queryKey: ["play"] });
      const msg = ok?.(r, v);
      if (msg) toast.success(msg, { testId: "toast" });
    },
    onError: (e) => toast.error(errorText(e), { testId: "toast" }),
  });
}
