import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Bell, BellRing, X } from "lucide-react";
import type { FollowItem } from "@pw/contracts";
import { Button, EmptyState, LoadingState, ReplayBadge, Scorebug, SectionTitle } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { useFollows, useFollowToggle } from "../live/api.ts";
import { hasReplay, markerState } from "../live/liveState.ts";
import { SyncStamp } from "../live/pages.tsx";
import { useLive, useLiveSync } from "../live/store.ts";
import { enablePush, pushState, type PushState } from "./push.ts";

function NotifyButton() {
  const { t } = useTranslation("live");
  const [state, setState] = useState<PushState | "busy" | "error">("default");
  useEffect(() => {
    void pushState().then(setState, () => setState("unsupported"));
  }, []);
  const on = state === "subscribed";
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <Button
        variant={on ? "secondary" : "primary"}
        size="sm"
        disabled={on || state === "busy" || state === "unsupported" || state === "denied"}
        data-testid="enable-push"
        onClick={() => {
          setState("busy");
          void enablePush().then(setState, () => setState("error"));
        }}
      >
        {on ? <BellRing size={16} strokeWidth={1.5} aria-hidden /> : <Bell size={16} strokeWidth={1.5} aria-hidden />}
        {on ? t("following.pushOn") : t("following.enablePush")}
      </Button>
      {state !== "default" && state !== "busy" && !on && <span className="text-[13px] text-text-md" role="status">{t(`following.push.${state}`)}</span>}
    </div>
  );
}

function Pinned({ items }: { items: FollowItem[] }) {
  const { t } = useTranslation("live");
  const toggle = useFollowToggle();
  const groups = (["team", "league", "fixture", "player"] as const).map((type) => ({ type, items: items.filter((i) => i.entityType === type) })).filter((g) => g.items.length);
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <div key={g.type} className="flex items-start gap-3">
          <span className="w-20 shrink-0 pt-1 text-[12px] uppercase tracking-[0.04em] text-text-lo">{t(`following.type.${g.type}`)}</span>
          <ul className="flex flex-wrap gap-2">
            {g.items.map((i) => (
              <li key={i.entityId} className="inline-flex items-center gap-1 h-7 ps-2 pe-1 rounded-sm border border-line bg-bg-1 text-[13px]" data-testid="pinned">
                <span dir="auto">{i.label ?? i.shortLabel ?? i.entityId.slice(0, 8)}</span>
                <button
                  type="button"
                  className="size-5 inline-flex items-center justify-center rounded-sm text-text-lo hover:text-text-hi hover:bg-bg-2"
                  aria-label={t("follow.unfollow", { name: i.label ?? "" })}
                  onClick={() => toggle.mutate({ entityType: i.entityType, entityId: i.entityId, follow: false })}
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Following tab (§1.2): pinned teams/leagues/fixtures, live cards of their matches, push opt-in. */
export function FollowingPage() {
  const { t, i18n } = useTranslation("live");
  const { data: me, isPending: mePending } = useMe();
  useLiveSync();
  const follows = useFollows();
  const map = useLive((s) => s.fixtures);
  const goals = useLive((s) => s.goals);
  const items = useMemo(() => follows.data ?? [], [follows.data]);
  const matches = useMemo(() => {
    const ids = new Set(items.map((i) => i.entityId));
    const rank = { live: 0, upcoming: 1, finished: 2 } as const;
    return Object.values(map)
      .filter((f) => ids.has(f.id) || ids.has(f.home.id) || ids.has(f.away.id) || ids.has(f.league.id))
      .sort((a, b) => rank[markerState(a)] - rank[markerState(b)] || a.kickoffUtc.localeCompare(b.kickoffUtc));
  }, [items, map]);

  if (mePending) return <div className="p-6"><LoadingState label={t("common:state.loading")} /></div>;
  if (!me)
    return (
      <div className="p-6 max-w-[960px]">
        <h1 className="font-display uppercase tracking-[0.04em] text-[24px] mb-2">{t("pages.FollowingPage")}</h1>
        <EmptyState
          text={t("following.loginPrompt")}
          action={<Link to="/auth/login" search={{ next: "/following" }} className="text-info hover:underline">{t("common:account.login")}</Link>}
        />
      </div>
    );

  return (
    <div className="p-4 sm:p-6 max-w-[960px] flex flex-col gap-8">
      <div className="flex items-center gap-3 flex-wrap">
        <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.FollowingPage")}</h1>
        {hasReplay(matches) && <ReplayBadge label={t("common:replay.badge")} />}
        <SyncStamp />
        <div className="ms-auto">
          <NotifyButton />
        </div>
      </div>
      {follows.isPending ? (
        <LoadingState label={t("common:state.loading")} />
      ) : !items.length ? (
        <EmptyState text={t("following.empty")} action={<Link to="/live" search={{ view: "list" }} className="text-info hover:underline">{t("following.browse")}</Link>} />
      ) : (
        <>
          <section>
            <SectionTitle>{t("following.pinned")}</SectionTitle>
            <Pinned items={items} />
          </section>
          <section>
            <SectionTitle>{t("following.matches")}</SectionTitle>
            {!matches.length ? (
              <EmptyState text={t("following.noMatches")} action={<Link to="/live" className="text-info hover:underline">{t("following.browse")}</Link>} />
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2" data-testid="following-matches">
                {matches.map((f) => (
                  <li key={f.id}>
                    <Link
                      to="/live"
                      search={{ fixture: f.id }}
                      className="flex flex-col gap-1.5 p-3 rounded-md border border-line bg-bg-1 hover:border-text-lo focus-visible:outline-2 focus-visible:outline-turf"
                    >
                      <span className="text-[12px] text-text-lo" dir="auto">{f.league.name}</span>
                      <Scorebug fixture={f} size="md" locale={i18n.language} replayLabel={t("common:replay.badge")} goalFlash={Date.now() - (goals[f.id] ?? 0) < 3000} />
                      {f.lastEvent && <span className="text-[12px] text-text-md truncate" dir="auto">{f.lastEvent}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
