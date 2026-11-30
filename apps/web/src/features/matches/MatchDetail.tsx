import { lazy, Suspense, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "@phosphor-icons/react";
import type { FixtureDetail } from "@pw/contracts";
import { cx, ErrorState, LoadingState, ReplayBadge, ScoreBlock, Sheet, Skeleton, Tabs, TeamCrest, type MatchState as KitState } from "@pw/ui";
import { useFixtureDetail } from "../live/api.ts";
import { FollowButton } from "../live/drawer/FollowButton.tsx";
import { LineupsTab, OverviewTab, StatsTab } from "../live/drawer/tabs.tsx";
import { PulseTab } from "../live/drawer/PulseTab.tsx";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { clockText, competitionOf, kickoffTime, matchState, type MatchFixture } from "./model.ts";

const ReplayTab = lazy(() => import("../moments/ReplayTab.tsx").then((m) => ({ default: m.ReplayTab })));

type H2H = { id: string; dateUtc: string; competition: string | null; homeName: string; awayName: string; homeLogo: string | null; awayLogo: string | null; homeGoals: number | null; awayGoals: number | null };
type Detail = FixtureDetail & MatchFixture & { h2h?: H2H[] | null };

const kitState = (f: MatchFixture): KitState => {
  const s = matchState(f);
  return s === "live" ? (f.status === "HT" ? "paused" : "live") : s === "finished" ? "finished" : s === "off" ? "postponed" : "scheduled";
};

function H2HTab({ d }: { d: Detail }) {
  const { t, i18n } = useTranslation("matches");
  const games = d.h2h ?? [];
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", numberingSystem: "latn" });
  return (
    <ul className="flex flex-col divide-y divide-line" data-testid="h2h" aria-label={t("detail.h2h")}>
      {games.map((g) => (
        <li key={g.id} className="flex min-h-14 items-center gap-3 py-2">
          <span className="w-24 shrink-0 text-sm text-ink-muted">
            {date.format(new Date(g.dateUtc))}
            {g.competition && <span className="block truncate text-xs" dir="auto">{g.competition}</span>}
          </span>
          <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-end">
            <span className="truncate" dir="auto">{g.homeName}</span>
            <TeamCrest name={g.homeName} logoUrl={g.homeLogo} size={22} />
          </span>
          <span className="w-14 shrink-0 text-center font-score text-xl font-bold tabular-nums" dir="ltr">
            {g.homeGoals ?? "–"}–{g.awayGoals ?? "–"}
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <TeamCrest name={g.awayName} logoUrl={g.awayLogo} size={22} />
            <span className="truncate" dir="auto">{g.awayName}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Header (logos + score) + follow buttons + tabs. Shared by the sheet (list/globe) and the full page. */
export function MatchDetailBody({ d, page }: { d: Detail; page?: boolean }) {
  const { t, i18n } = useTranslation("matches");
  const { t: tl } = useTranslation("live");
  const [tab, setTab] = useState("overview");
  const comp = competitionOf(d);
  const state = matchState(d);
  const items = [
    { value: "overview", label: tl("drawer.overview"), "data-testid": "tab-overview", content: <OverviewTab d={d} /> },
    { value: "lineups", label: tl("drawer.lineups"), "data-testid": "tab-lineups", content: <LineupsTab d={d} /> },
    { value: "stats", label: tl("drawer.stats"), "data-testid": "tab-stats", content: <StatsTab d={d} /> },
    { value: "pulse", label: tl("drawer.pulse"), "data-testid": "tab-pulse", content: tab === "pulse" ? <PulseTab d={d} /> : null },
    ...(d.h2h?.length ? [{ value: "h2h", label: t("detail.h2h"), "data-testid": "tab-h2h", content: <H2HTab d={d} /> }] : []),
    ...(d.simSourceId
      ? [
          {
            value: "replay",
            label: tl("drawer.replay2d"),
            "data-testid": "tab-replay",
            content: <Suspense fallback={<LoadingState label={t("common:state.loading")} />}>{tab === "replay" && <ReplayTab simSourceId={d.simSourceId} />}</Suspense>,
          },
        ]
      : []),
  ];
  return (
    <div className="flex flex-col gap-5">
      <div className={cx("flex flex-col gap-4", page && "rounded-xl border border-line bg-surface p-5 shadow-sm desk:p-8")}>
        <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
          <TeamCrest name={comp.name} logoUrl={comp.logoUrl} size={20} />
          <span dir="auto">{comp.name}</span>
          {d.round && <span dir="auto">{d.round}</span>}
          {d.source !== "live" && <ReplayBadge label={t("common:replay.badge")} />}
        </div>
        <ScoreBlock
          home={d.home}
          away={d.away}
          homeGoals={d.homeGoals}
          awayGoals={d.awayGoals}
          state={kitState(d)}
          status={state === "upcoming" ? (d.statusLong ?? tl("drawer.kickoff")) : clockText(d, i18n.language)}
          kickoff={kickoffTime(d.kickoffUtc, i18n.language)}
        />
        {d.lastEvent && state === "live" && (
          <p className="text-center text-sm text-ink-muted" dir="auto">
            {d.lastEvent}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <FollowButton entityType="fixture" entityId={d.id} label={tl("follow.match")} testId="follow-fixture" />
          <FollowButton entityType="team" entityId={d.home.id} label={d.home.name} testId="follow-home" />
          <FollowButton entityType="team" entityId={d.away.id} label={d.away.name} testId="follow-away" />
          <FollowButton entityType="league" entityId={comp.id} label={comp.name} testId="follow-league" />
        </div>
      </div>
      <Tabs items={items} value={tab} onValueChange={setTab} label={tl("drawer.tabs")} />
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col items-center gap-4 py-4" aria-hidden>
      <div className="flex w-full items-center justify-between gap-4">
        <Skeleton className="size-14" rounded="full" />
        <Skeleton className="h-12 w-28" />
        <Skeleton className="size-14" rounded="full" />
      </div>
      <Skeleton className="h-9 w-3/4" />
      <Skeleton className="h-40 w-full" rounded="lg" />
    </div>
  );
}

/** Match sheet: bottom sheet on phones, side panel at the inline end on desktop (opened from the list or the globe). */
export function MatchSheet({ fixtureId, onClose }: { fixtureId: string | undefined; onClose: () => void }) {
  const { t } = useTranslation("matches");
  const q = useFixtureDetail(fixtureId);
  const d = q.data as Detail | undefined;
  return (
    <Sheet
      open={!!fixtureId}
      onOpenChange={(o) => !o && onClose()}
      title={d ? `${d.home.name} – ${d.away.name}` : t("detail.title")}
      closeLabel={t("common:actions.close")}
    >
      <div data-testid="match-drawer">
        {q.isPending ? (
          <DetailSkeleton />
        ) : !d ? (
          <ErrorState text={t("live:drawer.error")} retryLabel={t("common:state.retry")} onRetry={() => void q.refetch()} />
        ) : (
          <>
            <MatchDetailBody d={d} />
            <Link to="/matches/$id" params={{ id: d.id }} className="mt-6 inline-flex min-h-11 items-center text-base font-medium text-brand hover:underline" data-testid="open-match-page">
              {t("detail.openPage")}
            </Link>
          </>
        )}
      </div>
    </Sheet>
  );
}

/** `/matches/$id`: full page (deep links, desktop list clicks). */
export function MatchPage({ id }: { id: string }) {
  const { t } = useTranslation("matches");
  const q = useFixtureDetail(id);
  const d = q.data as Detail | undefined;
  useDocumentTitle(d ? `${d.home.name} – ${d.away.name}` : t("detail.title"));
  return (
    <div className="mx-auto w-full max-w-[880px] px-4 pb-16 pt-4 desk:px-6 desk:pt-8" data-testid="match-page">
      <Link to="/matches" className="mb-4 inline-flex min-h-11 items-center gap-2 text-base font-medium text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden size={18} className="rtl:-scale-x-100" />
        {t("detail.back")}
      </Link>
      <h1 className="sr-only">{d ? `${d.home.name} – ${d.away.name}` : t("detail.title")}</h1>
      {q.isPending ? (
        <DetailSkeleton />
      ) : !d ? (
        <ErrorState text={t("live:drawer.error")} retryLabel={t("common:state.retry")} onRetry={() => void q.refetch()} />
      ) : (
        <MatchDetailBody d={d} page />
      )}
    </div>
  );
}
