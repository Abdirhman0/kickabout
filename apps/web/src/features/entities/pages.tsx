// League and Country pages (Wikidata, CC0). Player and club profiles are in features/discover.
import { useState, type ReactNode } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Badge, Card, controlClass, cx, EmptyState, Monogram, SectionTitle } from "@pw/ui";
import { ProfileFrame, ProfileSkeleton } from "../discover/PlayerProfile.tsx";
import { QueryGate } from "../discover/ui.tsx";
import { seasonLabel } from "../discover/api.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { Flag, TeamLink, useCountry, useLeague, useNum } from "./components.tsx";

function Header({ mark, title, sub }: { mark: ReactNode; title: string; sub?: ReactNode }) {
  useDocumentTitle(title);
  return (
    <header className="mb-8 flex items-center gap-5">
      {mark}
      <div className="min-w-0">
        <h1 className="text-4xl font-semibold tracking-[-0.02em] text-ink desk:text-5xl">
          <bdi>{title}</bdi>
        </h1>
        {sub && <div className="mt-2 flex flex-wrap items-center gap-3 text-lg text-ink-muted">{sub}</div>}
      </div>
    </header>
  );
}

function Source() {
  const { t } = useTranslation("entities");
  return <p className="mt-6 text-sm text-ink-muted">{t("common.source")}</p>;
}

export function LeaguePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const { t } = useTranslation("entities");
  const [season, setSeason] = useState<number | undefined>(undefined);
  const q = useLeague(id, season);
  return (
    <ProfileFrame>
      <QueryGate q={q} skeleton={<ProfileSkeleton />}>
        {() => {
          const l = q.data!;
          return (
            <>
              <Header
                mark={<Monogram name={l.name} size={72} />}
                title={l.name}
                sub={
                  <>
                    {l.country && (
                      <Link to="/country/$iso2" params={{ iso2: l.country.iso2.toLowerCase() }} className="inline-flex min-h-11 items-center gap-2 hover:text-ink">
                        <Flag iso2={l.country.iso2} />
                        {l.country.name}
                      </Link>
                    )}
                    {l.tier !== null && <Badge>{t("league.tierValue", { n: l.tier })}</Badge>}
                  </>
                }
              />
              <Card className="p-4 desk:p-6">
                <SectionTitle
                  action={
                    l.seasons.length > 0 && (
                      <select aria-label={t("league.season")} value={l.season ?? undefined} onChange={(e) => setSeason(Number(e.target.value))} className={cx(controlClass, "w-auto tabular")}>
                        {l.seasons.map((s) => (
                          <option key={s} value={s}>
                            {seasonLabel(s)}
                          </option>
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
                  <ul className="grid gap-x-6 sm:grid-cols-2">
                    {l.teams.map((tm) => (
                      <li key={tm.id} className="border-b border-line">
                        <TeamLink {...tm} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Source />
            </>
          );
        }}
      </QueryGate>
    </ProfileFrame>
  );
}

export function CountryPage() {
  const { iso2 } = useParams({ strict: false }) as { iso2: string };
  const { t } = useTranslation("entities");
  const num = useNum();
  const q = useCountry(iso2);
  return (
    <ProfileFrame>
      <QueryGate q={q} skeleton={<ProfileSkeleton />}>
        {() => {
          const c = q.data!;
          return (
            <>
              <Header mark={<Flag iso2={c.iso2} className="text-[56px]" />} title={c.name} sub={t("country.counts", { teams: num(c.counts.teams), players: num(c.counts.players) })} />
              <div className="grid gap-4 desk:grid-cols-3">
                <Card className="p-4 desk:p-5">
                  <SectionTitle>{t("country.leagues")}</SectionTitle>
                  {c.leagues.length === 0 ? (
                    <EmptyState text={t("country.noLeagues")} />
                  ) : (
                    <ul>
                      {c.leagues.map((l) => (
                        <li key={l.id} className="flex min-h-11 items-center gap-2 border-b border-line">
                          <Link to="/league/$id" params={{ id: l.id }} className="truncate text-ink underline-offset-4 hover:underline">
                            <bdi>{l.name}</bdi>
                          </Link>
                          {l.tier !== null && <span className="ms-auto text-sm text-ink-muted tabular">{l.tier}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card className="p-4 desk:p-5">
                  <SectionTitle>{t("country.topTeams")}</SectionTitle>
                  <ul>
                    {c.topTeams.map((tm) => (
                      <li key={tm.id} className="border-b border-line">
                        <TeamLink {...tm} />
                      </li>
                    ))}
                  </ul>
                </Card>
                <Card className="p-4 desk:p-5">
                  <SectionTitle>{t("country.topPlayers")}</SectionTitle>
                  <ul>
                    {c.topPlayers.map((p) => (
                      <li key={p.id} className="flex min-h-11 items-center gap-2.5 border-b border-line">
                        <Monogram name={p.name} size={24} />
                        <Link to="/discover/player/$id" params={{ id: p.id }} className="truncate text-ink underline-offset-4 hover:underline">
                          <bdi>{p.name}</bdi>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>
              <Source />
            </>
          );
        }}
      </QueryGate>
    </ProfileFrame>
  );
}
