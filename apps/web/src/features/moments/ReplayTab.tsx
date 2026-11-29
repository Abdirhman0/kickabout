import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { SimMoment, SimSource } from "@pw/contracts";
import { EmptyState, ErrorState, LoadingState } from "@pw/ui";
import { get } from "../../lib/api.ts";
import { MomentGroups, simKeys } from "./MomentList.tsx";

/**
 * 2D Replay tab content for the match detail drawer (§9.3).
 * Owned by the sim workstream; the live drawer renders it only when `simSourceId` is set.
 */
export function ReplayTab({ simSourceId }: { simSourceId: string }) {
  const { t } = useTranslation("sim");
  const sources = useQuery({
    queryKey: simKeys.sources,
    queryFn: () => get<SimSource[]>("/sim/sources"),
    staleTime: 60_000,
  });
  const moments = useQuery({
    queryKey: ["sim", "source-moments", simSourceId],
    queryFn: () => get<SimMoment[]>(`/sim/sources/${simSourceId}/moments`),
    staleTime: 30_000,
  });
  if (sources.isPending || moments.isPending) return <LoadingState label={t("common:state.loading")} />;
  if (sources.isError || moments.isError)
    return (
      <ErrorState
        text={t("common:state.error")}
        retryLabel={t("common:state.retry")}
        onRetry={() => void moments.refetch()}
      />
    );
  const source = sources.data.filter((s) => s.id === simSourceId);
  if (!source.length || !moments.data.length) return <EmptyState text={t("tab.empty")} />;
  return <MomentGroups sources={source} moments={moments.data} />;
}
