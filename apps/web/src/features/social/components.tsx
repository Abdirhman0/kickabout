// Follow people UI: counts that open the followers/following sheet, the "following" feed, the follow privacy
// setting (+ blocked people), the profile menu (block / remove follower) and the post-game "Follow your teammates?".
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { DotsThree, FilmSlate, Prohibit, SoccerBall, Star, UserMinus, UsersThree } from "@phosphor-icons/react";
import type { FeedItemDTO, FollowPrivacy, PersonSocialDTO, UserRef } from "@pw/contracts";
import { Avatar, Badge, Button, Dialog, EmptyState, IconButton, Menu, MenuContent, MenuItem, MenuTrigger, SegmentedControl, Sheet, Skeleton, toast } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { useMe } from "../../lib/auth.ts";
import { FollowButton } from "../discover/FollowButton.tsx";
import { useFeed, useFollowList, useFollowSettings, useFollowingIds, usePersonSocial, useSocialActions } from "./api.ts";
import { ClipCard } from "./clips.tsx";

type Dir = "followers" | "following";

/** "12 followers · 3 following": each opens the list sheet. */
export function FollowCounts({ userId, displayName, social, className }: { userId: string; displayName: string; social?: PersonSocialDTO; className?: string }) {
  const { t } = useTranslation("social");
  const q = usePersonSocial(userId);
  const s = q.data ?? social;
  const [open, setOpen] = useState<Dir | null>(null);
  const n = (x: number) => <span dir="ltr" className="text-base font-semibold tabular-nums text-ink">{x}</span>;
  const btn = "inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-ink-muted outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus";
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className={btn} onClick={() => setOpen("followers")} data-testid="followers-count">
          {n(s?.followers ?? 0)}
          {t("counts.followers", { count: s?.followers ?? 0 })}
        </button>
        <button type="button" className={btn} onClick={() => setOpen("following")} data-testid="following-count">
          {n(s?.following ?? 0)}
          {t("counts.following", { count: s?.following ?? 0 })}
        </button>
        {s?.followsYou && <Badge tone="info">{t("follow.followsYou")}</Badge>}
      </div>
      <FollowListSheet userId={userId} displayName={displayName} tab={open} onTab={setOpen} />
    </div>
  );
}

export function FollowListSheet({ userId, displayName, tab, onTab }: { userId: string; displayName: string; tab: Dir | null; onTab: (d: Dir | null) => void }) {
  const { t } = useTranslation("social");
  return (
    <Sheet open={tab !== null} onOpenChange={(o) => !o && onTab(null)} title={displayName} closeLabel={t("common:actions.close")}>
      <SegmentedControl
        label={t("counts.listLabel")}
        block
        value={tab ?? "followers"}
        onChange={(v) => onTab(v)}
        options={[
          { value: "followers", label: t("counts.followersTab"), "data-testid": "tab-followers" },
          { value: "following", label: t("counts.followingTab"), "data-testid": "tab-following" },
        ]}
      />
      {tab && <FollowList key={tab} userId={userId} dir={tab} />}
    </Sheet>
  );
}

function FollowList({ userId, dir }: { userId: string; dir: Dir }) {
  const { t } = useTranslation("social");
  const { data: me } = useMe();
  const q = useFollowList(userId, dir);
  const actions = useSocialActions();
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const mineFollowers = me?.id === userId && dir === "followers";
  if (q.isLoading) return <div className="mt-4 flex flex-col gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full" />)}</div>;
  if (!items.length) return <EmptyState className="py-8" text={dir === "followers" ? t("lists.noFollowers") : t("lists.noFollowing")} />;
  return (
    <>
      <ul className="mt-3 flex flex-col divide-y divide-line" data-testid={`list-${dir}`}>
        {items.map((p) => (
          <li key={p.userId} className="flex min-h-16 items-center gap-3 py-2">
            <Link to="/play/players/$id" params={{ id: p.userId }} className="flex min-w-0 flex-1 items-center gap-3 rounded-md outline-none focus-visible:outline-2 focus-visible:outline-focus">
              <Avatar name={p.displayName} size={40} />
              <span className="min-w-0">
                <span className="block truncate font-semibold text-ink"><bdi>{p.displayName}</bdi></span>
                <span className="block truncate text-xs text-ink-muted">
                  {p.followsYou && me?.id !== p.userId ? t("follow.followsYou") : p.areaLabel ? <bdi>{p.areaLabel}</bdi> : null}
                </span>
              </span>
            </Link>
            <FollowButton userId={p.userId} displayName={p.displayName} />
            {mineFollowers && (
              <IconButton
                label={t("lists.removeName", { name: p.displayName })}
                icon={<UserMinus size={18} />}
                onClick={() => actions.removeFollower.mutate(p.userId, { onSuccess: () => toast.success(t("lists.removed", { name: p.displayName })) })}
                data-testid="remove-follower"
              />
            )}
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <Button className="mt-3" block variant="ghost" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
          {t("feed.more")}
        </Button>
      )}
    </>
  );
}

/** Profile menu: block / unblock (others' profiles only). */
export function PersonMenu({ userId, displayName, social }: { userId: string; displayName: string; social: PersonSocialDTO }) {
  const { t } = useTranslation("social");
  const actions = useSocialActions();
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={t("menu.more")} icon={<DotsThree size={22} weight="bold" />} variant="secondary" data-testid="person-menu" />
        </MenuTrigger>
        <MenuContent>
          {social.blockedByMe ? (
            <MenuItem icon={<Prohibit size={18} />} onSelect={() => actions.unblock.mutate(userId, { onSuccess: () => toast.success(t("block.unblocked", { name: displayName })) })}>
              {t("block.unblock")}
            </MenuItem>
          ) : (
            <MenuItem tone="danger" icon={<Prohibit size={18} />} onSelect={() => setConfirm(true)} data-testid="block-person">
              {t("block.block")}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        size="sm"
        title={t("block.confirmTitle", { name: displayName })}
        description={t("block.confirmText")}
        closeLabel={t("common:actions.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>{t("common:actions.cancel")}</Button>
            <Button
              variant="danger"
              loading={actions.block.isPending}
              data-testid="block-confirm"
              onClick={() => actions.block.mutate(userId, { onSuccess: () => { setConfirm(false); toast.success(t("block.blocked", { name: displayName })); } })}
            >
              {t("block.block")}
            </Button>
          </>
        }
      />
    </>
  );
}

/** Locker settings row body: who can follow me + blocked people. */
export function FollowPrivacySettings() {
  const { t } = useTranslation("social");
  const q = useFollowSettings();
  const actions = useSocialActions();
  if (!q.data) return <Skeleton className="h-11 w-full" />;
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl<FollowPrivacy>
        label={t("privacy.label")}
        block
        value={actions.setPrivacy.variables ?? q.data.followPrivacy}
        onChange={(v) => actions.setPrivacy.mutate(v, { onSuccess: () => toast.success(t("privacy.saved")) })}
        options={[
          { value: "everyone", label: t("privacy.everyone"), "data-testid": "privacy-everyone" },
          { value: "played_with", label: t("privacy.playedWith"), "data-testid": "privacy-played-with" },
        ]}
      />
      <p className="text-sm text-ink-muted">{t(q.data.followPrivacy === "everyone" ? "privacy.everyoneHint" : "privacy.playedWithHint")}</p>
      <div>
        <h3 className="text-base font-semibold text-ink">{t("block.listTitle")}</h3>
        {q.data.blocked.length === 0 ? (
          <p className="mt-1 text-sm text-ink-muted">{t("block.none")}</p>
        ) : (
          <ul className="mt-2 flex flex-col divide-y divide-line">
            {q.data.blocked.map((u) => (
              <li key={u.userId} className="flex min-h-14 items-center gap-3">
                <Avatar name={u.displayName} size={32} />
                <span className="min-w-0 flex-1 truncate text-ink"><bdi>{u.displayName}</bdi></span>
                <Button size="sm" variant="secondary" onClick={() => actions.unblock.mutate(u.userId)}>{t("block.unblock")}</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ── feed ────────────────────────────────────────────────────────────────────

function relTime(iso: string): string {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" });
  const abs = Math.abs(diff);
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), "day");
  return new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium" }).format(new Date(iso));
}

const names = (us: UserRef[], t: (k: string, o?: Record<string, unknown>) => string) =>
  us.length <= 2 ? us.map((u) => u.displayName).join(t("feed.and")) : t("feed.andOthers", { name: us[0]!.displayName, count: us.length - 1 });

function FeedRow({ item }: { item: FeedItemDTO }) {
  const { t } = useTranslation("social");
  if (item.kind === "clip") {
    return (
      <li className="flex flex-col gap-2" data-testid="feed-item" data-kind="clip">
        <p className="flex items-center gap-2 text-sm text-ink-muted">
          <FilmSlate aria-hidden size={16} className="text-brand" />
          <span className="min-w-0 flex-1 truncate">{t("feed.clip", { name: item.clip.createdBy?.displayName ?? "" })}</span>
          <time dateTime={item.at} className="shrink-0 text-xs">{relTime(item.at)}</time>
        </p>
        <ClipCard clip={item.clip} />
      </li>
    );
  }
  const icon = item.kind === "game" ? <SoccerBall aria-hidden size={20} /> : <Star aria-hidden size={20} weight="fill" />;
  const who = item.kind === "game" ? item.users : [item.user];
  return (
    <li data-testid="feed-item" data-kind={item.kind}>
      <Link
        to="/play/games/$id"
        params={{ id: item.game.id }}
        className="flex min-h-16 items-center gap-3 rounded-lg border border-line bg-surface p-3 outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-focus"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-brand">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-ink">
            {item.kind === "game"
              ? t("feed.played", { names: names(who, t), count: who.length, game: item.game.title })
              : t("feed.rated", { name: item.user.displayName, game: item.game.title })}
          </span>
          <span className="block text-xs text-ink-muted">{relTime(item.at)}</span>
        </span>
        {item.kind === "rating" && (
          <span dir="ltr" className="shrink-0 rounded-md bg-surface-2 px-2 py-1 font-score text-lg font-bold tabular-nums text-ink" aria-label={t("feed.ratingLabel", { value: item.rating.toFixed(1) })}>
            {item.rating.toFixed(1)}
          </span>
        )}
      </Link>
    </li>
  );
}

/** Locker "Feed": recent games, ratings and clips of the people you follow. */
export function FeedSection() {
  const { t } = useTranslation("social");
  const q = useFeed(true);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (q.isLoading) return <div className="flex flex-col gap-2">{[0, 1].map((i) => <Skeleton key={i} className="h-16 w-full" rounded="lg" />)}</div>;
  if (!items.length) {
    return (
      <EmptyState
        className="rounded-lg border border-line bg-surface py-8"
        icon={<UsersThree size={24} />}
        title={t("feed.emptyTitle")}
        text={t("feed.emptyText")}
        action={<Link to="/discover" className="text-sm font-semibold text-brand underline-offset-4 hover:underline">{t("feed.findPeople")}</Link>}
      />
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="follow-feed">
      <ul className="flex flex-col gap-3">
        {items.map((i) => <FeedRow key={i.id} item={i} />)}
      </ul>
      {q.hasNextPage && (
        <Button variant="ghost" block loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()} data-testid="feed-more">
          {t("feed.more")}
        </Button>
      )}
    </div>
  );
}

/** Finished game: "Follow your teammates?" — the players you don't follow yet. */
export function FollowTeammatesPrompt({ players }: { players: UserRef[] }) {
  const { t } = useTranslation("social");
  const { data: me } = useMe();
  const ids = useFollowingIds(!!me);
  const [dismissed, setDismissed] = useState(false);
  if (!me || dismissed || !ids.data || !players.some((p) => p.userId === me.id)) return null;
  const others = players.filter((p) => p.userId !== me.id);
  const open = others.filter((p) => !ids.data.includes(p.userId));
  if (!others.length || !open.length) return null;
  return (
    <section className="rounded-lg border border-line bg-surface p-4" aria-labelledby="follow-mates-h" data-testid="follow-teammates">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="follow-mates-h" className="text-lg font-semibold text-ink">{t("teammates.title")}</h2>
          <p className="text-sm text-ink-muted">{t("teammates.lead")}</p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setDismissed(true)}>{t("teammates.notNow")}</Button>
      </div>
      <ul className="mt-3 flex flex-col divide-y divide-line">
        {others.map((p) => (
          <li key={p.userId} className="flex min-h-14 items-center gap-3">
            <Avatar name={p.displayName} size={36} />
            <Link to="/play/players/$id" params={{ id: p.userId }} className="min-w-0 flex-1 truncate text-ink underline-offset-4 hover:underline"><bdi>{p.displayName}</bdi></Link>
            <FollowButton userId={p.userId} displayName={p.displayName} />
          </li>
        ))}
      </ul>
    </section>
  );
}
