// Discover home (PLAN_V2 §4): search-first hero, three tools, featured players and clubs by country.
import { useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ClockCounterClockwise, FilmSlate, IdentificationCard, LinkSimple } from "@phosphor-icons/react";
import type { FeaturedCountry, FeaturedPlayer, TeamLite } from "@pw/contracts";
import { cx, Skeleton, Tabs } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { displayName, FEATURED_COUNTRIES, pushRecent, readRecent, useFeatured, type RecentEntity } from "./api.ts";
import { EntitySearch, type PickedEntity } from "./EntitySearch.tsx";
import { ClubMark, Flag, PlayerMark, usePosition } from "./ui.tsx";

function useOpenEntity() {
  const navigate = useNavigate();
  return (e: PickedEntity | RecentEntity) => {
    pushRecent({ type: e.type, id: e.id, name: e.name, countryIso2: e.countryIso2 });
    if (e.type === "team") void navigate({ to: "/discover/team/$id", params: { id: e.id } });
    else void navigate({ to: "/discover/player/$id", params: { id: e.id } });
  };
}

function PlayerLink({ p, shared }: { p: FeaturedPlayer; shared?: boolean }) {
  const pos = usePosition();
  return (
    <Link
      to="/discover/player/$id"
      params={{ id: p.id }}
      onClick={() => pushRecent({ type: "player", id: p.id, name: p.name, countryIso2: p.nationalityIso2 })}
      className="group flex min-h-16 items-center gap-3 rounded-md px-2 py-2 hover:bg-surface-2"
      data-testid="featured-player"
    >
      <PlayerMark id={p.id} name={p.name} size={44} shared={shared} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold text-ink">
          <bdi>{displayName(p.name)}</bdi>
        </span>
        <span className="flex items-center gap-1.5 truncate text-sm text-ink-muted">
          <Flag iso2={p.nationalityIso2} />
          {p.currentTeam ? <bdi className="truncate">{p.currentTeam.name}</bdi> : p.position !== "UNK" && pos(p.position)}
        </span>
      </span>
    </Link>
  );
}

function ClubLink({ c }: { c: TeamLite }) {
  return (
    <Link
      to="/discover/team/$id"
      params={{ id: c.id }}
      onClick={() => pushRecent({ type: "team", id: c.id, name: c.name, countryIso2: c.countryIso2 })}
      className="flex min-h-14 items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-2"
      data-testid="featured-club"
    >
      <ClubMark id={c.id} name={c.name} shortName={c.shortName} logoUrl={c.logoUrl} size={32} shared />
      <span className="min-w-0 flex-1 truncate text-base font-medium text-ink">
        <bdi>{c.name}</bdi>
      </span>
    </Link>
  );
}

function CountryPanel({ c }: { c: FeaturedCountry }) {
  const { t } = useTranslation("discover");
  return (
    <div className="grid gap-8 desk:grid-cols-2">
      <div>
        <h3 className="mb-1 px-2 text-sm font-medium text-ink-muted">{t("home.clubsIn", { country: c.country.name })}</h3>
        <ul className="grid gap-x-4 sm:grid-cols-2 desk:grid-cols-1">
          {c.teams.map((tm) => (
            <li key={tm.id}>
              <ClubLink c={tm} />
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3 className="mb-1 px-2 text-sm font-medium text-ink-muted">{t("home.playersFrom", { country: c.country.name })}</h3>
        <ul className="grid gap-x-4 sm:grid-cols-2 desk:grid-cols-1">
          {c.players.map((p) => (
            <li key={p.id}>
              <PlayerLink p={p} shared />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function FeaturedSkeleton() {
  return (
    <div aria-hidden className="grid gap-3 desk:grid-cols-2">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-2 py-2">
          <Skeleton className="size-11" rounded="full" />
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  );
}

export function DiscoverHome() {
  const { t } = useTranslation("discover");
  useDocumentTitle(t("home.docTitle"));
  const open = useOpenEntity();
  const featured = useFeatured();
  const [recent] = useState(readRecent);
  const countries = useMemo(() => {
    const order = FEATURED_COUNTRIES as readonly string[];
    return [...(featured.data?.countries ?? [])]
      .filter((c) => c.teams.length || c.players.length)
      .sort((a, b) => order.indexOf(a.country.iso2) - order.indexOf(b.country.iso2));
  }, [featured.data]);
  const pair = featured.data?.pairs[0];

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-16 pt-8 desk:px-6 desk:pt-14">
      {/* hero: search first */}
      <section className="max-w-[760px]" aria-labelledby="discover-h">
        <h1 id="discover-h" className="text-4xl font-semibold leading-[1.05] tracking-[-0.025em] text-ink desk:text-6xl">
          {t("home.title")}
        </h1>
        <p className="mt-4 max-w-[54ch] text-lg text-ink-muted desk:text-xl">{t("home.lead")}</p>
        <div className="mt-7" id="discover-search">
          <EntitySearch label={t("home.searchLabel")} placeholder={t("home.searchPlaceholder")} kinds={["player", "team"]} onPick={open} size="lg" showRecent testId="discover-search" />
        </div>
        {recent.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="recent">
            <span className="inline-flex items-center gap-1.5 text-sm text-ink-muted">
              <ClockCounterClockwise aria-hidden size={16} />
              {t("search.recent")}
            </span>
            {recent.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => open(r)}
                className="relative inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-sm font-medium text-ink after:absolute after:-inset-y-1 after:inset-x-0 after:content-[''] hover:border-line-strong"
              >
                <Flag iso2={r.countryIso2} />
                <bdi>{displayName(r.name)}</bdi>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* the three tools */}
      <section className="mt-12 grid gap-4 desk:mt-16 desk:grid-cols-[1.35fr_1fr] desk:grid-rows-2" aria-label={t("home.toolsLabel")}>
        <Link
          to="/discover/connect"
          search={pair ? { from: pair.from.id, to: pair.to.id } : {}}
          className="group relative flex flex-col justify-between overflow-hidden rounded-xl bg-brand p-6 text-brand-ink shadow-md transition-transform active:scale-[0.99] motion-reduce:active:scale-100 desk:row-span-2 desk:p-8"
          data-testid="tool-connect"
        >
          <div>
            <LinkSimple aria-hidden size={32} weight="bold" />
            <h2 className="mt-5 text-3xl font-semibold tracking-[-0.015em] desk:text-4xl">{t("home.connect.title")}</h2>
            <p className="mt-2 max-w-[40ch] text-lg opacity-90">{t("home.connect.text")}</p>
          </div>
          {pair && (
            <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-2 text-lg" aria-hidden>
              <span className="rounded-full bg-brand-ink/15 px-3.5 py-1.5 font-medium">
                <bdi>{displayName(pair.from.name)}</bdi>
              </span>
              <span className="h-0.5 w-10 rounded-full bg-brand-ink/60" />
              <span className="font-score text-2xl font-bold">?</span>
              <span className="h-0.5 w-10 rounded-full bg-brand-ink/60" />
              <span className="rounded-full bg-brand-ink/15 px-3.5 py-1.5 font-medium">
                <bdi>{displayName(pair.to.name)}</bdi>
              </span>
            </div>
          )}
          <span className="mt-6 inline-flex text-base font-semibold underline-offset-4 group-hover:underline">{pair ? t("home.connect.tryPair") : t("home.connect.action")}</span>
        </Link>

        <button
          type="button"
          onClick={() => {
            document.getElementById("discover-search")?.scrollIntoView({ block: "center", behavior: "smooth" });
            (document.querySelector("[data-testid=discover-search-input]") as HTMLInputElement | null)?.focus({ preventScroll: true });
          }}
          className="group flex items-start gap-4 rounded-xl border border-line bg-surface p-6 text-start shadow-sm transition-[border-color,box-shadow] hover:border-line-strong/50 hover:shadow-md"
          data-testid="tool-profiles"
        >
          <IdentificationCard aria-hidden size={30} weight="duotone" className="mt-0.5 shrink-0 text-brand" />
          <span>
            <span className="block text-xl font-semibold text-ink">{t("home.profiles.title")}</span>
            <span className="mt-1 block text-base text-ink-muted">{t("home.profiles.text")}</span>
            <span className="mt-3 inline-flex text-base font-semibold text-brand underline-offset-4 group-hover:underline">{t("home.profiles.action")}</span>
          </span>
        </button>

        <Link
          to="/discover/moments"
          className="group flex items-start gap-4 rounded-xl border border-line bg-surface p-6 shadow-sm transition-[border-color,box-shadow] hover:border-line-strong/50 hover:shadow-md"
          data-testid="tool-moments"
        >
          <FilmSlate aria-hidden size={30} weight="duotone" className="mt-0.5 shrink-0 text-action" />
          <span>
            <span className="block text-xl font-semibold text-ink">{t("home.moments.title")}</span>
            <span className="mt-1 block text-base text-ink-muted">{t("home.moments.text")}</span>
            <span className="mt-3 inline-flex text-base font-semibold text-brand underline-offset-4 group-hover:underline">{t("home.moments.action")}</span>
          </span>
        </Link>
      </section>

      {/* featured by country */}
      <section className="mt-14" aria-labelledby="featured-h" data-testid="featured">
        <h2 id="featured-h" className="text-2xl font-semibold text-ink">
          {t("home.featuredTitle")}
        </h2>
        <p className="mt-1 text-base text-ink-muted">{t("home.featuredLead")}</p>
        <div className="mt-4 rounded-xl border border-line bg-surface p-3 shadow-sm desk:p-5">
          {featured.isPending ? (
            <FeaturedSkeleton />
          ) : featured.isError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 p-3">
              <p className="text-base text-ink-muted">{t("home.featuredError")}</p>
              <button type="button" className="min-h-11 font-semibold text-brand" onClick={() => void featured.refetch()}>
                {t("common.retry")}
              </button>
            </div>
          ) : (
            <Tabs
              label={t("home.countriesLabel")}
              items={countries.map((c) => ({
                value: c.country.iso2,
                "data-testid": `country-tab-${c.country.iso2}`,
                label: (
                  <span className="inline-flex items-center gap-2">
                    <Flag iso2={c.country.iso2} />
                    {c.country.name}
                  </span>
                ),
                content: <CountryPanel c={c} />,
              }))}
            />
          )}
        </div>
      </section>

      {featured.data && featured.data.players.length > 0 && (
        <section className="mt-12" aria-labelledby="stars-h">
          <h2 id="stars-h" className="text-2xl font-semibold text-ink">
            {t("home.starsTitle")}
          </h2>
          <ul className={cx("mt-3 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3")}>
            {featured.data.players.map((p) => (
              <li key={p.id}>
                <PlayerLink p={p} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
