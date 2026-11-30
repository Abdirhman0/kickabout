import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { SimMoment, SimMomentKind, SimProvider, SimSource } from "@pw/contracts";
import { Chip, EmptyState, ErrorState, Skeleton } from "@pw/ui";
import { get, qs } from "../../lib/api.ts";
import { Page } from "../../shell/Page.tsx";
import { MomentGroups, simKeys } from "./MomentList.tsx";

const PROVIDERS: SimProvider[] = ["skillcorner", "metrica", "statsbomb", "pff"];
const KINDS: SimMomentKind[] = ["goal", "shot", "chance", "highlight", "freeze_frame"];

/** One filter row: "All" + options as toggle chips (radio semantics). */
function FilterRow<T extends string>({ label, value, options, onChange, render }: {
  label: string;
  value: T | undefined;
  options: T[];
  onChange: (v: T | undefined) => void;
  render: (v: T | undefined) => string;
}) {
  const all: (T | undefined)[] = [undefined, ...options];
  return (
    <div className="flex flex-col gap-2 desk:flex-row desk:items-center desk:gap-4">
      <span className="w-32 shrink-0 text-sm font-medium text-ink-muted" id={`flt-${label}`}>
        {label}
      </span>
      <div role="group" aria-labelledby={`flt-${label}`} className="flex flex-wrap gap-2">
        {all.map((o) => (
          <Chip key={o ?? "all"} selected={o === value} onClick={() => onChange(o)}>
            {render(o)}
          </Chip>
        ))}
      </div>
    </div>
  );
}

/** Discover → Historic Moments (PLAN §9.3): card grid with provider/kind filters and button-triggered replays. */
export function MomentsPage() {
  const { t } = useTranslation("sim");
  const { t: td } = useTranslation("discover");
  const [provider, setProvider] = useState<SimProvider | undefined>();
  const [kind, setKind] = useState<SimMomentKind | undefined>();
  const sources = useQuery({ queryKey: simKeys.sources, queryFn: () => get<SimSource[]>("/sim/sources"), staleTime: 60_000 });
  const moments = useQuery({
    queryKey: simKeys.moments({ provider, kind }),
    queryFn: () => get<SimMoment[]>(`/sim/moments${qs({ provider, kind, limit: 500 })}`),
    staleTime: 30_000,
  });
  const available = new Set((sources.data ?? []).map((s) => s.provider));

  return (
    <Page title={t("pages.MomentsPage")} lead={t("subtitle")} width="lg" back={{ to: "/discover", label: td("common.backToDiscover") }}>
      <div className="mb-8 flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 shadow-sm desk:p-5">
        <FilterRow
          label={t("filters.provider")}
          value={provider}
          options={PROVIDERS.filter((p) => available.has(p))}
          onChange={setProvider}
          render={(v) => (v ? t(`provider.${v}`) : t("filters.all"))}
        />
        <FilterRow label={t("filters.kind")} value={kind} options={KINDS} onChange={setKind} render={(v) => (v ? t(`kind.${v}`) : t("filters.all"))} />
      </div>
      {sources.isPending || moments.isPending ? (
        <div aria-busy="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <span className="sr-only">{t("common:state.loading")}</span>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-40" rounded="lg" />
          ))}
        </div>
      ) : sources.isError || moments.isError ? (
        <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void Promise.all([sources.refetch(), moments.refetch()])} />
      ) : !sources.data.length ? (
        <EmptyState text={t("emptyCatalog")} />
      ) : !moments.data.length ? (
        <EmptyState
          text={t("empty")}
          action={
            <Chip
              onClick={() => {
                setKind(undefined);
                setProvider(undefined);
              }}
            >
              {t("filters.reset")}
            </Chip>
          }
        />
      ) : (
        <MomentGroups sources={sources.data} moments={moments.data} />
      )}
    </Page>
  );
}
