import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Star } from "lucide-react";
import type { FollowBody } from "@pw/contracts";
import { cx } from "@pw/ui";
import { useMe } from "../../../lib/auth.ts";
import { isFollowing, useFollows, useFollowToggle } from "../api.ts";

/** Follow / unfollow a team, league or fixture (POST/DELETE /api/follows). Logged-out users go to login. */
export function FollowButton({
  entityType,
  entityId,
  label,
  testId,
}: FollowBody & { label: string; testId?: string }) {
  const { t } = useTranslation("live");
  const { data: me } = useMe();
  const follows = useFollows();
  const toggle = useFollowToggle();
  const navigate = useNavigate();
  const on = isFollowing(follows.data, entityType, entityId);
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={on}
      disabled={toggle.isPending}
      onClick={() => {
        if (!me) {
          void navigate({ to: "/auth/login", search: { next: location.pathname + location.search } });
          return;
        }
        toggle.mutate({ entityType, entityId, follow: !on });
      }}
      className={cx(
        "inline-flex items-center gap-1.5 h-7 px-2 rounded-sm border text-[13px] transition-colors duration-[120ms]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-turf disabled:opacity-60",
        on ? "border-turf/50 text-turf" : "border-line text-text-md hover:text-text-hi hover:border-text-lo",
      )}
      title={on ? t("follow.unfollow", { name: label }) : t("follow.follow", { name: label })}
    >
      <Star size={14} strokeWidth={1.5} aria-hidden fill={on ? "currentColor" : "none"} />
      <span className="truncate max-w-[140px]" dir="auto">
        {label}
      </span>
    </button>
  );
}
