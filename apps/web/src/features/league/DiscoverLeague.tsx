// League sections shown on Discover (brief §6): highlights, famous players, Team of the Round.
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Play, VideoCamera } from "@phosphor-icons/react";
import { averageRatings, latestFinishedRound, matchRating, teamOfTheRound, type LeagueData } from "@pw/league";
import { Avatar, TeamCrest } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { dateText, teamById, useLeague } from "./data.ts";
import { LineupPitch, PitchSpot } from "./LineupPitch.tsx";
import { RatingBadge } from "./RatingBadge.tsx";

const asRating = (value: number) => ({ value, source: "mock" as const, selfValue: null, teammateAverage: null, teammateCount: 0 });

/** Highlights from league matches only, newest first. */
export function LeagueHighlights() {
  const { t } = useTranslation("league");
  const d = useLeague();
  const locale = intlLocale();
  const items = d.matches.filter((m) => m.status === "finished").sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  return (
    <section aria-labelledby="lg-hl" data-testid="league-highlights">
      <h2 id="lg-hl" className="text-2xl font-semibold text-ink">{t("discover.highlights")}</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((m) => {
          const home = teamById(d, m.homeTeamId);
          const away = teamById(d, m.awayTeamId);
          return (
            <li key={m.id}>
              <Link to="/play/league/matches/$id" params={{ id: m.id }} className="group block overflow-hidden rounded-xl border border-line bg-surface hover:border-line-strong" data-testid="league-highlight">
                <span className="relative flex aspect-[16/7] items-center justify-center bg-pitch">
                  <span className="grid size-11 place-items-center rounded-full bg-surface text-ink transition-transform group-hover:scale-105">
                    {m.highlightUrl ? <Play aria-hidden size={20} weight="fill" /> : <VideoCamera aria-hidden size={20} weight="duotone" />}
                  </span>
                  {!m.highlightUrl && <span className="absolute bottom-1.5 start-2 text-[11px] text-pitch-line/80">{t("details.noHighlights")}</span>}
                </span>
                <span className="flex items-center gap-2 p-3">
                  <TeamCrest name={home.name} shortName={home.shortName} logoUrl={home.logo} size={22} useReal={false} />
                  <span className="font-display font-bold tabular-nums" dir="ltr">{m.homeScore}–{m.awayScore}</span>
                  <TeamCrest name={away.name} shortName={away.shortName} logoUrl={away.logo} size={22} useReal={false} />
                  <span className="ms-auto text-xs text-ink-muted">{t("round", { n: m.round })} · {dateText(m.date, locale)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The league's best players by average match rating. */
export function LeagueFamousPlayers({ limit = 9 }: { limit?: number }) {
  const { t } = useTranslation("league");
  const rows = averageRatings(useLeague()).slice(0, limit);
  return (
    <section aria-labelledby="lg-stars" data-testid="league-famous">
      <h2 id="lg-stars" className="text-2xl font-semibold text-ink">{t("discover.famous")}</h2>
      <p className="mt-1 text-base text-ink-muted">{t("discover.famousLead")}</p>
      <ul className="mt-3 grid gap-x-4 sm:grid-cols-2">
        {rows.map((r) => (
          <li key={r.player.id}>
            <Link to="/play/league/players/$id" params={{ id: r.player.id }} className="flex min-h-16 items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-2" data-testid="league-famous-player">
              <Avatar name={r.player.name} src={r.player.photo} size={44} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold text-ink"><bdi>{r.player.name}</bdi></span>
                <span className="block truncate text-sm text-ink-muted">{r.team.name} · {t(`positions.${r.player.position}`)}</span>
              </span>
              <RatingBadge rating={asRating(r.average)} />
            </Link>
          </li>
        ))}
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
      <h2 id="lg-totr" className="text-2xl font-semibold text-ink">{t("discover.totr")}</h2>
      <p className="mt-1 text-base text-ink-muted">{t("discover.totrLead", { n: round })}</p>
      <div className="mt-3 max-w-sm">
        <LineupPitch formation={formation} label={t("discover.totrPitch", { n: round })}>
          {slots.map((s) => (
            <PitchSpot key={s.player.id} x={s.x} y={s.y}>
              <Link to="/play/league/players/$id" params={{ id: s.player.id }} className="flex w-[70px] flex-col items-center gap-0.5 rounded-md focus-visible:outline-2" data-testid="totr-player">
                <span className="relative">
                  <Avatar name={s.player.name} src={s.player.photo} size={38} className="ring-2 ring-pitch-line/80" />
                  <RatingBadge rating={asRating(s.rating)} className="absolute -top-2 -end-3" />
                </span>
                <span className="mt-1 max-w-full truncate rounded bg-black/35 px-1 text-[10px] leading-4 text-white"><bdi>{s.player.name.split(" ").at(-1)}</bdi></span>
              </Link>
            </PitchSpot>
          ))}
        </LineupPitch>
      </div>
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
