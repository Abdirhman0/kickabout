import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Tabs, TeamCrest } from "@pw/ui";
import { leagueName, useLeague } from "./data.ts";
import { MatchesTab } from "./MatchesTab.tsx";
import { StandingsTab } from "./StandingsTab.tsx";
import { StatsTab } from "./StatsTab.tsx";

const TABS = ["matches", "standings", "stats"] as const;
type Tab = (typeof TABS)[number];

/** League home: Matches | Standings | Stats. Tab is kept in the URL (?tab=) so it can be shared. */
export function LeaguePage() {
  const { t, i18n } = useTranslation("league");
  const d = useLeague();
  const search = useSearch({ strict: false }) as { tab?: string };
  const navigate = useNavigate();
  const tab: Tab = TABS.includes(search.tab as Tab) ? (search.tab as Tab) : "matches";
  const name = leagueName(d, i18n.language);
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-6">
      <header className="flex items-center gap-4">
        <TeamCrest name={d.league.name} shortName="K7" logoUrl={d.league.logo} size={56} useReal={false} />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-ink" dir="auto">{name}</h1>
          <p className="text-sm text-ink-muted">
            {t("season", { season: d.league.season })} · {t("format", { n: d.league.sideSize })} · {t("teams", { count: d.teams.length })}
          </p>
        </div>
      </header>
      <Tabs
        label={name}
        value={tab}
        onValueChange={(v) => void navigate({ to: "/play/league", search: { tab: v }, replace: true })}
        items={TABS.map((v) => ({
          value: v,
          label: t(`tabs.${v}`),
          "data-testid": `league-tab-${v}`,
          content: v === "matches" ? <MatchesTab /> : v === "standings" ? <StandingsTab /> : <StatsTab />,
        }))}
      />
    </div>
  );
}
