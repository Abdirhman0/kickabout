import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "@phosphor-icons/react";
import { averageRatings, topAssists, topScorers } from "@pw/league";
import { Avatar, Card, EmptyState, TeamCrest } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { dateText, playerById, teamById, useLeague } from "./data.ts";
import { playerMatchRows } from "./DiscoverLeague.tsx";
import { RatingBadge } from "./RatingBadge.tsx";

/** League player profile (all numbers computed from goals + ratings). Self vs team rating comes with player accounts. */
export function LeaguePlayerPage() {
  const { t } = useTranslation("league");
  const { id } = useParams({ strict: false }) as { id: string };
  const d = useLeague();
  const p = playerById(d, id);
  if (!p) return <div className="p-6"><EmptyState text={t("playerNotFound")} action={<Link to="/play/league" className="text-info underline">{t("backToLeague")}</Link>} /></div>;
  const team = teamById(d, p.teamId);
  const goals = topScorers(d).find((r) => r.player.id === id);
  const assists = topAssists(d).find((r) => r.player.id === id);
  const avg = averageRatings(d).find((r) => r.player.id === id);
  const rows = playerMatchRows(d, id);
  const locale = intlLocale();
  const stat = (label: string, value: string | number) => (
    <div className="rounded-lg bg-surface-2 p-3 text-center">
      <div className="font-display text-2xl font-bold tabular-nums text-ink">{value}</div>
      <div className="text-xs text-ink-muted">{label}</div>
    </div>
  );
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      <Link to="/play/league" search={{ tab: "stats" }} className="inline-flex items-center gap-1.5 self-start text-sm text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden size={16} className="rtl:rotate-180" />
        {t("backToLeague")}
      </Link>
      <header className="flex items-center gap-4" data-testid="league-player">
        <Avatar name={p.name} src={p.photo} size={72} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold text-ink"><bdi>{p.name}</bdi></h1>
          <p className="flex items-center gap-2 text-sm text-ink-muted">
            <TeamCrest name={team.name} shortName={team.shortName} logoUrl={team.logo} size={20} useReal={false} />
            {team.name} · {t(`positions.${p.position}`)} · #{p.number}
            {team.captainId === p.id && <span className="rounded bg-warning-fill px-1 text-xs font-semibold text-warning-fill-ink">C</span>}
          </p>
        </div>
      </header>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stat(t("player.matches"), avg?.matches ?? 0)}
        {stat(t("player.goals"), goals?.goals ?? 0)}
        {stat(t("player.assists"), assists?.assists ?? 0)}
        {stat(t("player.avgRating"), avg ? avg.average.toFixed(1) : "–")}
      </div>
      <Card className="p-4">
        <h2 className="mb-2 text-base font-semibold">{t("player.ratingsByMatch")}</h2>
        <ul className="divide-y divide-line">
          {rows.map(({ match: m, rating }) => {
            const opp = teamById(d, m.homeTeamId === p.teamId ? m.awayTeamId : m.homeTeamId);
            return (
              <li key={m.id}>
                <Link to="/play/league/matches/$id" params={{ id: m.id }} className="flex items-center gap-3 py-2.5 hover:bg-surface-2">
                  <span className="w-24 shrink-0 text-xs text-ink-muted">{t("round", { n: m.round })} · {dateText(m.date, locale)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{t("player.vs", { team: opp.name })}</span>
                  <span className="font-display tabular-nums text-ink-muted" dir="ltr">{m.homeScore}–{m.awayScore}</span>
                  <RatingBadge rating={rating!} selfLabel={t("lineups.self")} />
                </Link>
              </li>
            );
          })}
          {!rows.length && <li className="py-3 text-sm text-ink-muted">{t("player.noMatches")}</li>}
        </ul>
      </Card>
    </div>
  );
}
