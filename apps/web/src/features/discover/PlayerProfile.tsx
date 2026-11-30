// Player profile (PLAN_V2 §4.1): identity header + career as a vertical timeline (club crests, years, apps, goals).
import type { ReactNode } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { m, type Variants } from "motion/react";
import { LinkSimple } from "@phosphor-icons/react";
import type { DiscoverCareerStint, DiscoverPlayer } from "@pw/contracts";
import { buttonClass, cx, EmptyState, Skeleton, SkeletonText } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { intlLocale } from "../../lib/i18n.ts";
import { displayName, usePlayerProfile } from "./api.ts";
import { ClubMark, Fact, Flag, PlayerMark, QueryGate, Years, usePosition } from "./ui.tsx";

const timeline: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.06, delayChildren: 0.1 } } };
const stint: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { type: "spring", stiffness: 360, damping: 32 } },
};

export function ProfileFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation("discover");
  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 pb-16 pt-4 desk:px-6 desk:pt-8">
      <Link to="/discover" className="mb-2 inline-flex min-h-11 items-center text-sm font-medium text-ink-muted hover:text-ink">
        {t("common.backToDiscover")}
      </Link>
      {children}
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-8">
      <div className="flex items-center gap-5">
        <Skeleton className="size-24" rounded="full" />
        <div className="flex-1">
          <Skeleton className="mb-3 h-9 w-2/3 max-w-sm" />
          <SkeletonText lines={1} className="max-w-xs" />
        </div>
      </div>
      <Skeleton className="h-20 w-full" rounded="lg" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-4">
          <Skeleton className="h-6 w-16" />
          <Skeleton className="size-10" rounded="full" />
          <Skeleton className="h-5 flex-1" />
        </div>
      ))}
    </div>
  );
}

function Stat({ value, label, testId }: { value: number | null; label: string; testId?: string }) {
  return (
    <div className="flex flex-col" data-testid={testId}>
      <span className="font-score text-4xl font-extrabold leading-none text-ink tabular" dir="ltr">
        {value ?? "–"}
      </span>
      <span className="mt-1 text-sm text-ink-muted">{label}</span>
    </div>
  );
}

function StintRow({ s, first, last }: { s: DiscoverCareerStint; first: boolean; last: boolean }) {
  const { t } = useTranslation("discover");
  return (
    <m.li variants={stint} className="relative grid grid-cols-[4.75rem_44px_1fr] gap-x-3 desk:grid-cols-[6.5rem_48px_1fr] desk:gap-x-4" data-testid="career-stint">
      {/* years */}
      <div className="flex flex-col items-end pt-3 text-end">
        <span className={cx("font-score text-2xl font-bold leading-none tabular desk:text-3xl", s.current ? "text-brand" : "text-ink")} dir="ltr">
          {s.start ?? "–"}
        </span>
        <span className="mt-1 text-sm text-ink-muted" dir="ltr">
          {s.current ? t("common.now") : s.end !== null && s.end !== s.start ? s.end : ""}
        </span>
      </div>
      {/* rail */}
      <div className="relative flex justify-center">
        <span aria-hidden className={cx("absolute w-0.5 bg-line-strong/40", first ? "top-6" : "top-0", last ? "h-6" : "bottom-0")} />
        <span className={cx("relative z-[1] mt-1 inline-flex size-11 items-center justify-center rounded-full border bg-surface desk:size-12", s.current ? "border-brand border-2" : "border-line")}>
          <ClubMark id={s.team.id} name={s.team.name} shortName={s.team.shortName} logoUrl={s.team.logoUrl} size={28} />
        </span>
      </div>
      {/* club + numbers */}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-2 border-b border-line py-3">
        <div className="min-w-0">
          <Link to="/discover/team/$id" params={{ id: s.team.id }} className="inline-flex min-h-7 items-center text-lg font-semibold text-ink underline-offset-4 hover:underline">
            <bdi>{s.team.name}</bdi>
          </Link>
          <p className="flex items-center gap-2 text-sm text-ink-muted">
            <Flag iso2={s.team.countryIso2} />
            <Years label={s.years} />
            {s.current && <span className="font-medium text-brand">{t("player.currentClub")}</span>}
          </p>
        </div>
        {(s.apps !== null || s.goals !== null) && (
          <dl className="flex gap-5 text-end">
            <div>
              <dt className="text-xs text-ink-muted">{t("player.apps")}</dt>
              <dd className="font-score text-xl font-bold leading-tight text-ink tabular" dir="ltr">
                {s.apps ?? "–"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-muted">{t("player.goals")}</dt>
              <dd className="font-score text-xl font-bold leading-tight text-ink tabular" dir="ltr">
                {s.goals ?? "–"}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </m.li>
  );
}

function PlayerView({ p }: { p: DiscoverPlayer }) {
  const { t, i18n } = useTranslation("discover");
  const pos = usePosition();
  const name = displayName(p.name);
  useDocumentTitle(name);
  const dated = p.career.filter((s) => s.start !== null);
  const undated = p.career.filter((s) => s.start === null);
  const born = p.birthDate ? new Intl.DateTimeFormat(`${intlLocale(i18n.language)}-u-nu-latn`, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${p.birthDate}T12:00:00Z`)) : null;

  return (
    <article data-testid="player-profile">
      <header className="flex flex-col gap-6">
        <div className="flex flex-col gap-5 desk:flex-row desk:items-center">
          <PlayerMark id={p.id} name={p.name} size={96} shared />
          <div className="min-w-0 flex-1">
            <h1 className="text-4xl font-semibold tracking-[-0.02em] text-ink desk:text-5xl">
              <bdi>{name}</bdi>
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg text-ink-muted">
              {p.nationality && (
                <span className="inline-flex items-center gap-2">
                  <Flag iso2={p.nationality.iso2} />
                  {p.nationality.name}
                </span>
              )}
              {p.position !== "UNK" && <span>{pos(p.position)}</span>}
            </p>
          </div>
          {p.career.length > 0 && (
            <Link to="/discover/connect" search={{ from: p.id }} className={buttonClass({ variant: "primary", size: "lg" })} data-testid="connect-with">
              <LinkSimple aria-hidden size={20} />
              {t("player.connect")}
            </Link>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-line bg-surface p-4 shadow-sm desk:grid-cols-4 desk:p-5">
          <Fact label={t("player.age")} testId="fact-age">
            {p.age !== null ? (
              <>
                <span className="tabular">{p.age}</span>
                {born && <span className="ms-2 text-sm font-normal text-ink-muted">{born}</span>}
              </>
            ) : (
              "–"
            )}
          </Fact>
          <Fact label={t("player.height")}>{p.heightCm !== null ? <span className="tabular">{t("player.heightValue", { cm: p.heightCm })}</span> : "–"}</Fact>
          <Fact label={t("player.position")}>{pos(p.position)}</Fact>
          <Fact label={t("player.currentClub")} testId="fact-club">
            {p.currentTeam ? (
              <Link to="/discover/team/$id" params={{ id: p.currentTeam.id }} className="inline-flex items-center gap-2 underline-offset-4 hover:underline">
                <ClubMark id={p.currentTeam.id} name={p.currentTeam.name} shortName={p.currentTeam.shortName} logoUrl={p.currentTeam.logoUrl} size={22} />
                <bdi className="truncate">{p.currentTeam.name}</bdi>
              </Link>
            ) : (
              <span className="text-ink-muted">{t("player.noClub")}</span>
            )}
          </Fact>
        </dl>
      </header>

      <section className="mt-10" aria-labelledby="career-h">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <h2 id="career-h" className="text-2xl font-semibold text-ink">
            {t("player.career")}
          </h2>
          <div className="flex gap-8">
            <Stat value={p.totals.clubs} label={t("player.clubs")} testId="total-clubs" />
            <Stat value={p.totals.apps} label={t("player.apps")} />
            <Stat value={p.totals.goals} label={t("player.goals")} />
          </div>
        </div>
        {p.career.length === 0 ? (
          <EmptyState text={t("player.noCareer")} />
        ) : (
          <>
            <m.ol variants={timeline} initial="hidden" animate="show" data-testid="career" aria-label={t("player.career")}>
              {dated.map((s, i) => (
                <StintRow key={`${s.team.id}-${s.start}-${i}`} s={s} first={i === 0} last={i === dated.length - 1} />
              ))}
            </m.ol>
            {undated.length > 0 && (
              <>
                <h3 className="mt-8 text-base font-semibold text-ink-muted">{t("player.undated")}</h3>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {undated.map((s, i) => (
                    <li key={`${s.team.id}-${i}`}>
                      <Link to="/discover/team/$id" params={{ id: s.team.id }} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line bg-surface px-3 text-sm font-medium text-ink hover:border-line-strong">
                        <ClubMark id={s.team.id} name={s.team.name} shortName={s.team.shortName} logoUrl={s.team.logoUrl} size={20} />
                        <bdi>{s.team.name}</bdi>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
        <p className="mt-6 text-sm text-ink-muted">{t("common.source")}</p>
      </section>
    </article>
  );
}

export function PlayerProfilePage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const q = usePlayerProfile(id);
  return (
    <ProfileFrame>
      <QueryGate q={q} skeleton={<ProfileSkeleton />}>
        {() => <PlayerView p={q.data!} />}
      </QueryGate>
    </ProfileFrame>
  );
}

export { ProfileSkeleton };
