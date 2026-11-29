import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { SimMoment, SimMomentKind, SimProvider, SimSource } from "@pw/contracts";
import { Chip, cx, EmptyState, ErrorState, LoadingState } from "@pw/ui";
import { get, qs } from "../../lib/api.ts";
import { MomentGroups, simKeys } from "./MomentList.tsx";

const PROVIDERS: SimProvider[] = ["skillcorner", "metrica", "statsbomb", "pff"];
const KINDS: SimMomentKind[] = ["goal", "shot", "chance", "highlight", "freeze_frame"];

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  render,
}: {
  label: string;
  value: T | undefined;
  options: T[];
  onChange: (v: T | undefined) => void;
  render: (v: T | undefined) => string;
}) {
  const all: (T | undefined)[] = [undefined, ...options];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[12px] text-text-lo uppercase tracking-[0.04em] font-display" id={`seg-${label}`}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={`seg-${label}`} className="flex flex-wrap gap-1">
        {all.map((o) => {
          const on = o === value;
          return (
            <button
              key={o ?? "all"}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(o)}
              className={cx(
                "h-7 px-2 rounded-sm border text-[13px] transition-colors duration-[120ms]",
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-turf",
                on
                  ? "border-turf text-turf"
                  : "border-line text-text-md hover:text-text-hi hover:border-text-lo",
              )}
            >
              {render(o)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Explore → Historic Moments (PLAN §9.3): catalog with provider/kind filters and button-triggered replays. */
export function MomentsPage() {
  const { t } = useTranslation("sim");
  const [provider, setProvider] = useState<SimProvider | undefined>();
  const [kind, setKind] = useState<SimMomentKind | undefined>();
  const sources = useQuery({
    queryKey: simKeys.sources,
    queryFn: () => get<SimSource[]>("/sim/sources"),
    staleTime: 60_000,
  });
  const moments = useQuery({
    queryKey: simKeys.moments({ provider, kind }),
    queryFn: () => get<SimMoment[]>(`/sim/moments${qs({ provider, kind, limit: 500 })}`),
    staleTime: 30_000,
  });
  const available = new Set((sources.data ?? []).map((s) => s.provider));

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 sm:px-6 py-6 flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <div className="flex items-center gap-3">
          <h1 className="font-display uppercase tracking-[0.04em] text-[24px] leading-[1.1] text-text-hi">
            {t("pages.MomentsPage")}
          </h1>
          <Chip tone="info">{t("openData")}</Chip>
        </div>
        <p className="text-[14px] text-text-md">{t("subtitle")}</p>
      </header>
      <div className="flex flex-col gap-3 border-b border-line pb-4">
        <Segmented
          label={t("filters.provider")}
          value={provider}
          options={PROVIDERS.filter((p) => available.has(p))}
          onChange={setProvider}
          render={(v) => (v ? t(`provider.${v}`) : t("filters.all"))}
        />
        <Segmented
          label={t("filters.kind")}
          value={kind}
          options={KINDS}
          onChange={setKind}
          render={(v) => (v ? t(`kind.${v}`) : t("filters.all"))}
        />
      </div>
      {sources.isPending || moments.isPending ? (
        <LoadingState label={t("common:state.loading")} />
      ) : sources.isError || moments.isError ? (
        <ErrorState
          text={t("common:state.error")}
          retryLabel={t("common:state.retry")}
          onRetry={() => void Promise.all([sources.refetch(), moments.refetch()])}
        />
      ) : !sources.data.length ? (
        <EmptyState text={t("emptyCatalog")} />
      ) : !moments.data.length ? (
        <EmptyState text={t("empty")} />
      ) : (
        <MomentGroups sources={sources.data} moments={moments.data} />
      )}
    </div>
  );
}
