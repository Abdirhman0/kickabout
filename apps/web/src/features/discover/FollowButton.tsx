// Follow / unfollow a person. Every FollowButton on a screen reads one shared query (the ids I follow), so they stay
// in sync and update optimistically. Guests get a sign-in prompt; your own id renders nothing.
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Check, UserPlus } from "@phosphor-icons/react";
import { Button, buttonClass, cx, Dialog, toast } from "@pw/ui";
import { ApiError } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";
import { useFollowingIds, useFollowToggle } from "../social/api.ts";

export type FollowButtonProps = {
  /** The person to follow (a Play user id). */
  userId: string;
  /** For the accessible label, e.g. "Follow Badr". */
  displayName: string;
  /** Compact chip on cards vs. a full-size button. */
  size?: "sm" | "md";
  className?: string;
  /** stretch to the container width */
  block?: boolean;
};

/** Keep it OUTSIDE any surrounding <a>/<Link> (it is its own button). */
export function FollowButton({ userId, displayName, size = "sm", className, block }: FollowButtonProps) {
  const { t } = useTranslation("social");
  const { data: me, isLoading } = useMe();
  const ids = useFollowingIds(!!me);
  const toggle = useFollowToggle();
  const [hover, setHover] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const path = typeof window === "undefined" ? "/" : window.location.pathname;

  if (isLoading || me?.id === userId) return null;
  const btnSize = size === "md" ? "md" : "sm";

  if (!me) {
    return (
      <>
        <Button
          variant="brand"
          size={btnSize}
          block={block}
          className={className}
          iconStart={<UserPlus aria-hidden size={16} />}
          onClick={() => setPrompt(true)}
          aria-label={t("follow.followName", { name: displayName })}
          data-testid="follow-button"
        >
          {t("follow.follow")}
        </Button>
        <Dialog
          open={prompt}
          onOpenChange={setPrompt}
          title={t("follow.signInTitle")}
          description={t("follow.signInText", { name: displayName })}
          closeLabel={t("common:actions.close")}
          size="sm"
          footer={
            <>
              <Link to="/auth/register" search={{ next: path }} className={buttonClass({ variant: "secondary" })}>
                {t("common:account.register")}
              </Link>
              <Link to="/auth/login" search={{ next: path }} className={buttonClass({ variant: "primary" })} data-testid="follow-signin">
                {t("common:account.login")}
              </Link>
            </>
          }
        />
      </>
    );
  }

  const following = ids.data?.includes(userId) ?? false;
  const run = (follow: boolean) =>
    toggle.mutate(
      { userId, follow },
      {
        onError: (e) => {
          const code = e instanceof ApiError ? e.code : "generic";
          toast.error(t(`follow.errors.${code}`, { defaultValue: t("follow.errors.generic"), name: displayName }), { testId: "toast" });
        },
      },
    );

  if (following) {
    return (
      <Button
        variant="secondary"
        size={btnSize}
        block={block}
        className={cx("min-w-[7.5rem]", hover && "border-danger/50 text-danger", className)}
        iconStart={hover ? undefined : <Check aria-hidden size={16} />}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        onClick={() => run(false)}
        aria-label={t("follow.unfollowName", { name: displayName })}
        aria-pressed
        disabled={ids.isLoading}
        data-testid="follow-button"
        data-following="true"
      >
        {hover ? t("follow.unfollow") : t("follow.following")}
      </Button>
    );
  }
  return (
    <Button
      variant="brand"
      size={btnSize}
      block={block}
      className={className}
      iconStart={<UserPlus aria-hidden size={16} />}
      onClick={() => run(true)}
      aria-label={t("follow.followName", { name: displayName })}
      aria-pressed={false}
      disabled={ids.isLoading}
      data-testid="follow-button"
      data-following="false"
    >
      {t("follow.follow")}
    </Button>
  );
}
