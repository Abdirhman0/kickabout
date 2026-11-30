import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Card, MatchRow, SectionTitle } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { dateText, kickoffText, matchState, matchTeam, teamById, useLeague } from "./data.ts";

/** Fixtures and results by round — newest round first, upcoming at the top. */
export function MatchesTab() {
  const { t } = useTranslation("league");
  const d = useLeague();
  const locale = intlLocale();
  const rounds = [...new Set(d.matches.map((m) => m.round))].sort((a, b) => b - a);
  return (
    <div className="flex flex-col gap-6">
      {rounds.map((round) => {
        const ms = d.matches.filter((m) => m.round === round).sort((a, b) => a.date.localeCompare(b.date));
        return (
          <section key={round} aria-labelledby={`round-${round}`}>
            <SectionTitle as="h3">
              <span id={`round-${round}`}>
                {t("round", { n: round })} · <span className="font-normal text-ink-muted">{dateText(ms[0]!.date, locale)}</span>
              </span>
            </SectionTitle>
            <Card className="divide-y divide-line p-0">
              {ms.map((m) => (
                <Link key={m.id} to="/play/league/matches/$id" params={{ id: m.id }} className="block px-3 py-1 hover:bg-surface-2 focus-visible:bg-surface-2" data-testid="league-match">
                  <MatchRow
                    home={matchTeam(teamById(d, m.homeTeamId))}
                    away={matchTeam(teamById(d, m.awayTeamId))}
                    homeGoals={m.homeScore}
                    awayGoals={m.awayScore}
                    state={matchState(m)}
                    status={m.status === "finished" ? t("ft") : kickoffText(m.date, locale)}
                    kickoff={kickoffText(m.date, locale)}
                    useRealCrests={false}
                  />
                </Link>
              ))}
            </Card>
          </section>
        );
      })}
    </div>
  );
}
