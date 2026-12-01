import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Card, EmptyState, Toggle, buttonClass } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { Page } from "../../shell/Page.tsx";
import { useNotificationsLive } from "./api.ts";
import { MarkAllRead, NotificationList } from "./components.tsx";

/** /you/notifications — every notification, newest first, with "unread only" and "mark all as read". */
export function NotificationsPage() {
  const { t } = useTranslation(["notify", "common"]);
  const { data: me, isLoading } = useMe();
  const [unreadOnly, setUnreadOnly] = useState(false);
  useNotificationsLive();
  if (!isLoading && !me)
    return (
      <Page title={t("notify:title")} width="sm">
        <EmptyState
          text={t("notify:emptyText")}
          action={
            <Link to="/auth/login" search={{ next: "/you/notifications" }} className={buttonClass({ variant: "primary" })}>
              {t("common:account.login")}
            </Link>
          }
        />
      </Page>
    );
  return (
    <Page title={t("notify:title")} width="sm" back={{ to: "/you", label: t("common:nav.you") }} action={<MarkAllRead />}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-[200px] flex-1">
          <Toggle checked={unreadOnly} onChange={setUnreadOnly} label={t("notify:unreadOnly")} />
        </div>
        <Link to="/you" hash="settings" className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline-offset-4 hover:underline">
          {t("notify:settingsLink")}
        </Link>
      </div>
      <Card className="p-2" data-testid="notifications-page">
        <NotificationList unreadOnly={unreadOnly} />
      </Card>
    </Page>
  );
}
