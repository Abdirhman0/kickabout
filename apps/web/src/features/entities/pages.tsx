// Entity pages (§11.6): Player, Team, League, Country. Data from the knowledge graph (Wikidata, CC0).
import { useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, LogIn, LogOut } from "lucide-react";
import type { PlayerPosition, SquadMember, TransferRow } from "@pw/contracts";
import { ApiError } from "../../lib/api.ts";
import { Chip, EmptyState, ErrorState, LoadingState, Monogram, Panel, SectionTitle, cx } from "@pw/ui";
import {
  Facts, Flag, OpenInGraph, PlayerSummary, PositionLabel, Sparkline, TeamLink, TeamSummary, useCountry, useLeague, useNum, usePlayer, useSquad,
  useTeam, useTransfers, years,
} from "./components.tsx";

const POSITIONS: PlayerPosition[] = ["GK", "DF", "MF", "FW", "UNK"];

function Page({ children }: { children: ReactNode }) {
  return <div className="max-w-[1200px] mx-auto px-4 md:px-6 py-6 flex flex-col gap-6">{children}</div>;
}

function QueryState({ q, children }: { q: { isPending: boolean; error: unknown; refetch: () => unknown }; children: () => ReactNode }) {
  const { t } = useTranslation();
  const { t: te } = useTranslation("entities");
  if (q.isPending) return <LoadingState label={t("state.loading")} />;
  if (q.error) {
    if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState text={te("common.notFound")} />;
    return <ErrorState text={t("state.error")} retryLabel={t("state.retry")} onRetry={() => void q.refetch()} />;
  }
  return <>{children()}</>;
}

function Source() {
  const { t } = useTranslation("entities");
  return <p className="text-[12px] text-text-lo">{t("common.source")}</p>;
}

const th = "h-9 px-2 text-[12px] font-medium uppercase tracking-[0.04em] text-text-lo text-start border-b border-line";
const td = "h-9 px-2 border-b border-line";

// ── Player ───────────────────────────────────────────────────────────────────
export function PlayerPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { t } = useTranslation("entities");
  const q = usePlayer(id);
  return (
    <Page>
      <QueryState q={q}>
        {() => {
          const p = q.data!;
          const goals = p.career.map((c) => c.goals ?? 0);
          const present = t("common.present");
          return (
            <>
              <Panel className="p-5 flex flex-col gap-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <PlayerSummary id={id} />
                  <OpenInGraph id={id} />
                </div>
                <Facts
                  items={[
                    { label: t("player.position"), value: <PositionLabel pos={p.position} /> },
                    p.nationality && { label: t("player.nationality"), value: <span className="inline-flex items-center gap-2"><Flag iso2={p.nationality.iso2} />{p.nationality.name}</span> },
                    { label: t("player.marketValue"), value: <span className="text-text-md" data-testid="market-value">{t("player.premium")}</span> },
                  ]}
                />
              </Panel>
              <Panel className="p-5">
                <SectionTitle action={goals.some((g) => g > 0) ? <Sparkline values={goals} label={t("player.goalsPerStint")} /> : undefined}>{t("player.career")}</SectionTitle>
                {p.career.length === 0 ? (
                  <EmptyState text={t("player.noCareer")} />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[14px] border-collapse" data-testid="career-table">
                      <thead>
                        <tr>
                          <th className={th}>{t("player.club")}</th>
                          <th className={th}>{t("player.years")}</th>
                          <th className={cx(th, "text-end")}>{t("player.apps")}</th>
                          <th className={cx(th, "text-end")}>{t("player.goals")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.career.map((c, i) => (
                          <tr key={`${c.team.id}-${i}`}>
                            <td className={td}>
                              <TeamLink {...c.team} />
                            </td>
                            <td className={cx(td, "font-mono text-text-md")} dir="ltr">
                              {years(c.start, c.end, present)}
                            </td>
                            <td className={cx(td, "font-mono text-end")}>{c.apps ?? "—"}</td>
                            <td className={cx(td, "font-mono text-end")}>{c.goals ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
              <Source />
            </>
          );
        }}
      </QueryState>
    </Page>
  );
}

// ── Team ─────────────────────────────────────────────────────────────────────
function SquadList({ players }: { players: SquadMember[] }) {
  const { t } = useTranslation("entities");
  const groups = POSITIONS.map((pos) => ({ pos, list: players.filter((p) => p.position === pos) })).filter((g) => g.list.length);
  return (
    <div className="grid gap-5 md:grid-cols-2" data-testid="squad">
      {groups.map((g) => (
        <section key={g.pos}>
          <h3 className="text-[12px] uppercase tracking-[0.04em] text-text-lo mb-1">{t(`positions.${g.pos}`)}</h3>
          <ul>
            {g.list.map((p) => (
              <li key={p.id} className="h-9 flex items-center gap-2 border-b border-line">
                <Monogram name={p.name} size={22} />
                <Link to="/player/$id" params={{ id: p.id }} className="truncate hover:text-info">
                  {p.name}
                </Link>
                <Flag iso2={p.nationalityIso2} className="ms-auto" />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function TransferList({ rows, kind }: { rows: TransferRow[]; kind: "in" | "out" }) {
  const { t } = useTranslation("entities");
  if (!rows.length) return <p className="text-text-md text-[13px] py-2">{t("team.noTransfers")}</p>;
  return (
    <ul>
      {rows.map((p) => (
        <li key={p.id} className="min-h-9 py-1 flex items-center gap-2 border-b border-line text-[14px]">
          <Link to="/player/$id" params={{ id: p.id }} className="truncate hover:text-info">
            {p.name}
          </Link>
          {p.otherTeam && (
            <span className="ms-auto text-text-md text-[13px] truncate">
              {t(kind === "in" ? "team.from" : "team.to", { team: p.otherTeam.name })}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TeamPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { t } = useTranslation("entities");
  const q = useTeam(id);
  const [picked, setPicked] = useState<number | undefined>(undefined);
  const season = picked ?? q.data?.seasons[0];
  const squad = useSquad(id, season);
  const transfers = useTransfers(id, season);
  const present = t("common.present");
  return (
    <Page>
      <QueryState q={q}>
        {() => {
          const team = q.data!;
          return (
            <>
              <Panel className="p-5 flex flex-wrap items-start justify-between gap-4">
                <TeamSummary id={id} />
                <OpenInGraph id={team.canonicalId} season={season} />
              </Panel>
              <Panel className="p-5">
                <SectionTitle
                  action={
                    team.seasons.length > 0 && (
                      <label className="flex items-center gap-2 text-[13px] text-text-md">
                        {t("team.season")}
                        <select
                          value={season}
                          onChange={(e) => setPicked(Number(e.target.value))}
                          className="h-8 px-2 rounded-sm bg-bg-2 border border-line text-text-hi font-mono"
                          data-testid="season-select"
                          dir="ltr"
                        >
                          {team.seasons.map((s) => (
                            <option key={s} value={s}>{`${s}/${String((s + 1) % 100).padStart(2, "0")}`}</option>
                          ))}
                        </select>
                      </label>
                    )
                  }
                >
                  {t("team.squad")}
                  {squad.data && <span className="ms-2 text-text-lo text-[13px] normal-case tracking-normal font-sans">{t("team.squadCount", { count: squad.data.players.length })}</span>}
                </SectionTitle>
                {squad.isPending ? null : squad.data && squad.data.players.length ? <SquadList players={squad.data.players} /> : <EmptyState text={t("team.noSquad")} />}
              </Panel>
              <div className="grid gap-6 md:grid-cols-2">
                <Panel className="p-5" as="section">
                  <SectionTitle action={transfers.data ? <Chip>{t("team.vsPrevious", { season: transfers.data.previousSeason })}</Chip> : undefined}>
                    <span className="inline-flex items-center gap-2">
                      <LogIn size={16} strokeWidth={1.5} aria-hidden className="rtl:-scale-x-100" />
                      {t("team.arrivals")}
                    </span>
                  </SectionTitle>
                  {transfers.data && <TransferList rows={transfers.data.arrivals} kind="in" />}
                </Panel>
                <Panel className="p-5" as="section">
                  <SectionTitle>
                    <span className="inline-flex items-center gap-2">
                      <LogOut size={16} strokeWidth={1.5} aria-hidden className="rtl:-scale-x-100" />
                      {t("team.departures")}
                    </span>
                  </SectionTitle>
                  {transfers.data && <TransferList rows={transfers.data.departures} kind="out" />}
                </Panel>
              </div>
              <Panel className="p-5">
                <SectionTitle>
                  <span className="inline-flex items-center gap-2">
                    <ArrowLeftRight size={16} strokeWidth={1.5} aria-hidden />
                    {t("team.coaches")}
                  </span>
                </SectionTitle>
                {team.coaches.length === 0 ? (
                  <EmptyState text={t("team.noCoaches")} />
                ) : (
                  <ul data-testid="coaches">
                    {team.coaches.map((c, i) => (
                      <li key={`${c.coach.id}-${i}`} className="h-9 flex items-center gap-2 border-b border-line">
                        <Monogram name={c.coach.name} size={22} />
                        <span className="truncate">{c.coach.name}</span>
                        <Flag iso2={c.coach.nationalityIso2} />
                        <span className="ms-auto font-mono text-text-md text-[13px]" dir="ltr">
                          {years(c.start, c.end, present)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Source />
            </>
          );
        }}
      </QueryState>
    </Page>
  );
}

// ── League ───────────────────────────────────────────────────────────────────
export function LeaguePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { t } = useTranslation("entities");
  const [season, setSeason] = useState<number | undefined>(undefined);
  const q = useLeague(id, season);
  return (
    <Page>
      <QueryState q={q}>
        {() => {
          const l = q.data!;
          return (
            <>
              <Panel className="p-5 flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <Monogram name={l.name} size={48} />
                  <div className="min-w-0">
                    <h1 className="font-display uppercase tracking-[0.04em] text-[32px] leading-[1.1] truncate">{l.name}</h1>
                    <div className="flex items-center gap-2 text-text-md text-[13px]">
                      {l.country && (
                        <Link to="/country/$iso2" params={{ iso2: l.country.iso2.toLowerCase() }} className="inline-flex items-center gap-2 hover:text-info">
                          <Flag iso2={l.country.iso2} />
                          {l.country.name}
                        </Link>
                      )}
                      {l.tier !== null && <Chip>{t("league.tierValue", { n: l.tier })}</Chip>}
                    </div>
                  </div>
                </div>
                <OpenInGraph id={l.id} season={l.season ?? undefined} />
              </Panel>
              <Panel className="p-5">
                <SectionTitle
                  action={
                    l.seasons.length > 0 && (
                      <select
                        aria-label={t("league.season")}
                        value={l.season ?? undefined}
                        onChange={(e) => setSeason(Number(e.target.value))}
                        className="h-8 px-2 rounded-sm bg-bg-2 border border-line text-text-hi font-mono"
                        dir="ltr"
                      >
                        {l.seasons.map((s) => (
                          <option key={s} value={s}>{`${s}/${String((s + 1) % 100).padStart(2, "0")}`}</option>
                        ))}
                      </select>
                    )
                  }
                >
                  {t("league.teams")}
                </SectionTitle>
                {l.teams.length === 0 ? (
                  <EmptyState text={t("league.noTeams")} />
                ) : (
                  <ul className="grid gap-x-6 md:grid-cols-2">
                    {l.teams.map((tm) => (
                      <li key={tm.id} className="h-9 flex items-center border-b border-line">
                        <TeamLink {...tm} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              <Source />
            </>
          );
        }}
      </QueryState>
    </Page>
  );
}

// ── Country ──────────────────────────────────────────────────────────────────
export function CountryPage() {
  const { iso2 } = useParams({ strict: false }) as { iso2: string };
  const { t } = useTranslation("entities");
  const num = useNum();
  const q = useCountry(iso2);
  const players = useMemo(() => q.data?.topPlayers ?? [], [q.data]);
  return (
    <Page>
      <QueryState q={q}>
        {() => {
          const c = q.data!;
          return (
            <>
              <Panel className="p-5 flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <Flag iso2={c.iso2} className="text-[40px]" />
                  <div>
                    <h1 className="font-display uppercase tracking-[0.04em] text-[32px] leading-[1.1]">{c.name}</h1>
                    <p className="text-text-md text-[13px]">{t("country.counts", { teams: num(c.counts.teams), players: num(c.counts.players) })}</p>
                  </div>
                </div>
                <OpenInGraph id={c.id} />
              </Panel>
              <div className="grid gap-6 md:grid-cols-3">
                <Panel className="p-5">
                  <SectionTitle>{t("country.leagues")}</SectionTitle>
                  {c.leagues.length === 0 ? (
                    <EmptyState text={t("country.noLeagues")} />
                  ) : (
                    <ul>
                      {c.leagues.map((l) => (
                        <li key={l.id} className="h-9 flex items-center gap-2 border-b border-line">
                          <Link to="/league/$id" params={{ id: l.id }} className="truncate hover:text-info">
                            {l.name}
                          </Link>
                          {l.tier !== null && <span className="ms-auto font-mono text-text-lo text-[12px]">{l.tier}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
                <Panel className="p-5">
                  <SectionTitle>{t("country.topTeams")}</SectionTitle>
                  <ul>
                    {c.topTeams.map((tm) => (
                      <li key={tm.id} className="h-9 flex items-center border-b border-line">
                        <TeamLink {...tm} />
                      </li>
                    ))}
                  </ul>
                </Panel>
                <Panel className="p-5">
                  <SectionTitle>{t("country.topPlayers")}</SectionTitle>
                  <ul>
                    {players.map((p) => (
                      <li key={p.id} className="h-9 flex items-center gap-2 border-b border-line">
                        <Monogram name={p.name} size={22} />
                        <Link to="/player/$id" params={{ id: p.id }} className="truncate hover:text-info">
                          {p.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
              <Source />
            </>
          );
        }}
      </QueryState>
    </Page>
  );
}
