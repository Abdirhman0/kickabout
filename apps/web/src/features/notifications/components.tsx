import { intlLocale } from "../../lib/i18n.ts";
import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Bell, ChatsCircle, Checks, Clock, FilmSlate, SoccerBall, UserPlus, UsersThree } from "@phosphor-icons/react";
import type { NotificationDTO } from "@pw/contracts";
import { Button, cx, EmptyState, ErrorState, Sheet, Skeleton } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { relTime } from "../../lib/time.ts";

/** Server sends game times as local wall time "2026-12-01 17:00"; show them as "Tue 1 Dec, 17:00" in the reader's language. */
const WALL = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
function friendlyVars(vars: Record<string, unknown> | null | undefined) {
  if (!vars) return vars ?? undefined;
  const out: Record<string, unknown> = { ...vars };
  for (const [k, v] of Object.entries(vars)) {
    const m = typeof v === "string" ? WALL.exec(v) : null;
    if (!m) continue;
    const [y, mo, da, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
    const d = new Date(Date.UTC(y, mo - 1, da, h, mi));
    out[k] = new Intl.DateTimeFormat(intlLocale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(d);
  }
  return out;
}
import { useNotificationActions, useNotifications, useNotificationsLive, useUnreadCount } from "./api.ts";

function KindIcon({ kind }: { kind: string }) {
  const p = { size: 20, "aria-hidden": true } as const;
  if (kind === "user.followed") return <UserPlus {...p} />;
  if (kind === "clip.public") return <FilmSlate {...p} />;
  if (kind === "chat.messages") return <ChatsCircle {...p} />;
  if (kind === "game.startingSoon" || kind === "game.reminder") return <Clock {...p} />;
  if (kind === "goal") return <SoccerBall {...p} />;
  if (kind.startsWith("group.")) return <UsersThree {...p} />;
  return <Bell {...p} />;
}

function NotificationRow({ n, onOpen }: { n: NotificationDTO; onOpen?: () => void }) {
  const { t } = useTranslation(["notify", "play", "common"]);
  const navigate = useNavigate();
  const { markRead } = useNotificationActions();
  const unread = !n.readAt;
  const open = () => {
    if (unread) markRead.mutate(n.id);
    onOpen?.();
    void navigate({ to: n.url });
  };
  return (
    <li data-testid="notification" data-unread={unread || undefined}>
      <button
        type="button"
        onClick={open}
        className={cx(
          "flex min-h-14 w-full items-start gap-3 rounded-md px-3 py-3 text-start hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus",
          unread && "bg-brand/5",
        )}
      >
        <span className={cx("mt-0.5 grid size-9 shrink-0 place-items-center rounded-full", unread ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink-muted")}>
          <KindIcon kind={n.kind} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cx("text-base text-ink", unread ? "font-semibold" : "font-medium")}>{t(n.titleKey, friendlyVars(n.vars))}</span>
          <span className="text-sm text-ink-muted">{t(n.bodyKey, friendlyVars(n.vars))}</span>
          <span className="text-xs text-ink-muted">
            <time dateTime={n.createdAt}>{relTime(n.createdAt)}</time>
            {unread && <span className="ms-2 font-medium text-brand">{t("notify:new")}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

/** The list used by the bell's sheet and the notifications page. */
export function NotificationList({ limit = 30, onOpen, unreadOnly = false, paged = true }: { limit?: number; onOpen?: () => void; unreadOnly?: boolean; paged?: boolean }) {
  const { t } = useTranslation("notify");
  const q = useNotifications(unreadOnly, limit);
  if (q.isLoading)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  if (q.isError) return <ErrorState text={t("error")} retryLabel={t("retry")} onRetry={() => void q.refetch()} />;
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (!items.length) return <EmptyState icon={<Bell size={28} aria-hidden />} title={t("empty")} text={t("emptyText")} />;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-1" data-testid="notification-list">
        {items.map((n) => (
          <NotificationRow key={n.id} n={n} onOpen={onOpen} />
        ))}
      </ul>
      {paged && q.hasNextPage && (
        <Button variant="ghost" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t("loadMore")}
        </Button>
      )}
    </div>
  );
}

export function MarkAllRead() {
  const { t } = useTranslation("notify");
  const unread = useUnreadCount().data ?? 0;
  const { markAll } = useNotificationActions();
  return (
    <Button variant="ghost" size="sm" iconStart={<Checks size={18} />} disabled={!unread} loading={markAll.isPending} onClick={() => markAll.mutate()} data-testid="mark-all-read">
      {t("markAll")}
    </Button>
  );
}

/** Top bar bell: unread badge, opens the latest notifications in a sheet. */
export function NotificationBell() {
  const { t } = useTranslation(["notify", "common"]);
  const { data: me } = useMe();
  useNotificationsLive();
  const unread = useUnreadCount().data ?? 0;
  const [open, setOpen] = useState(false);
  if (!me) return null;
  const label = unread ? t("notify:bellUnread", { count: unread }) : t("notify:bell");
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        title={label}
        data-testid="notification-bell"
        className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink"
      >
        <Bell aria-hidden size={22} />
        {unread > 0 && (
          <span
            aria-hidden
            data-testid="notification-badge"
            className="absolute end-1 top-1 grid min-w-5 place-items-center rounded-full bg-action px-1 text-xs font-semibold leading-5 text-action-ink tabular-nums"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title={t("notify:title")}
        closeLabel={t("common:actions.close")}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MarkAllRead />
            <Link to="/you/notifications" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline-offset-4 hover:underline" data-testid="see-all-notifications">
              {t("notify:seeAll")}
            </Link>
          </div>
        }
      >
        {open && <NotificationList limit={15} paged={false} onOpen={() => setOpen(false)} />}
      </Sheet>
    </>
  );
}
