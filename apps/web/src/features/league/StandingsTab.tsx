import { useTranslation } from "react-i18next";
import { standings } from "@pw/league";
import { Card, TeamCrest, cx } from "@pw/ui";
import { useLeague } from "./data.ts";

const formTone = { W: "bg-success text-white", D: "bg-surface-3 text-ink", L: "bg-danger text-white" } as const;

export type StandingsTableRow = {
  team: { id: string; name: string; shortName: string; logo?: string | null };
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDiff: number;
  points: number;
  form: ("W" | "D" | "L")[];
};

/** League table (P W D L [GF GA] GD Pts form) — shared by the mock league and group leagues. */
export function StandingsTable({ rows, caption, goals = false, testId = "standings" }: { rows: StandingsTableRow[]; caption: string; goals?: boolean; testId?: string }) {
  const { t } = useTranslation("league");
  const num = "px-2 py-2.5 text-end font-display tabular-nums";
  return (
    <Card className="overflow-x-auto p-0">
      <table className={cx("w-full text-sm", goals ? "min-w-[620px]" : "min-w-[560px]")} data-testid={testId}>
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs text-ink-muted">
          <tr className="border-b border-line">
            <th scope="col" className="w-10 px-2 py-2 text-center">#</th>
            <th scope="col" className="px-2 py-2 text-start">{t("table.team")}</th>
            <th scope="col" className="px-2 py-2 text-end" title={t("table.playedLong")}>{t("table.played")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.won")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.drawn")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.lost")}</th>
            {goals && (
              <>
                <th scope="col" className="px-2 py-2 text-end" title={t("table.goalsForLong")}>{t("table.goalsFor")}</th>
                <th scope="col" className="px-2 py-2 text-end" title={t("table.goalsAgainstLong")}>{t("table.goalsAgainst")}</th>
              </>
            )}
            <th scope="col" className="px-2 py-2 text-end" title={t("table.goalDiffLong")}>{t("table.goalDiff")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.points")}</th>
            <th scope="col" className="px-2 py-2 text-start">{t("table.form")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.team.id} className="border-b border-line last:border-0">
              <td className="px-2 py-2.5 text-center font-display tabular-nums text-ink-muted">{i + 1}</td>
              <th scope="row" className="px-2 py-2.5 text-start font-medium">
                <span className="flex items-center gap-2.5">
                  <TeamCrest name={r.team.name} shortName={r.team.shortName} logoUrl={r.team.logo ?? null} size={24} useReal={false} />
                  {r.team.name}
                </span>
              </th>
              <td className={num}>{r.played}</td>
              <td className={num}>{r.won}</td>
              <td className={num}>{r.drawn}</td>
              <td className={num}>{r.lost}</td>
              {goals && (
                <>
                  <td className={num}>{r.goalsFor}</td>
                  <td className={num}>{r.goalsAgainst}</td>
                </>
              )}
              <td className={num} dir="ltr">{r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff}</td>
              <td className={cx(num, "font-semibold text-ink")}>{r.points}</td>
              <td className="px-2 py-2.5">
                <span className="flex gap-1" aria-label={r.form.map((f) => t(`form.${f}`)).join(", ")}>
                  {r.form.map((f, k) => (
                    <span key={k} aria-hidden className={cx("grid size-5 place-items-center rounded-full text-xs font-semibold", formTone[f])}>
                      {t(`formShort.${f}`)}
                    </span>
                  ))}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** League table, computed from results (3 pts win, 1 draw). */
export function StandingsTab() {
  const { t } = useTranslation("league");
  return <StandingsTable rows={standings(useLeague())} caption={t("tabs.standings")} />;
}
