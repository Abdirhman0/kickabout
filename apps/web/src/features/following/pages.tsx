// Following lives in two places in v2: the "My matches" view on Matches (followed teams/leagues + their matches) and
// a card on the You tab. Both use FollowingPanel; push subscribe stays here.
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Bell, BellRinging, X } from "@phosphor-icons/react";
import type { FollowItem } from "@pw/contracts";
import { Button, buttonClass, EmptyState, Skeleton } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { useFollows, useFollowToggle } from "../live/api.ts";
import { enablePush, pushState, type PushState } from "./push.ts";

export function NotifyButton() {
  const { t } = useTranslation("live");
  const [state, setState] = useState<PushState | "busy" | "error">("default");
  useEffect(() => {
    void pushState().then(setState, () => setState("unsupported"));
  }, []);
  const on = state === "subscribed";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        variant={on ? "secondary" : "brand"}
        size="sm"
        disabled={on || state === "busy" || state === "unsupported" || state === "denied"}
        loading={state === "busy"}
        data-testid="enable-push"
        iconStart={on ? <BellRinging aria-hidden size={18} /> : <Bell aria-hidden size={18} />}
        onClick={() => {
          setState("busy");
          void enablePush().then(setState, () => setState("error"));
        }}
      >
        {on ? t("following.pushOn") : t("following.enablePush")}
      </Button>
      {state !== "default" && state !== "busy" && !on && (
        <span className="text-sm text-ink-muted" role="status">
          {t(`following.push.${state}`)}
        </span>
      )}
    </div>
  );
}

function Pinned({ items }: { items: FollowItem[] }) {
  const { t } = useTranslation("live");
  const toggle = useFollowToggle();
  const groups = (["team", "league", "fixture", "player"] as const)
    .map((type) => ({ type, items: items.filter((i) => i.entityType === type) }))
    .filter((g) => g.items.length);
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <div key={g.type} className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
          <span className="w-20 shrink-0 pt-2 text-sm text-ink-muted">{t(`following.type.${g.type}`)}</span>
          <ul className="flex flex-wrap gap-2">
            {g.items.map((i) => (
              <li key={i.entityId} className="inline-flex h-9 items-center gap-1 rounded-full border border-line bg-surface ps-3.5 pe-1 text-sm" data-testid="pinned">
                <span dir="auto">{i.label ?? i.shortLabel ?? i.entityId.slice(0, 8)}</span>
                <button
                  type="button"
                  className="relative inline-flex size-7 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink after:absolute after:-inset-2 after:content-['']"
                  aria-label={t("follow.unfollow", { name: i.label ?? "" })}
                  onClick={() => toggle.mutate({ entityType: i.entityType, entityId: i.entityId, follow: false })}
                >
                  <X aria-hidden size={14} weight="bold" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** Followed teams/leagues/matches as removable chips + goal-notification opt-in. Guests get a login prompt. */
export function FollowingPanel({ next = "/matches?view=mine" }: { next?: string }) {
  const { t } = useTranslation("live");
  const { data: me, isPending } = useMe();
  const follows = useFollows();
  if (isPending) return <Skeleton className="h-9 w-64" />;
  if (!me)
    return (
      <EmptyState
        className="py-0"
        text={t("following.loginPrompt")}
        action={
          <Link to="/auth/login" search={{ next }} className={buttonClass({ variant: "secondary", size: "sm" })} data-testid="following-login">
            {t("common:account.login")}
          </Link>
        }
      />
    );
  const items = follows.data ?? [];
  return (
    <div className="flex flex-col gap-4" data-testid="following-panel">
      {follows.isPending ? <Skeleton className="h-9 w-64" /> : !items.length ? <p className="text-base text-ink-muted">{t("following.empty")}</p> : <Pinned items={items} />}
      <NotifyButton />
    </div>
  );
}
