import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Bell, SoccerBall, Warning } from "@phosphor-icons/react";
import type { NotificationPayload } from "@pw/contracts";
import { EVENT_TYPES } from "@pw/contracts/consts";
import { Toaster, toast, useDocumentDir, useIsMobile } from "@pw/ui";
import { useMe } from "../lib/auth.ts";
import { claimToastKey, useToasts, type Toast } from "../lib/stores.ts";
import { realtime } from "../lib/ws.ts";

const icon = (tone: Toast["tone"]) =>
  tone === "goal" ? <SoccerBall size={22} weight="fill" className="text-ink" /> : tone === "warn" ? <Warning size={22} weight="fill" className="text-warning" /> : <Bell size={22} weight="fill" className="text-brand" />;

/**
 * Sonner toaster + bridges: (1) the app's `useToasts().push` queue (used by Live/Play/Dev), (2) the user's realtime
 * notification room (goals, Play updates). Toasts with a link open it on click.
 */
export function Toasts() {
  const { t } = useTranslation(["notify", "common"]);
  const { data: me } = useMe();
  const queue = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  const push = useToasts((s) => s.push);
  const navigate = useNavigate();
  const dir = useDocumentDir();
  const mobile = useIsMobile();

  useEffect(() => {
    for (const x of queue) {
      toast(x.title, {
        id: x.id,
        description: x.body,
        icon: icon(x.tone),
        duration: 6000,
        testId: "toast",
        action: x.href ? { label: t("common:actions.open"), onClick: () => void navigate({ to: x.href! }) } : undefined,
      });
      dismiss(x.id);
    }
  }, [queue, dismiss, navigate, t]);

  useEffect(() => {
    if (!me) return;
    return realtime.subscribe("user", (msg) => {
      if (msg.kind !== "event" || msg.envelope.type !== EVENT_TYPES.notification) return;
      const n = msg.envelope.payload as NotificationPayload;
      // goal toasts may already have been shown from the live room → dedupe by goal:{fixtureId}:{h}-{a}
      const fixtureId = /[?&]fixture=([0-9a-f-]{36})/.exec(n.url)?.[1];
      if (n.kind === "goal" && fixtureId && !claimToastKey(`goal:${fixtureId}:${n.vars.homeGoals ?? 0}-${n.vars.awayGoals ?? 0}`)) return;
      push({
        tone: n.kind === "goal" ? "goal" : n.kind.includes("declined") || n.kind.includes("expired") ? "warn" : "turf",
        title: t(n.titleKey, n.vars),
        body: t(n.bodyKey, n.vars),
        href: n.url,
      });
    });
  }, [me, push, t]);

  return <Toaster dir={dir} mobile={mobile} label={t("common:toasts")} />;
}
