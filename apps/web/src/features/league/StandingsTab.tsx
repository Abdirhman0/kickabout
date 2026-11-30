import { useTranslation } from "react-i18next";
import { standings } from "@pw/league";
import { Card, TeamCrest, cx } from "@pw/ui";
import { useLeague } from "./data.ts";

const formTone = { W: "bg-success text-white", D: "bg-surface-3 text-ink", L: "bg-danger text-white" } as const;

/** League table, computed from results (3 pts win, 1 draw). */
export function StandingsTab() {
  const { t } = useTranslation("league");
  const rows = standings(useLeague());
  const num = "px-2 py-2.5 text-end font-display tabular-nums";
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full min-w-[560px] text-sm" data-testid="standings">
        <caption className="sr-only">{t("tabs.standings")}</caption>
        <thead className="text-xs text-ink-muted">
          <tr className="border-b border-line">
            <th scope="col" className="w-10 px-2 py-2 text-center">#</th>
            <th scope="col" className="px-2 py-2 text-start">{t("table.team")}</th>
            <th scope="col" className="px-2 py-2 text-end" title={t("table.playedLong")}>{t("table.played")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.won")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.drawn")}</th>
            <th scope="col" className="px-2 py-2 text-end">{t("table.lost")}</th>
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
                  <TeamCrest name={r.team.name} shortName={r.team.shortName} logoUrl={r.team.logo} size={24} useReal={false} />
                  {r.team.name}
                </span>
              </th>
              <td className={num}>{r.played}</td>
              <td className={num}>{r.won}</td>
              <td className={num}>{r.drawn}</td>
              <td className={num}>{r.lost}</td>
              <td className={num} dir="ltr">{r.goalDiff > 0 ? `+${r.goalDiff}` : r.goalDiff}</td>
              <td className={cx(num, "font-semibold text-ink")}>{r.points}</td>
              <td className="px-2 py-2.5">
                <span className="flex gap-1" aria-label={r.form.map((f) => t(`form.${f}`)).join(", ")}>
                  {r.form.map((f, k) => (
                    <span key={k} aria-hidden className={cx("grid size-5 place-items-center rounded-full text-[11px] font-semibold", formTone[f])}>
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
