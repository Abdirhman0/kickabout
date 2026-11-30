// Club profile (PLAN_V2 §4.1): header, season selector, squad by position, arrivals/departures, coach history.
import { useMemo } from "react";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CaretLeft, CaretRight, SignIn, SignOut } from "@phosphor-icons/react";
import type { DiscoverTeam, PlayerPosition, SquadMember, TransferRow } from "@pw/contracts";
import { controlClass, cx, EmptyState, IconButton, Monogram } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { displayName, seasonLabel, useTeamProfile } from "./api.ts";
import { ProfileFrame, ProfileSkeleton } from "./PlayerProfile.tsx";
import { ClubMark, Fact, Flag, QueryGate, Years, usePosition } from "./ui.tsx";

const POSITIONS: PlayerPosition[] = ["GK", "DF", "MF", "FW", "UNK"];

function SquadGroup({ pos, players }: { pos: PlayerPosition; players: SquadMember[] }) {
  const position = usePosition();
  const { t } = useTranslation("discover");
  return (
    <section aria-labelledby={`sq-${pos}`} data-testid={`squad-${pos}`}>
      <h3 id={`sq-${pos}`} className="mb-1 flex items-baseline justify-between border-b-2 border-ink pb-1.5 text-base font-semibold text-ink">
        {position(pos, true)}
        <span className="font-score text-lg font-bold text-ink-muted tabular" dir="ltr">
          {players.length}
        </span>
      </h3>
      <ul>
        {players.map((p) => (
          <li key={p.id}>
            <Link to="/discover/player/$id" params={{ id: p.id }} className="flex min-h-12 items-center gap-3 border-b border-line py-1.5 hover:bg-surface-2/60">
              <Monogram name={displayName(p.name)} size={32} />
              <span className="min-w-0 flex-1 truncate text-base text-ink">
                <bdi>{displayName(p.name)}</bdi>
              </span>
              <Flag iso2={p.nationalityIso2} />
              {p.apps !== null && (
                <span className="w-10 text-end font-score text-base font-bold text-ink-muted tabular" dir="ltr" title={t("player.apps")}>
                  {p.apps}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Moves({ rows, kind }: { rows: TransferRow[]; kind: "in" | "out" }) {
  const { t } = useTranslation("discover");
  if (!rows.length) return <p className="py-3 text-base text-ink-muted">{t("team.noMoves")}</p>;
  return (
    <ul data-testid={kind === "in" ? "arrivals" : "departures"}>
      {rows.map((p) => (
        <li key={p.id} className="flex min-h-12 items-center gap-3 border-b border-line py-1.5">
          <Monogram name={displayName(p.name)} size={28} />
          <Link to="/discover/player/$id" params={{ id: p.id }} className="min-w-0 flex-1 truncate text-base font-medium text-ink underline-offset-4 hover:underline">
            <bdi>{displayName(p.name)}</bdi>
          </Link>
          {p.otherTeam && (
            <Link to="/discover/team/$id" params={{ id: p.otherTeam.id }} className="flex min-w-0 max-w-[50%] items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
              <span className="shrink-0">{t(kind === "in" ? "team.from" : "team.to")}</span>
              <ClubMark id={p.otherTeam.id} name={p.otherTeam.name} shortName={p.otherTeam.shortName} logoUrl={p.otherTeam.logoUrl} size={18} />
              <bdi className="truncate">{p.otherTeam.name}</bdi>
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

function SeasonPicker({ team, onPick }: { team: DiscoverTeam; onPick: (s: number) => void }) {
  const { t } = useTranslation("discover");
  const i = team.season === null ? -1 : team.seasons.indexOf(team.season);
  if (!team.seasons.length || team.season === null) return null;
  const older = team.seasons[i + 1];
  const newer = team.seasons[i - 1];
  return (
    <div className="flex items-center gap-1" dir="ltr">
      <IconButton label={t("team.olderSeason")} icon={<CaretLeft size={18} />} variant="secondary" disabled={older === undefined} onClick={() => older !== undefined && onPick(older)} data-testid="season-older" />
      <label className="sr-only" htmlFor="season-select">
        {t("team.season")}
      </label>
      <select
        id="season-select"
        value={team.season}
        onChange={(e) => onPick(Number(e.target.value))}
        className={cx(controlClass, "w-auto min-w-32 cursor-pointer font-medium tabular")}
        data-testid="season-select"
      >
        {team.seasons.map((s) => (
          <option key={s} value={s}>
            {seasonLabel(s)}
          </option>
        ))}
      </select>
      <IconButton label={t("team.newerSeason")} icon={<CaretRight size={18} />} variant="secondary" disabled={newer === undefined} onClick={() => newer !== undefined && onPick(newer)} data-testid="season-newer" />
    </div>
  );
}

function TeamView({ team, onSeason, updating }: { team: DiscoverTeam; onSeason: (s: number) => void; updating: boolean }) {
  const { t } = useTranslation("discover");
  useDocumentTitle(team.name);
  const groups = useMemo(() => POSITIONS.map((p) => ({ pos: p, list: team.squad[p] })).filter((g) => g.list.length), [team]);
  return (
    <article data-testid="club-profile">
      <header className="flex flex-col gap-6">
        <div className="flex flex-col gap-5 desk:flex-row desk:items-center">
          <span className="inline-flex size-24 shrink-0 items-center justify-center rounded-full border border-line bg-surface shadow-sm">
            <ClubMark id={team.id} name={team.name} shortName={team.shortName} logoUrl={team.logoUrl} size={64} shared />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-4xl font-semibold tracking-[-0.02em] text-ink desk:text-5xl">
              <bdi>{team.name}</bdi>
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg text-ink-muted">
              {team.country && (
                <span className="inline-flex items-center gap-2">
                  <Flag iso2={team.country.iso2} />
                  {team.country.name}
                </span>
              )}
              {team.league && (
                <Link to="/league/$id" params={{ id: team.league.id }} className="underline-offset-4 hover:text-ink hover:underline">
                  <bdi>{team.league.name}</bdi>
                </Link>
              )}
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-line bg-surface p-4 shadow-sm desk:grid-cols-4 desk:p-5">
          <Fact label={t("team.founded")}>{team.founded !== null ? <span className="tabular">{team.founded}</span> : "–"}</Fact>
          <Fact label={t("team.venue")}>{team.venue ? <bdi>{team.venue.name}</bdi> : "–"}</Fact>
          <Fact label={t("team.capacity")}>{team.venue?.capacity ? <span className="tabular">{new Intl.NumberFormat("en-US").format(team.venue.capacity)}</span> : "–"}</Fact>
          <Fact label={t("team.coach")}>{team.coaches.find((c) => c.current)?.coach.name ?? "–"}</Fact>
        </dl>
      </header>

      <section className="mt-10" aria-labelledby="squad-h">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 id="squad-h" className="text-2xl font-semibold text-ink">
              {team.season !== null ? t("team.squadIn", { season: seasonLabel(team.season) }) : t("team.squad")}
            </h2>
            {team.season !== null && <p className="text-base text-ink-muted">{t("team.squadCount", { count: team.squadSize })}</p>}
          </div>
          <SeasonPicker team={team} onPick={onSeason} />
        </div>
        <div className={cx("transition-opacity duration-[var(--dur-base)]", updating && "opacity-50")} aria-busy={updating || undefined}>
          {groups.length === 0 ? (
            <EmptyState text={t("team.noSquad")} />
          ) : (
            <div className="grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4" data-testid="squad">
              {groups.map((g) => (
                <SquadGroup key={g.pos} pos={g.pos} players={g.list} />
              ))}
            </div>
          )}
        </div>
      </section>

      {team.previousSeason !== null && (
        <section className="mt-12 grid gap-8 desk:grid-cols-2" aria-label={t("team.moves", { season: seasonLabel(team.previousSeason) })}>
          <div>
            <h2 className="mb-1 flex items-center gap-2 text-xl font-semibold text-ink">
              <SignIn aria-hidden size={22} className="text-success rtl:-scale-x-100" />
              {t("team.arrivals")}
              <span className="font-score text-lg font-bold text-ink-muted tabular">{team.arrivals.length}</span>
            </h2>
            <p className="mb-2 text-sm text-ink-muted">{t("team.vsPrevious", { season: seasonLabel(team.previousSeason) })}</p>
            <Moves rows={team.arrivals} kind="in" />
          </div>
          <div>
            <h2 className="mb-1 flex items-center gap-2 text-xl font-semibold text-ink">
              <SignOut aria-hidden size={22} className="text-action rtl:-scale-x-100" />
              {t("team.departures")}
              <span className="font-score text-lg font-bold text-ink-muted tabular">{team.departures.length}</span>
            </h2>
            <p className="mb-2 text-sm text-ink-muted">{t("team.vsPrevious", { season: seasonLabel(team.previousSeason) })}</p>
            <Moves rows={team.departures} kind="out" />
          </div>
        </section>
      )}

      <section className="mt-12" aria-labelledby="coach-h">
        <h2 id="coach-h" className="mb-2 text-xl font-semibold text-ink">
          {t("team.coaches")}
        </h2>
        {team.coaches.length === 0 ? (
          <EmptyState text={t("team.noCoaches")} />
        ) : (
          <ol data-testid="coaches" className="grid gap-x-8 desk:grid-cols-2">
            {team.coaches.map((c, i) => (
              <li key={`${c.coach.id}-${i}`} className="flex min-h-12 items-center gap-3 border-b border-line py-1.5">
                <Monogram name={c.coach.name} size={28} />
                <bdi className={cx("min-w-0 flex-1 truncate text-base", c.current ? "font-semibold text-ink" : "text-ink")}>{c.coach.name}</bdi>
                <Flag iso2={c.coach.nationalityIso2} />
                <span className={cx("w-28 text-end font-score text-lg font-bold", c.current ? "text-brand" : "text-ink-muted")}>
                  <Years label={c.years} />
                </span>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-6 text-sm text-ink-muted">{t("common.source")}</p>
      </section>
    </article>
  );
}

export function ClubProfilePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const search = useSearch({ strict: false }) as { season?: number };
  const navigate = useNavigate();
  const q = useTeamProfile(id, search.season);
  return (
    <ProfileFrame>
      <QueryGate q={q} skeleton={<ProfileSkeleton />}>
        {() => (
          <TeamView
            team={q.data!}
            updating={q.isPlaceholderData && q.isFetching}
            onSeason={(s) => void navigate({ to: "/discover/team/$id", params: { id }, search: { season: s }, replace: true, resetScroll: false })}
          />
        )}
      </QueryGate>
    </ProfileFrame>
  );
}
