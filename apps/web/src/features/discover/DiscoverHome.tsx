// Discover feed: a compact search pill (opens the full-screen search), then league highlights, Team of the Round,
// top players this month, people you played with, and games/groups near you. Sections without data are not drawn.
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowRight, CaretRight, FilmSlate, LinkSimple, MagnifyingGlass } from "@phosphor-icons/react";
import type { PlayedWithDTO } from "@pw/contracts";
import { Avatar } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useMe } from "../../lib/auth.ts";
import { FeedHeading, highlightMatches, LeagueHighlights, LeagueTopPlayers, monthlyLeaders, TeamOfTheRound } from "../league/DiscoverLeague.tsx";
import { teamById, useLeague } from "../league/data.ts";
import { useArea } from "../play/area.ts";
import { useGamesNearby, useGroupsNearby } from "../play/games-api.ts";
import { GameCard, GroupCard } from "../play/ui.tsx";
import { usePlayedWith } from "./api.ts";
import { useClips } from "../social/api.ts";
import { ClipStrip } from "../social/clips.tsx";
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
      <ul className="-mx-4 mt-3 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] desk:-mx-6 desk:scroll-px-6 desk:px-6">
        {q.data.map((p) => (
          <PersonCard key={p.userId} p={p} />
        ))}
      </ul>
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

/** Highlights: real public clips when there are any; otherwise the league's match cards (no video yet). */
function Highlights() {
  const { t } = useTranslation("social");
  const d = useLeague();
  const q = useClips({ scope: "public" });
  if (q.isLoading) return null;
  const items = q.data?.items ?? [];
  if (!items.length) return <LeagueHighlights />;
  const label = (c: (typeof items)[number]) => {
    const m = c.leagueMatchId ? d.matches.find((x) => x.id === c.leagueMatchId) : undefined;
    if (m) return `${teamById(d, m.homeTeamId).name} – ${teamById(d, m.awayTeamId).name}`;
    return c.game?.title || c.createdBy?.displayName || "";
  };
  return (
    <section aria-labelledby="feed-clips" data-testid="clip-highlights">
      <FeedHeading id="feed-clips" title={t("discover.highlights")} lead={t("discover.highlightsLead")} />
      <ClipStrip clips={items} label={label} />
    </section>
  );
}

/** Classic clips picked by admins (historic moments). */
function ClassicClips() {
  const { t } = useTranslation("social");
  const q = useClips({ scope: "classic" });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section aria-labelledby="feed-classic" data-testid="classic-clips">
      <FeedHeading id="feed-classic" title={t("discover.classics")} lead={t("discover.classicsLead")} />
      <ClipStrip clips={items} />
    </section>
  );
}

/** The other Discover tools, kept small: "How are they connected?" and Historic Moments. */
function MoreTools() {
  const { t } = useTranslation("discover");
  const row = "group flex min-h-16 items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-focus";
  return (
    <section aria-labelledby="feed-more">
      <FeedHeading id="feed-more" title={t("feed.more")} />
      <div className="mt-3 grid gap-3 desk:grid-cols-2">
        <Link to="/discover/connect" className={row} data-testid="tool-connect">
          <LinkSimple aria-hidden size={24} className="shrink-0 text-brand" />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-ink">{t("home.connect.title")}</span>
            <span className="block text-sm text-ink-muted">{t("home.connect.text")}</span>
          </span>
          <ArrowRight aria-hidden size={18} className="shrink-0 text-ink-muted rtl:-scale-x-100" />
        </Link>
        <Link to="/discover/moments" className={row} data-testid="tool-moments">
          <FilmSlate aria-hidden size={24} className="shrink-0 text-brand" />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-ink">{t("home.moments.title")}</span>
            <span className="block text-sm text-ink-muted">{t("home.moments.text")}</span>
          </span>
          <ArrowRight aria-hidden size={18} className="shrink-0 text-ink-muted rtl:-scale-x-100" />
        </Link>
      </div>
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
      {!hasLeague && <NearbySection />}
      <Highlights />
      <div className="grid gap-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-12">
        <TeamOfTheRound />
        <LeagueTopPlayers />
      </div>
      <PlayedWithSection enabled={!!me} />
      {hasLeague && <NearbySection />}
      <ClassicClips />
      <MoreTools />
    </div>
  );
}
