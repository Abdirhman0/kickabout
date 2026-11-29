import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Globe2, List, WifiOff } from "lucide-react";
import { LIVE_STATUSES } from "@pw/contracts";
import { Button, cx, LiveDot, LoadingState, ReplayBadge } from "@pw/ui";
import { GlobeBoundary } from "./globe/GlobeBoundary.tsx";
import { useFollows, useLiveView } from "./api.ts";
import { MatchDrawer } from "./drawer/MatchDrawer.tsx";
import { hasReplay } from "./liveState.ts";
import { ListView } from "./ListView.tsx";
import { useLive, useLiveSync } from "./store.ts";
import "./live.css";

const GlobeView = lazy(() => import("./globe/GlobeView.tsx"));

const hhmm = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(
    new Date(ms),
  );

/** "last updated hh:mm" when not on realtime (polling / offline / budget exhausted) — never an error screen. */
export function SyncStamp() {
  const { t } = useTranslation("live");
  const status = useLive((s) => s.status);
  const lastUpdated = useLive((s) => s.lastUpdated);
  if (status === "realtime" || status === "connecting") return null;
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[12px] text-text-lo"
      data-testid="sync-stamp"
      role="status"
    >
      {status === "offline" && <WifiOff size={14} strokeWidth={1.5} aria-hidden />}
      {lastUpdated ? t("sync.lastUpdated", { time: hhmm(lastUpdated) }) : t("sync.waiting")}
    </span>
  );
}

/** Followed fixture ids = followed fixtures + fixtures of followed teams/leagues (globe overlay priority, outlines). */
export function useFollowedFixtureIds(
  fixtures: { id: string; home: { id: string }; away: { id: string }; league: { id: string } }[],
) {
  const follows = useFollows();
  return useMemo(() => {
    const ids = new Set((follows.data ?? []).map((f) => f.entityId));
    return new Set(
      fixtures
        .filter((f) => ids.has(f.id) || ids.has(f.home.id) || ids.has(f.away.id) || ids.has(f.league.id))
        .map((f) => f.id),
    );
  }, [follows.data, fixtures]);
}

export function LivePage() {
  const { t } = useTranslation("live");
  useLiveSync();
  const search = useSearch({ from: "/matches" });
  const navigate = useNavigate({ from: "/matches" });
  const [view, setView] = useLiveView();
  const map = useLive((s) => s.fixtures);
  const loaded = useLive((s) => s.loaded);
  const fixtures = useMemo(() => Object.values(map), [map]);
  const followed = useFollowedFixtureIds(fixtures);
  const liveCount = fixtures.filter((f) => LIVE_STATUSES.includes(f.status)).length;
  const replay = hasReplay(fixtures);

  const open = useCallback(
    (id: string) => void navigate({ search: (s) => ({ ...s, fixture: id }) }),
    [navigate],
  );
  const close = useCallback(
    () => void navigate({ search: (s) => ({ ...s, fixture: undefined }) }),
    [navigate],
  );

  // globe failures (WebGL context lost, render errors, chunk/constructor errors) fall back to the list with a retry
  const [globeError, setGlobeError] = useState<string | null>(null);
  const [globeKey, setGlobeKey] = useState(0);
  const onFatal = useCallback((reason: string) => setGlobeError(reason), []);
  const list = (notice?: ReactNode) => (
    <div className="absolute inset-0 overflow-auto p-4">
      {notice}
      <div className={cx("max-w-[960px]", search.fixture && "lg:me-[440px]")}>
        <ListView fixtures={fixtures} selectedId={search.fixture} onOpen={open} />
      </div>
    </div>
  );
  const globeNotice = (retry: () => void) => (
    <div
      className="mb-4 flex items-center gap-3 text-[13px] text-text-md border border-line rounded-md px-3 py-2"
      role="status"
      data-testid="globe-fallback"
    >
      <span>{t("globe.failed")}</span>
      <Button size="sm" onClick={retry}>
        {t("globe.retry")}
      </Button>
    </div>
  );

  const toggle =
    "inline-flex items-center gap-1.5 h-7 px-2 text-[13px] rounded-sm focus-visible:outline-2 focus-visible:outline-turf";
  return (
    <div className="absolute inset-0 flex flex-col">
      <div className="h-11 shrink-0 flex items-center gap-3 px-4 border-b border-line bg-bg-0 relative z-10">
        <h1 className="font-display uppercase tracking-[0.04em] text-[20px]">{t("title")}</h1>
        <span
          className="inline-flex items-center gap-1.5 font-mono text-[13px] text-text-md"
          data-testid="live-count"
        >
          {liveCount > 0 && <LiveDot />}
          <span dir="ltr">{liveCount}</span>
          <span className="font-sans">{t("header.live", { count: liveCount })}</span>
        </span>
        {replay && <ReplayBadge label={t("common:replay.badge")} className="shrink-0" />}
        <SyncStamp />
        <div
          className="ms-auto flex items-center gap-0.5 border border-line rounded-sm p-0.5"
          role="radiogroup"
          aria-label={t("view.label")}
        >
          {(["globe", "list"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={view === v}
              data-testid={`view-${v}`}
              onClick={() => setView(v)}
              className={cx(toggle, view === v ? "bg-bg-2 text-text-hi" : "text-text-md hover:text-text-hi")}
            >
              {v === "globe" ? (
                <Globe2 size={16} strokeWidth={1.5} aria-hidden />
              ) : (
                <List size={16} strokeWidth={1.5} aria-hidden />
              )}
              <span className="hidden sm:inline">{t(`view.${v}`)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 min-h-0 relative">
        {!loaded ? (
          <div className="p-4">
            <LoadingState label={t("common:state.loading")} />
          </div>
        ) : view === "globe" && globeError ? (
          list(
            globeNotice(() => {
              setGlobeError(null);
              setGlobeKey((k) => k + 1);
            }),
          )
        ) : view === "globe" ? (
          <GlobeBoundary
            fallback={(reset) =>
              list(
                globeNotice(() => {
                  reset();
                  setGlobeKey((k) => k + 1);
                }),
              )
            }
          >
            <Suspense
              fallback={
                <div className="p-4">
                  <LoadingState label={t("globe.loading")} />
                </div>
              }
            >
              <GlobeView
                key={globeKey}
                fixtures={fixtures}
                followed={followed}
                onOpen={open}
                onFatal={onFatal}
              />
              {replay && (
                <div
                  className="absolute top-3 start-3 z-10 pointer-events-none"
                  data-testid="globe-replay-badge"
                >
                  <ReplayBadge label={t("common:replay.badge")} />
                </div>
              )}
              {!fixtures.length && (
                <p className="absolute top-3 inset-x-0 text-center text-[13px] text-text-md z-10 pointer-events-none">
                  {t("list.empty")}
                </p>
              )}
            </Suspense>
          </GlobeBoundary>
        ) : (
          list()
        )}
      </div>
      <MatchDrawer fixtureId={search.fixture} onClose={close} />
    </div>
  );
}
