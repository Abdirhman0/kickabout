import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Star } from "@phosphor-icons/react";
import type { FollowBody } from "@pw/contracts";
import { cx } from "@pw/ui";
import { useMe } from "../../../lib/auth.ts";
import { isFollowing, useFollows, useFollowToggle } from "../api.ts";

/** Follow / unfollow a team, league or fixture (POST/DELETE /api/follows). Logged-out users go to login. */
export function FollowButton({ entityType, entityId, label, testId }: FollowBody & { label: string; testId?: string }) {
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
        "relative inline-flex h-9 max-w-full items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors duration-[var(--dur-quick)]",
        "after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] disabled:opacity-60",
        on ? "border-brand bg-brand-soft text-brand" : "border-line-strong/60 bg-surface text-ink hover:border-line-strong",
      )}
      title={on ? t("follow.unfollow", { name: label }) : t("follow.follow", { name: label })}
    >
      <Star aria-hidden size={16} weight={on ? "fill" : "regular"} />
      <span className="truncate max-w-[160px]" dir="auto">
        {label}
      </span>
    </button>
  );
}
