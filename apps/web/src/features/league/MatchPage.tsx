import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft } from "@phosphor-icons/react";
import { EmptyState, Tabs, TeamCrest } from "@pw/ui";
import { EventsTimeline } from "./EventsTimeline.tsx";
import { HighlightsCard } from "./HighlightsCard.tsx";
import { LineupsTab } from "./LineupsTab.tsx";
import { ClipsSection } from "../social/clips.tsx";
import { intlLocale } from "../../lib/i18n.ts";
import { dateText, kickoffText, teamById, useLeague } from "./data.ts";

/** League match page: header + Details (highlights, goals timeline) | Lineups (pitch, ratings, subs). */
export function LeagueMatchPage() {
  const { t } = useTranslation("league");
  const { id } = useParams({ strict: false }) as { id: string };
  const d = useLeague();
  const m = d.matches.find((x) => x.id === id);
  if (!m) return <div className="p-6"><EmptyState text={t("matchNotFound")} action={<Link to="/play/league" className="text-info underline">{t("backToLeague")}</Link>} /></div>;
  const home = teamById(d, m.homeTeamId);
  const away = teamById(d, m.awayTeamId);
  const locale = intlLocale();
  const side = (team: typeof home) => (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
      <TeamCrest name={team.name} shortName={team.shortName} logoUrl={team.logo} size={64} useReal={false} />
      <span className="font-medium text-ink" dir="auto">{team.name}</span>
    </div>
  );
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      <Link to="/play/league" className="inline-flex items-center gap-1.5 self-start text-sm text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden size={16} className="rtl:rotate-180" />
        {t("backToLeague")}
      </Link>
      <header className="rounded-lg border border-line bg-surface p-5" data-testid="league-match-header">
        <p className="mb-4 text-center text-sm text-ink-muted">
          {t("round", { n: m.round })} · {dateText(m.date, locale)} · {m.status === "finished" ? t("ft") : t("upcoming")}
        </p>
        <div className="flex items-center gap-3">
          {side(home)}
          <div className="font-display text-5xl font-bold tabular-nums text-ink" dir="ltr">
            {m.status === "finished" ? `${m.homeScore} – ${m.awayScore}` : kickoffText(m.date, locale)}
          </div>
          {side(away)}
        </div>
      </header>
      {m.status === "finished" ? (
        <Tabs
          label={t("match")}
          defaultValue="details"
          items={[
            {
              value: "details",
              label: t("tabs.details"),
              "data-testid": "match-tab-details",
              content: (
                <div className="flex flex-col gap-4">
                  <HighlightsCard match={m} title={`${home.name} ${m.homeScore}–${m.awayScore} ${away.name}`} />
                  <EventsTimeline match={m} />
                  <ClipsSection leagueMatchId={m.id} />
                </div>
              ),
            },
            { value: "lineups", label: t("tabs.lineups"), "data-testid": "match-tab-lineups", content: <LineupsTab match={m} /> },
          ]}
        />
      ) : (
        <p className="rounded-lg border border-line bg-surface p-5 text-center text-sm text-ink-muted">{t("notStarted")}</p>
      )}
    </div>
  );
}
