import { memo, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { FixtureSummary } from "@pw/contracts";
import { cx, EmptyState, Scorebug } from "@pw/ui";
import { groupByLeague } from "./liveState.ts";
import { useLive } from "./store.ts";

const FLASH_MS = 3_000;

/** Re-renders while any goal flash is active so it switches off after FLASH_MS. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** One row; memoised so a delta for one fixture re-renders one row (≈ 13 updates/s at 60× replay). */
const Row = memo(function Row({
  f,
  flash,
  selected,
  onOpen,
  locale,
  replayLabel,
}: {
  f: FixtureSummary;
  flash: boolean;
  selected: boolean;
  onOpen: (id: string) => void;
  locale: string;
  replayLabel: string;
}) {
  return (
    <li id={`fx-${f.id}`}>
      <button
        type="button"
        data-testid="live-row"
        data-fixture-id={f.id}
        onClick={() => onOpen(f.id)}
        aria-current={selected ? "true" : undefined}
        className={cx(
          "w-full flex items-center gap-4 min-h-11 px-2 border-b border-line text-start hover:bg-bg-1 focus-visible:outline-2 focus-visible:outline-turf focus-visible:-outline-offset-2",
          selected && "bg-bg-1",
        )}
      >
        <Scorebug fixture={f} size="md" locale={locale} replayLabel={replayLabel} goalFlash={flash} />
        <span className="ms-auto hidden md:block truncate text-[13px] text-text-md max-w-[40%]" dir="auto">
          {f.lastEvent ?? f.venue?.name ?? ""}
        </span>
      </button>
    </li>
  );
});

/** Dense scoreboard grouped by league (§1.2) — same data as the globe. */
export function ListView({
  fixtures,
  selectedId,
  onOpen,
}: {
  fixtures: FixtureSummary[];
  selectedId?: string;
  onOpen: (id: string) => void;
}) {
  const { t, i18n } = useTranslation("live");
  const goals = useLive((s) => s.goals);
  const groups = useMemo(() => groupByLeague(fixtures), [fixtures]);
  const anyFlash = Object.values(goals).some((at) => Date.now() - at < FLASH_MS);
  const now = useNow(anyFlash);

  useEffect(() => {
    if (!selectedId) return;
    document.getElementById(`fx-${selectedId}`)?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  if (!fixtures.length) return <EmptyState text={t("list.empty")} />;
  return (
    <div className="flex flex-col gap-6" data-testid="live-list">
      {groups.map((g) => (
        <section key={g.league.id} aria-labelledby={`lg-${g.league.id}`}>
          <h2 id={`lg-${g.league.id}`} className="flex items-baseline gap-2 border-b border-line pb-1.5 mb-1">
            <span className="font-display uppercase tracking-[0.04em] text-[16px] text-text-hi">
              {g.league.name}
            </span>
            {g.league.countryIso2 && (
              <span className="font-mono text-[12px] text-text-lo">{g.league.countryIso2}</span>
            )}
            <span className="ms-auto font-mono text-[12px] text-text-lo" dir="ltr">
              {g.fixtures.length}
            </span>
          </h2>
          <ul className="flex flex-col">
            {g.fixtures.map((f) => {
              const flash = now - (goals[f.id] ?? 0) < FLASH_MS;
              return (
                <Row
                  key={f.id}
                  f={f}
                  flash={flash}
                  selected={selectedId === f.id}
                  onOpen={onOpen}
                  locale={i18n.language}
                  replayLabel={t("common:replay.badge")}
                />
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
