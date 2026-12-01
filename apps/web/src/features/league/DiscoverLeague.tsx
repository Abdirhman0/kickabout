// League sections on the Discover feed (brief §6): highlights strip, Team of the Round, top players this month.
// Every section returns null when it has nothing to show (the feed never draws an empty box).
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Play, VideoCamera } from "@phosphor-icons/react";
import {
  averageRatings, latestFinishedRound, leagueBetween, matchRating, mostAppearances, recentWindow, teamOfTheRound, topScorers,
  type LeagueData, type Player, type Team,
} from "@pw/league";
import { Avatar, TeamCrest, cx } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { dateText, teamById, useLeague } from "./data.ts";
import { LineupPitch, PitchSpot } from "./LineupPitch.tsx";
import { RatingBadge } from "./RatingBadge.tsx";

const asRating = (value: number) => ({ value, source: "mock" as const, selfValue: null, teammateAverage: null, teammateCount: 0 });

/** Feed section heading (one size for every section). */
export function FeedHeading({ id, title, lead, action }: { id: string; title: string; lead?: string; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 id={id} className="text-xl font-semibold text-ink">{title}</h2>
        {lead && <p className="mt-0.5 text-sm text-ink-muted">{lead}</p>}
      </div>
      {action}
    </div>
  );
}

/** Finished league matches, newest first (the highlight cards). */
export function highlightMatches(d: LeagueData, limit = 8) {
  return d.matches.filter((m) => m.status === "finished").sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

/** Highlights as a horizontal, swipeable strip of video cards, newest first. */
export function LeagueHighlights() {
  const { t } = useTranslation("league");
  const d = useLeague();
  const locale = intlLocale();
  const items = highlightMatches(d);
  if (!items.length) return null;
  return (
    <section aria-labelledby="lg-hl" data-testid="league-highlights">
      <FeedHeading id="lg-hl" title={t("discover.highlights")} />
      <ul className="-mx-4 mt-3 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] desk:-mx-6 desk:scroll-px-6 desk:px-6">
        {items.map((m) => {
          const home = teamById(d, m.homeTeamId);
          const away = teamById(d, m.awayTeamId);
          return (
            <li key={m.id} className="w-[72%] max-w-[17rem] shrink-0 snap-start">
              <Link
                to="/play/league/matches/$id"
                params={{ id: m.id }}
                className="group block overflow-hidden rounded-lg border border-line bg-surface outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-focus"
                data-testid="league-highlight"
              >
                <span className="relative flex aspect-video items-center justify-center overflow-hidden bg-pitch">
                  <svg aria-hidden viewBox="0 0 160 90" className="absolute inset-0 size-full opacity-15" preserveAspectRatio="none">
                    <g fill="none" stroke="var(--color-pitch-line)" strokeWidth="0.8">
                      <rect x="4" y="4" width="152" height="82" />
                      <line x1="80" y1="4" x2="80" y2="86" />
                      <circle cx="80" cy="45" r="11" />
                    </g>
                  </svg>
                  <span className="relative grid size-12 place-items-center rounded-full bg-surface text-ink transition-transform group-hover:scale-105 motion-reduce:transition-none">
                    {m.highlightUrl ? <Play aria-hidden size={22} weight="fill" /> : <VideoCamera aria-hidden size={22} />}
                  </span>
                  {!m.highlightUrl && <span className="absolute bottom-1.5 start-2 text-xs text-pitch-line/85">{t("details.noHighlights")}</span>}
                </span>
                <span className="flex items-center gap-2 px-3 pt-2.5">
                  <TeamCrest name={home.name} shortName={home.shortName} logoUrl={home.logo} size={22} useReal={false} />
                  <span className="font-display text-base font-bold tabular-nums text-ink" dir="ltr">{m.homeScore}–{m.awayScore}</span>
                  <TeamCrest name={away.name} shortName={away.shortName} logoUrl={away.logo} size={22} useReal={false} />
                </span>
                <span className="block truncate px-3 pt-1 text-sm font-medium text-ink"><bdi>{home.name}</bdi> · <bdi>{away.name}</bdi></span>
                <span className="block px-3 pb-3 pt-0.5 text-xs text-ink-muted">{t("round", { n: m.round })} · {dateText(m.date, locale)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Team of the Round: 7 best-rated players of the latest round on a mini pitch (1 GK + 3-2-1). */
export function TeamOfTheRound() {
  const { t } = useTranslation("league");
  const d: LeagueData = useLeague();
  const round = latestFinishedRound(d);
  const slots = teamOfTheRound(d);
  if (!slots.length || round == null) return null;
  const formation = d.league.sideSize === 6 ? "2-2-1" : "3-2-1";
  return (
    <section aria-labelledby="lg-totr" data-testid="team-of-round">
      <FeedHeading id="lg-totr" title={t("discover.totr")} lead={t("discover.totrLead", { n: round })} />
      <div className="mt-3 max-w-sm">
        <LineupPitch formation={formation} label={t("discover.totrPitch", { n: round })}>
          {slots.map((s) => (
            <PitchSpot key={s.player.id} x={s.x} y={s.y}>
              <Link to="/play/league/players/$id" params={{ id: s.player.id }} className="flex w-[70px] flex-col items-center gap-0.5 rounded-md focus-visible:outline-2" data-testid="totr-player">
                <span className="relative">
                  <Avatar name={s.player.name} src={s.player.photo} size={38} className="ring-2 ring-pitch-line/80" />
                  <RatingBadge rating={asRating(s.rating)} className="absolute -top-2 -end-3" />
                </span>
                <span className="mt-1 max-w-full truncate rounded bg-black/35 px-1 text-xs leading-4 text-white"><bdi>{s.player.name.split(" ").at(-1)}</bdi></span>
              </Link>
            </PitchSpot>
          ))}
        </LineupPitch>
      </div>
    </section>
  );
}

type Leader = { player: Player; team: Team; value: number };
export type LeaderKind = "scorers" | "rated" | "games";

/** Top players over the "this month" window (see recentWindow): scorers, best rated, most games played. */
export function monthlyLeaders(d: LeagueData, now = new Date(), limit = 5): Record<LeaderKind, Leader[]> {
  const w = recentWindow(d, now);
  if (!w) return { scorers: [], rated: [], games: [] };
  const m = leagueBetween(d, w.from, w.to);
  return {
    scorers: topScorers(m, limit).map((r) => ({ player: r.player, team: r.team, value: r.goals })),
    rated: averageRatings(m).slice(0, limit).map((r) => ({ player: r.player, team: r.team, value: r.average })),
    games: mostAppearances(m, limit).map((r) => ({ player: r.player, team: r.team, value: r.matches })),
  };
}

const KINDS: LeaderKind[] = ["scorers", "rated", "games"];

/** "Top players this month": one list at a time behind a small tab row (only tabs that have rows). */
export function LeagueTopPlayers() {
  const { t } = useTranslation("league");
  const d = useLeague();
  const leaders = useMemo(() => monthlyLeaders(d), [d]);
  const kinds = KINDS.filter((k) => leaders[k].length);
  const [pick, setPick] = useState<LeaderKind>("scorers");
  if (!kinds.length) return null;
  const cur = kinds.includes(pick) ? pick : kinds[0]!;
  const move = (dir: 1 | -1) => {
    const next = kinds[(kinds.indexOf(cur) + dir + kinds.length) % kinds.length]!;
    setPick(next);
    document.getElementById(`lg-top-tab-${next}`)?.focus();
  };
  return (
    <section aria-labelledby="lg-top" data-testid="league-top-players">
      <FeedHeading id="lg-top" title={t("discover.topTitle")} lead={t("discover.topLead")} />
      <div
        role="tablist"
        aria-label={t("discover.topTitle")}
        className="mt-3 flex gap-1 overflow-x-auto [scrollbar-width:none]"
        onKeyDown={(e) => {
          const rtl = document.documentElement.dir === "rtl";
          if (e.key === (rtl ? "ArrowLeft" : "ArrowRight")) move(1);
          else if (e.key === (rtl ? "ArrowRight" : "ArrowLeft")) move(-1);
          else return;
          e.preventDefault();
        }}
      >
        {kinds.map((k) => (
          <button
            key={k}
            id={`lg-top-tab-${k}`}
            type="button"
            role="tab"
            aria-selected={k === cur}
            aria-controls="lg-top-panel"
            tabIndex={k === cur ? 0 : -1}
            onClick={() => setPick(k)}
            data-testid={`top-tab-${k}`}
            className={cx(
              "inline-flex h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors",
              k === cur ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink-muted hover:text-ink",
            )}
          >
            {t(`discover.top.${k}`)}
          </button>
        ))}
      </div>
      <ol id="lg-top-panel" role="tabpanel" aria-labelledby={`lg-top-tab-${cur}`} className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface">
        {leaders[cur].map((r, i) => (
          <li key={r.player.id}>
            <Link to="/play/league/players/$id" params={{ id: r.player.id }} className="flex min-h-16 items-center gap-3 px-3 py-2 outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus" data-testid="top-player">
              <span className="w-5 text-center font-display text-sm text-ink-muted tabular-nums">{i + 1}</span>
              <Avatar name={r.player.name} src={r.player.photo} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium text-ink"><bdi>{r.player.name}</bdi></span>
                <span className="block truncate text-sm text-ink-muted"><bdi>{r.team.name}</bdi> · {t(`positions.${r.player.position}`)}</span>
              </span>
              {cur === "rated" ? (
                <RatingBadge rating={asRating(r.value)} className="text-sm" />
              ) : (
                <span className="text-end">
                  <span className="block font-display text-xl font-bold tabular-nums text-ink">{r.value}</span>
                  <span className="block text-xs text-ink-muted">{t(`discover.top.${cur}Unit`, { count: r.value })}</span>
                </span>
              )}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Used by the player page: match-by-match ratings. */
export function playerMatchRows(d: LeagueData, playerId: string) {
  return d.matches
    .filter((m) => m.status === "finished")
    .map((m) => ({ match: m, rating: matchRating(d, m.id, playerId) }))
    .filter((x) => x.rating)
    .sort((a, b) => b.match.date.localeCompare(a.match.date));
}
