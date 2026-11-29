import { lazy, Suspense, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tabs from "@radix-ui/react-tabs";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { cx, ErrorState, LoadingState, ReplayBadge, Scorebug } from "@pw/ui";
import { useFixtureDetail } from "../api.ts";
import { FollowButton } from "./FollowButton.tsx";
import { LineupsTab, OverviewTab, StatsTab } from "./tabs.tsx";
import { PulseTab } from "./PulseTab.tsx";

const ReplayTab = lazy(() => import("../../moments/ReplayTab.tsx").then((m) => ({ default: m.ReplayTab })));

const tabCls =
  "relative h-10 px-3 font-display uppercase tracking-[0.04em] text-[14px] text-text-md hover:text-text-hi outline-none " +
  "focus-visible:outline-2 focus-visible:outline-turf focus-visible:-outline-offset-2 " +
  "data-[state=active]:text-text-hi data-[state=active]:after:absolute data-[state=active]:after:inset-x-3 data-[state=active]:after:bottom-0 data-[state=active]:after:h-[2px] data-[state=active]:after:bg-turf";

/**
 * Match detail drawer (§11.4): 440 px, end side (right in LTR, left in RTL via logical `end-0`), URL `?fixture=id`.
 * Non-modal so the globe/list behind stays usable; Esc or the close button closes it.
 */
export function MatchDrawer({ fixtureId, onClose }: { fixtureId: string | undefined; onClose: () => void }) {
  const { t, i18n } = useTranslation("live");
  const q = useFixtureDetail(fixtureId);
  const [tab, setTab] = useState("overview");
  const d = q.data;
  return (
    <Dialog.Root open={!!fixtureId} onOpenChange={(o) => !o && onClose()} modal={false}>
      <Dialog.Portal>
        <Dialog.Content
          data-testid="match-drawer"
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className={cx(
            "fixed z-40 top-[52px] bottom-0 end-0 w-[440px] max-w-full bg-bg-0 border-s border-line flex flex-col",
            "motion-safe:animate-[pw-drawer_320ms_cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:animate-[pw-fade_200ms_linear]",
          )}
          aria-describedby={undefined}
        >
          <div className="flex items-start gap-2 p-4 border-b border-line">
            <div className="flex-1 min-w-0">
              <Dialog.Title className="text-[13px] text-text-md flex items-center gap-2 flex-wrap">
                <span dir="auto">{d ? d.league.name : t("drawer.title")}</span>
                {d && d.source !== "live" && <ReplayBadge label={t("common:replay.badge")} />}
              </Dialog.Title>
            </div>
            <Dialog.Close
              className="size-8 inline-flex items-center justify-center rounded-sm text-text-md hover:text-text-hi hover:bg-bg-2 focus-visible:outline-2 focus-visible:outline-turf"
              aria-label={t("common:actions.close")}
              data-testid="drawer-close"
            >
              <X size={16} strokeWidth={1.5} />
            </Dialog.Close>
          </div>
          {q.isPending ? (
            <div className="p-4">
              <LoadingState label={t("common:state.loading")} />
            </div>
          ) : !d ? (
            <div className="p-4">
              <ErrorState
                text={t("drawer.error")}
                retryLabel={t("common:state.retry")}
                onRetry={() => void q.refetch()}
              />
            </div>
          ) : (
            <>
              <div className="px-4 pt-4 pb-3 border-b border-line flex flex-col items-center gap-3">
                <Scorebug
                  fixture={d}
                  size="lg"
                  locale={i18n.language}
                  replayLabel={t("common:replay.badge")}
                  className="max-w-full"
                />
                {d.lastEvent && (
                  <p className="text-[13px] text-text-md" dir="auto">
                    {d.lastEvent}
                  </p>
                )}
                <div className="flex flex-wrap justify-center gap-2">
                  <FollowButton
                    entityType="fixture"
                    entityId={d.id}
                    label={t("follow.match")}
                    testId="follow-fixture"
                  />
                  <FollowButton
                    entityType="team"
                    entityId={d.home.id}
                    label={d.home.name}
                    testId="follow-home"
                  />
                  <FollowButton
                    entityType="team"
                    entityId={d.away.id}
                    label={d.away.name}
                    testId="follow-away"
                  />
                  <FollowButton
                    entityType="league"
                    entityId={d.league.id}
                    label={d.league.name}
                    testId="follow-league"
                  />
                </div>
              </div>
              <Tabs.Root
                value={tab}
                onValueChange={setTab}
                dir={i18n.dir()}
                className="flex-1 min-h-0 flex flex-col"
              >
                <Tabs.List
                  className="flex border-b border-line px-1 overflow-x-auto shrink-0"
                  aria-label={t("drawer.tabs")}
                >
                  <Tabs.Trigger value="overview" className={tabCls} data-testid="tab-overview">
                    {t("drawer.overview")}
                  </Tabs.Trigger>
                  <Tabs.Trigger value="stats" className={tabCls} data-testid="tab-stats">
                    {t("drawer.stats")}
                  </Tabs.Trigger>
                  <Tabs.Trigger value="lineups" className={tabCls} data-testid="tab-lineups">
                    {t("drawer.lineups")}
                  </Tabs.Trigger>
                  <Tabs.Trigger value="pulse" className={tabCls} data-testid="tab-pulse">
                    {t("drawer.pulse")}
                  </Tabs.Trigger>
                  {d.simSourceId && (
                    <Tabs.Trigger value="replay" className={tabCls} data-testid="tab-replay">
                      {t("drawer.replay2d")}
                    </Tabs.Trigger>
                  )}
                </Tabs.List>
                <div className="flex-1 min-h-0 overflow-auto p-4">
                  <Tabs.Content value="overview" className="outline-none">
                    <OverviewTab d={d} />
                  </Tabs.Content>
                  <Tabs.Content value="stats" className="outline-none">
                    <StatsTab d={d} />
                  </Tabs.Content>
                  <Tabs.Content value="lineups" className="outline-none">
                    <LineupsTab d={d} />
                  </Tabs.Content>
                  <Tabs.Content value="pulse" className="outline-none">
                    {tab === "pulse" && <PulseTab d={d} />}
                  </Tabs.Content>
                  {d.simSourceId && (
                    <Tabs.Content value="replay" className="outline-none">
                      <Suspense fallback={<LoadingState label={t("common:state.loading")} />}>
                        {tab === "replay" && <ReplayTab simSourceId={d.simSourceId} />}
                      </Suspense>
                    </Tabs.Content>
                  )}
                </div>
              </Tabs.Root>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
