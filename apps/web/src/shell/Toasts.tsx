import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { NotificationPayload } from "@pw/contracts";
import { EVENT_TYPES } from "@pw/contracts/consts";
import { cx } from "@pw/ui";
import { useMe } from "../lib/auth.ts";
import { claimToastKey, useToasts } from "../lib/stores.ts";
import { realtime } from "../lib/ws.ts";

const tone = { goal: "border-s-goal", info: "border-s-info", warn: "border-s-warn", turf: "border-s-turf" } as const;

/** Subscribes to the user room and shows in-app toasts for notifications (goals, Play updates). */
export function Toasts() {
  const { t } = useTranslation(["notify", "common"]);
  const { data: me } = useMe();
  const { toasts, push, dismiss } = useToasts();
  const navigate = useNavigate();

  useEffect(() => {
    if (!me) return;
    return realtime.subscribe("user", (m) => {
      if (m.kind !== "event" || m.envelope.type !== EVENT_TYPES.notification) return;
      const n = m.envelope.payload as NotificationPayload;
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

  return (
    <div className="fixed bottom-4 end-4 z-[60] flex flex-col gap-2 w-[340px]" aria-live="polite" role="region" aria-label="Notifications">
      {toasts.map((x) => (
        <div key={x.id} data-testid="toast" className={cx("bg-bg-1 border border-line border-s-2 rounded-md p-3 flex gap-2 items-start", tone[x.tone])}>
          <button type="button" className="flex-1 text-start" onClick={() => x.href && void navigate({ to: x.href })}>
            <div className="font-display uppercase tracking-[0.04em] text-[16px] text-text-hi" dir="auto">{x.title}</div>
            {x.body && <div className="text-[13px] text-text-md mt-0.5" dir="auto">{x.body}</div>}
          </button>
          <button type="button" onClick={() => dismiss(x.id)} aria-label={t("common:actions.close")} className="text-text-lo hover:text-text-hi">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>
      ))}
    </div>
  );
}
