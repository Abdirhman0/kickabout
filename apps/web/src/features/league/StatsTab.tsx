import { useState } from "react";
import { useTranslation } from "react-i18next";
import { topAssists, topScorers, type ScorerRow } from "@pw/league";
import { Avatar, Button, Card, Sheet, TeamCrest } from "@pw/ui";
import { useLeague } from "./data.ts";

/** Stats tab: Top Scorers + Top Assists (no xG, no odds — we don't have that data for an amateur league). */
export function StatsTab() {
  const d = useLeague();
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <LeaderCard kind="scorers" rows={topScorers(d)} />
      <LeaderCard kind="assists" rows={topAssists(d)} />
    </div>
  );
}

function LeaderRow({ row, rank, kind }: { row: ScorerRow; rank: number; kind: "scorers" | "assists" }) {
  const { t } = useTranslation("league");
  const value = kind === "scorers" ? row.goals : row.assists;
  const sub = [t(`positions.${row.player.position}`), `#${row.player.number}`];
  if (kind === "scorers" && row.penalties) sub.push(t("stats.penalties", { count: row.penalties }));
  return (
    <li className="flex items-center gap-3 py-2.5" data-testid={`leader-${kind}`}>
      <span className="w-5 text-center font-display text-ink-muted tabular-nums">{rank}</span>
      <span className="relative">
        <Avatar name={row.player.name} src={row.player.photo} size={44} />
        <span className="absolute -bottom-1 -end-1 rounded-full bg-surface p-0.5">
          <TeamCrest name={row.team.name} shortName={row.team.shortName} logoUrl={row.team.logo} size={18} useReal={false} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-ink"><bdi>{row.player.name}</bdi></span>
        <span className="block truncate text-xs text-ink-muted">
          {row.team.name} · {sub.join(" · ")}
        </span>
      </span>
      <span className="font-display text-2xl font-bold tabular-nums text-ink" aria-label={t(`stats.${kind}Count`, { count: value })}>
        {value}
      </span>
    </li>
  );
}

function LeaderCard({ kind, rows }: { kind: "scorers" | "assists"; rows: ScorerRow[] }) {
  const { t } = useTranslation("league");
  const [open, setOpen] = useState(false);
  return (
    <Card className="flex flex-col p-4" data-testid={`card-${kind}`}>
      <h3 className="mb-1 text-base font-semibold">{t(`stats.${kind}`)}</h3>
      {rows.length ? (
        <ol className="divide-y divide-line">
          {rows.slice(0, 3).map((r, i) => (
            <LeaderRow key={r.player.id} row={r} rank={i + 1} kind={kind} />
          ))}
        </ol>
      ) : (
        <p className="py-6 text-sm text-ink-muted">{t("stats.none")}</p>
      )}
      {rows.length > 3 && (
        <Button variant="secondary" className="mt-3 self-start" onClick={() => setOpen(true)} data-testid={`show-all-${kind}`}>
          {t("stats.showAll")}
        </Button>
      )}
      <Sheet open={open} onOpenChange={setOpen} title={t(`stats.${kind}`)} closeLabel={t("common:actions.close")}>
        <ol className="divide-y divide-line">
          {rows.map((r, i) => (
            <LeaderRow key={r.player.id} row={r} rank={i + 1} kind={kind} />
          ))}
        </ol>
      </Sheet>
    </Card>
  );
}
