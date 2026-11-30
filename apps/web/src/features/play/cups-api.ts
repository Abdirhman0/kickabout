// Shared cups (server-side). Queries live under ["play","cups"] so `play.changed` events refresh them live (usePlayLive).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CupMemberDTO, CupPermissions, CupReportDTO, CupSummaryDTO } from "@pw/contracts";
import type { Cup, CupMatch } from "@pw/league/cup";
import { del, get, post, put } from "../../lib/api.ts";
import { useAction } from "./games-api.ts";

export type CupDetail = { id: string; version: number; cup: Cup; permissions: CupPermissions; members: CupMemberDTO[]; reports: CupReportDTO[] };

export const ck = {
  list: ["play", "cups"] as const,
  cup: (id: string) => ["play", "cups", id] as const,
};
const LIVE = { refetchOnWindowFocus: true, staleTime: 5_000, refetchInterval: 20_000 } as const;

export const useCupsList = () => useQuery({ ...LIVE, queryKey: ck.list, queryFn: () => get<CupSummaryDTO[]>("/cups") });
export const useCupDetail = (id: string | null) =>
  useQuery({ ...LIVE, queryKey: ck.cup(id ?? "none"), queryFn: () => get<CupDetail>(`/cups/${id}`), enabled: !!id });

/** Organizer/manager may enter any score; a captain only for matches of the team they lead. */
export function canEnterScore(p: CupPermissions, m: CupMatch): boolean {
  if (!m.homeId || !m.awayId) return false;
  return p.canScore || (!!p.captainOf && (m.homeId === p.captainOf || m.awayId === p.captainOf));
}

/** May decide a pending report: organizer/manager, or the captain of the OTHER team in that match. */
export function canDecideReport(p: CupPermissions, r: CupReportDTO, m: CupMatch | undefined): boolean {
  if (p.canScore) return true;
  return !!m && !!p.captainOf && p.captainOf !== r.reporterTeamId && (m.homeId === p.captainOf || m.awayId === p.captainOf);
}

export function useCupWrites(cupId: string | null, labels: { saved: string; reported: string; created: string; deleted: string; members: string; decided: string }) {
  const qc = useQueryClient();
  const set = (d: CupDetail) => {
    qc.setQueryData(ck.cup(d.id), d);
    void qc.invalidateQueries({ queryKey: ck.list });
  };
  const id = cupId ?? "none";
  return {
    create: useAction((cup: Cup) => post<CupDetail>("/cups/import", { cup }), { ok: labels.created, onSuccess: set }),
    remove: useAction(() => del<void>(`/cups/${id}`), { ok: labels.deleted, onSuccess: () => void qc.invalidateQueries({ queryKey: ck.list }) }),
    score: useAction(
      (v: { matchId: string; homeGoals: number; awayGoals: number; homePens: number | null; awayPens: number | null; version: number }) =>
        put<CupDetail & { status: "final" | "pending" }>(`/cups/${id}/matches/${v.matchId}/score`, v),
      { ok: (r) => (r.status === "pending" ? labels.reported : labels.saved), onSuccess: set },
    ),
    decide: useAction((v: { reportId: string; action: "confirm" | "reject" }) => post<CupDetail>(`/cups/${id}/reports/${v.reportId}`, { action: v.action }), { ok: labels.decided, onSuccess: set }),
    addMember: useAction((v: { userId: string; role: "manager" | "captain"; teamId?: string }) => post<CupDetail>(`/cups/${id}/members`, v), { ok: labels.members, onSuccess: set }),
    removeMember: useAction((userId: string) => del<CupDetail>(`/cups/${id}/members/${userId}`), { ok: labels.members, onSuccess: set }),
  };
}
