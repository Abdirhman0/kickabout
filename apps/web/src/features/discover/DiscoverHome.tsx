// Discover feed: a compact search pill (opens the full-screen search), then league highlights, Team of the Round,
// top players this month, people you played with, and games/groups near you. Sections without data are not drawn.
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CaretRight, FilmSlate, LinkSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { ScrollRow } from "./ScrollRow.tsx";
import type { PlayedWithDTO } from "@pw/contracts";
import { Avatar } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useMe } from "../../lib/auth.ts";
import { FeedHeading, highlightMatches, LeagueHighlights, LeagueTopPlayers, monthlyLeaders, TeamOfTheRound } from "../league/DiscoverLeague.tsx";
import { useLeague } from "../league/data.ts";
import { useArea } from "../play/area.ts";
import { useGamesNearby, useGroupsNearby } from "../play/games-api.ts";
import { GameCard, GroupCard } from "../play/ui.tsx";
import { displayName, useFeatured, usePlayedWith } from "./api.ts";
import { FollowButton } from "./FollowButton.tsx";

/** Looks like a search field; opens /discover/search (its own URL, so Back closes it). */
function SearchPill() {
  const { t } = useTranslation("discover");
  return (
    <Link
      to="/discover/search"
      className="flex h-12 w-full items-center gap-3 rounded-full border border-line-strong/60 bg-surface px-4 text-start outline-none transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus desk:max-w-xl"
      data-testid="discover-search-pill"
      aria-label={t("feed.searchLabel")}
    >
      <MagnifyingGlass aria-hidden size={20} className="shrink-0 text-ink-muted" />
      <span className="truncate text-base text-ink-muted">{t("feed.searchPlaceholder")}</span>
    </Link>
  );
}

function PersonCard({ p }: { p: PlayedWithDTO }) {
  const { t } = useTranslation("discover");
  return (
    <li className="flex w-40 shrink-0 snap-start flex-col items-center gap-2 rounded-lg border border-line bg-surface p-3 text-center" data-testid="played-with-person">
      <Link to="/play/players/$id" params={{ id: p.userId }} className="flex w-full flex-col items-center gap-2 rounded-md outline-none focus-visible:outline-2 focus-visible:outline-focus">
        <Avatar name={p.displayName} size={56} />
        <span className="w-full truncate text-base font-semibold text-ink"><bdi>{p.displayName}</bdi></span>
        <span className="-mt-1.5 w-full truncate text-sm text-ink-muted">{t("feed.playedWith.games", { count: p.gamesTogether })}</span>
        {p.areaLabel && <span className="-mt-1.5 w-full truncate text-xs text-ink-muted"><bdi>{p.areaLabel}</bdi></span>}
      </Link>
      {/* follow-people slot: renders nothing until that feature ships */}
      <FollowButton userId={p.userId} displayName={p.displayName} size="sm" />
    </li>
  );
}

function PlayedWithSection({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation("discover");
  const q = usePlayedWith(enabled);
  if (!enabled || !q.data?.length) return null;
  return (
    <section aria-labelledby="feed-played" data-testid="played-with">
      <FeedHeading id="feed-played" title={t("feed.playedWith.title")} lead={t("feed.playedWith.lead")} />
      <ScrollRow>
        {q.data.map((p) => (
          <PersonCard key={p.userId} p={p} />
        ))}
      </ScrollRow>
    </section>
  );
}

const NEAR = { days: 14 as const, radiusKm: 15 };

function NearbySection() {
  const { t } = useTranslation("discover");
  const { area, loggedIn } = useArea();
  const on = loggedIn ? area : null; // nearby lists are for signed-in players
  const games = useGamesNearby(on, NEAR);
  const groups = useGroupsNearby(on, NEAR.radiusKm);
  const g = (games.data ?? []).filter((x) => x.status !== "cancelled").slice(0, 3);
  const gr = (groups.data ?? []).slice(0, 3);
  if (!on || (!g.length && !gr.length)) return null;
  return (
    <section aria-labelledby="feed-near" data-testid="nearby">
      <FeedHeading
        id="feed-near"
        title={area?.label ? t("feed.nearby.titleIn", { area: area.label }) : t("feed.nearby.title")}
        action={
          <Link to="/play" className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-semibold text-brand underline-offset-4 hover:underline">
            {t("feed.seeAll")}
            <CaretRight aria-hidden size={14} className="rtl:-scale-x-100" />
          </Link>
        }
      />
      <div className="mt-3 grid grid-cols-1 gap-6 desk:grid-cols-2">
        {g.length > 0 && (
          <div className="min-w-0">
            <h3 className="mb-2 text-base font-medium text-ink-muted">{t("feed.nearby.games")}</h3>
            <ul className="flex flex-col gap-3">
              {g.map((x) => (
                <li key={x.id}>
                  <GameCard g={x} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {gr.length > 0 && (
          <div className="min-w-0">
            <h3 className="mb-2 text-base font-medium text-ink-muted">{t("feed.nearby.groups")}</h3>
            <ul className="flex flex-col gap-3">
              {gr.map((x) => (
                <li key={x.id}>
                  <GroupCard g={x} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

/** The two Discover tools, in their original look: a big green "How are they connected?" card and Historic Moments. */
function MoreTools() {
  const { t } = useTranslation("discover");
  const pair = useFeatured().data?.pairs[0];
  return (
    <section className="grid gap-4 desk:grid-cols-[1.35fr_1fr]" aria-labelledby="feed-more">
      <h2 id="feed-more" className="sr-only">{t("feed.more")}</h2>
      <Link
        to="/discover/connect"
        search={pair ? { from: pair.from.id, to: pair.to.id } : {}}
        className="group relative flex flex-col justify-between overflow-hidden rounded-lg bg-brand p-6 text-brand-ink outline-none transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:scale-[0.99] motion-reduce:active:scale-100 desk:p-8"
        data-testid="tool-connect"
      >
        <div>
          <LinkSimple aria-hidden size={32} />
          <h3 className="mt-5 text-3xl font-semibold tracking-[-0.015em] desk:text-4xl">{t("home.connect.title")}</h3>
          <p className="mt-2 max-w-[40ch] text-lg opacity-90">{t("home.connect.text")}</p>
        </div>
        {pair && (
          <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-2 text-lg" aria-hidden>
            <span className="rounded-full bg-brand-ink/15 px-3.5 py-1.5 font-medium"><bdi>{displayName(pair.from.name)}</bdi></span>
            <span className="h-0.5 w-10 rounded-full bg-brand-ink/60" />
            <span className="font-score text-2xl font-bold">?</span>
            <span className="h-0.5 w-10 rounded-full bg-brand-ink/60" />
            <span className="rounded-full bg-brand-ink/15 px-3.5 py-1.5 font-medium"><bdi>{displayName(pair.to.name)}</bdi></span>
          </div>
        )}
        <span className="mt-6 inline-flex text-base font-semibold underline-offset-4 group-hover:underline">{pair ? t("home.connect.tryPair") : t("home.connect.action")}</span>
      </Link>
      <Link
        to="/discover/moments"
        className="group flex items-start gap-4 rounded-lg border border-line bg-surface p-6 outline-none transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus desk:p-8"
        data-testid="tool-moments"
      >
        <FilmSlate aria-hidden size={30} className="mt-0.5 shrink-0 text-action" />
        <span>
          <span className="block text-xl font-semibold text-ink desk:text-2xl">{t("home.moments.title")}</span>
          <span className="mt-1 block text-base text-ink-muted">{t("home.moments.text")}</span>
          <span className="mt-3 inline-flex text-base font-semibold text-brand underline-offset-4 group-hover:underline">{t("home.moments.action")}</span>
        </span>
      </Link>
    </section>
  );
}

export function DiscoverHome() {
  const { t } = useTranslation("discover");
  useDocumentTitle(t("home.docTitle"));
  const { data: me } = useMe();
  const d = useLeague();
  const leaders = monthlyLeaders(d);
  // people with no league content get "near you" first; otherwise it follows the league sections
  const hasLeague = highlightMatches(d).length > 0 || leaders.scorers.length + leaders.rated.length + leaders.games.length > 0;

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-10 px-4 pb-16 pt-5 desk:px-6 desk:pt-8" data-testid="discover-feed">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-ink desk:text-3xl">{t("feed.title")}</h1>
        <SearchPill />
      </header>
      <MoreTools />
      {!hasLeague && <NearbySection />}
      <LeagueHighlights />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-12">
        <TeamOfTheRound />
        <LeagueTopPlayers />
      </div>
      <PlayedWithSection enabled={!!me} />
      {hasLeague && <NearbySection />}
    </div>
  );
}
