import { useTranslation } from "react-i18next";
import { ArrowsLeftRight, MonitorPlay, SoccerBall } from "@phosphor-icons/react";
import type { FixtureDetail, FixtureEvent, FixtureStat, Lineup } from "@pw/contracts";
import { Avatar, cx, EmptyState, TeamCrest } from "@pw/ui";
import { intlLocale } from "../../../lib/i18n.ts";

const minuteLabel = (e: Pick<FixtureEvent, "minute" | "extra">) => (e.extra ? `${e.minute}+${e.extra}'` : `${e.minute}'`);

function EventIcon({ e }: { e: FixtureEvent }) {
  if (e.type === "goal") return <SoccerBall aria-hidden size={18} weight="fill" className="text-ink" />;
  if (e.type === "card") {
    const red = /red/i.test(e.detail);
    return <span aria-hidden className={cx("inline-block h-4 w-3 rounded-[2px]", red ? "bg-live" : "bg-warning-fill")} />;
  }
  if (e.type === "subst") return <ArrowsLeftRight aria-hidden size={18} className="text-success" />;
  return <MonitorPlay aria-hidden size={18} className="text-info" />;
}

function eventKind(t: (k: string) => string, e: FixtureEvent): string {
  if (e.type === "goal") return /own/i.test(e.detail) ? t("event.ownGoal") : /pen/i.test(e.detail) ? t("event.penalty") : t("event.goal");
  if (e.type === "card") return /red/i.test(e.detail) ? t("event.redCard") : t("event.yellowCard");
  if (e.type === "subst") return t("event.sub");
  return t("event.var");
}

/** Overview: facts, then the events timeline — home events on the inline-start side, away on the inline-end side. */
export function OverviewTab({ d }: { d: FixtureDetail }) {
  const { t, i18n } = useTranslation("live");
  const events = [...d.events].sort((a, b) => a.minute - b.minute || (a.extra ?? 0) - (b.extra ?? 0));
  const when = new Intl.DateTimeFormat(intlLocale(i18n.language), { dateStyle: "medium", timeStyle: "short", numberingSystem: "latn" }).format(new Date(d.kickoffUtc));
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-base">
        <dt className="text-ink-muted">{t("drawer.kickoff")}</dt>
        <dd className="text-ink">{when}</dd>
        {d.venue && (
          <>
            <dt className="text-ink-muted">{t("drawer.venue")}</dt>
            <dd className="text-ink" dir="auto">
              {d.venue.name}
              {d.venue.city ? `, ${d.venue.city}` : ""}
            </dd>
          </>
        )}
        {d.round && (
          <>
            <dt className="text-ink-muted">{t("drawer.round")}</dt>
            <dd className="text-ink" dir="auto">
              {d.round}
            </dd>
          </>
        )}
      </dl>
      <section aria-labelledby="ev-h">
        <h3 id="ev-h" className="mb-3 text-lg font-semibold text-ink">
          {t("drawer.timeline")}
        </h3>
        {!events.length ? (
          <EmptyState className="py-2" text={t("drawer.noEvents")} />
        ) : (
          <ol className="relative flex flex-col gap-1" data-testid="timeline">
            <span aria-hidden className="absolute inset-y-1 start-1/2 w-px bg-line" />
            {events.map((e) => {
              const home = e.teamId === d.home.id;
              const team = home ? d.home : d.away;
              const body = (
                <span className={cx("flex min-w-0 flex-1 items-center gap-2", home ? "flex-row-reverse text-end" : "")}>
                  <EventIcon e={e} />
                  <span className="min-w-0">
                    <span className="sr-only">
                      {eventKind(t, e)}, {team.name}:{" "}
                    </span>
                    {e.type === "subst" ? (
                      <span className="block truncate" dir="auto">
                        <span className="text-ink">{e.assist?.name ?? "–"}</span>
                        <span className="block truncate text-sm text-ink-muted">
                          {t("event.for")} {e.player?.name ?? "–"}
                        </span>
                      </span>
                    ) : (
                      <span className="block truncate" dir="auto">
                        <span className={cx("text-ink", e.type === "goal" && "font-semibold")}>{e.player?.name ?? t("event.unknown")}</span>
                        {e.type === "goal" && (e.assist || /own|pen/i.test(e.detail)) && (
                          <span className="block truncate text-sm text-ink-muted">
                            {/own|pen/i.test(e.detail) ? eventKind(t, e) : t("event.assist", { name: e.assist!.name })}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                </span>
              );
              return (
                <li key={e.id} className="relative grid min-h-12 grid-cols-[1fr_auto_1fr] items-center gap-3">
                  {home ? body : <span />}
                  <span className={cx("relative z-[1] inline-flex h-7 min-w-11 items-center justify-center rounded-full border px-2 text-sm font-semibold tabular-nums", e.type === "goal" ? "border-ink bg-ink text-bg" : "border-line bg-surface text-ink-muted")} dir="ltr">
                    {minuteLabel(e)}
                  </span>
                  {home ? <span /> : body}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

/** Display order + i18n label keys for the provider's normalized stat keys. */
export const STAT_ORDER = [
  "ball_possession",
  "expected_goals",
  "total_shots",
  "shots_on_goal",
  "shots_off_goal",
  "blocked_shots",
  "shots_insidebox",
  "shots_outsidebox",
  "corner_kicks",
  "offsides",
  "fouls",
  "yellow_cards",
  "red_cards",
  "goalkeeper_saves",
  "total_passes",
  "passes_accurate",
  "passes_pct",
] as const;

export function pairStats(stats: FixtureStat[], homeId: string, awayId: string) {
  const val = (teamId: string, key: string) => {
    const s = stats.find((x) => x.teamId === teamId && x.key === key);
    if (!s) return null;
    if (s.valueNum != null) return s.valueNum;
    const n = parseFloat(String(s.valueText ?? ""));
    return Number.isFinite(n) ? n : null;
  };
  const keys = [
    ...STAT_ORDER.filter((k) => stats.some((s) => s.key === k)),
    ...[...new Set(stats.map((s) => s.key))].filter((k) => !(STAT_ORDER as readonly string[]).includes(k)),
  ];
  return keys.map((key) => ({ key, home: val(homeId, key), away: val(awayId, key) })).filter((r) => r.home != null || r.away != null);
}

const fmtStat = (key: string, v: number | null) =>
  v == null ? "–" : key === "ball_possession" || key === "passes_pct" ? `${v}%` : key === "expected_goals" ? v.toFixed(2) : String(v);

/** Stats: paired bars meeting in the middle; the leading side is drawn in the brand colour. Numbers stay LTR. */
export function StatsTab({ d }: { d: FixtureDetail }) {
  const { t } = useTranslation("live");
  const rows = pairStats(d.stats, d.home.id, d.away.id);
  if (!rows.length) return <EmptyState className="py-2" text={t("drawer.noStats")} />;
  return (
    <div className="flex flex-col gap-4" data-testid="stats">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-2">
          <TeamCrest name={d.home.name} shortName={d.home.shortName} logoUrl={d.home.logoUrl} size={24} />
          <span className="text-sm font-medium text-ink">{d.home.shortName}</span>
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="text-sm font-medium text-ink">{d.away.shortName}</span>
          <TeamCrest name={d.away.name} shortName={d.away.shortName} logoUrl={d.away.logoUrl} size={24} />
        </span>
      </div>
      {rows.map((r) => {
        const h = r.home ?? 0;
        const a = r.away ?? 0;
        const max = Math.max(h, a, 1e-9);
        const lead = h === a ? null : h > a ? "home" : "away";
        return (
          <div key={r.key}>
            <div className="flex items-baseline">
              <span className={cx("w-14 font-score text-xl tabular-nums", lead === "home" ? "font-bold text-ink" : "text-ink-muted")} dir="ltr">
                {fmtStat(r.key, r.home)}
              </span>
              <span className="flex-1 text-center text-sm text-ink-muted">{t(`stat.${r.key}`, { defaultValue: r.key.replace(/_/g, " ") })}</span>
              <span className={cx("w-14 text-end font-score text-xl tabular-nums", lead === "away" ? "font-bold text-ink" : "text-ink-muted")} dir="ltr">
                {fmtStat(r.key, r.away)}
              </span>
            </div>
            <div className="mt-1 flex gap-1" aria-hidden>
              <div className="flex h-2 flex-1 justify-end overflow-hidden rounded-full bg-surface-2">
                <div className={cx("h-full rounded-full transition-[width] duration-500", lead === "home" ? "bg-brand" : "bg-line-strong/60")} style={{ width: `${(h / max) * 100}%` }} />
              </div>
              <div className="flex h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                <div className={cx("h-full rounded-full transition-[width] duration-500", lead === "away" ? "bg-brand" : "bg-line-strong/60")} style={{ width: `${(a / max) * 100}%` }} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Formation rows from `grid "x:y"` (API-Football convention: x = line from own goal, 1 = goalkeeper; y = slot within the line).
 * Returns rows ordered goalkeeper first, players within a row ordered by y.
 */
export function formationRows(l: Lineup): Lineup["players"][] {
  const starters = l.players.filter((p) => p.starter);
  const rows = new Map<number, Lineup["players"]>();
  const loose: Lineup["players"] = [];
  for (const p of starters) {
    const mm = /^(\d+):(\d+)$/.exec(p.grid ?? "");
    if (!mm) {
      loose.push(p);
      continue;
    }
    const x = Number(mm[1]);
    if (!rows.has(x)) rows.set(x, []);
    rows.get(x)!.push(p);
  }
  for (const r of rows.values()) r.sort((a, b) => Number(a.grid!.split(":")[1]) - Number(b.grid!.split(":")[1]));
  const out = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  if (loose.length) out.push(loose);
  return out;
}

const surname = (n: string) => {
  const parts = n.split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : n;
};

function TeamShape({ l, name, flip, color }: { l: Lineup; name: string; flip: boolean; color: string }) {
  const rows = formationRows(l);
  const ordered = flip ? [...rows].reverse() : rows;
  return (
    <div className="flex min-h-[220px] flex-col justify-around gap-2 py-3" role="list" aria-label={name}>
      {ordered.map((r, i) => (
        <div key={i} className="flex justify-around" dir="ltr">
          {r.map((p) => (
            <div key={`${p.name}-${p.number}`} role="listitem" className="flex w-16 flex-col items-center text-center">
              <span className="inline-flex size-8 items-center justify-center rounded-full border-2 border-pitch-line/80 font-score text-base font-bold text-white shadow-sm" style={{ background: color }}>
                {p.number ?? ""}
              </span>
              <span className="mt-1 w-full truncate text-xs font-medium leading-tight text-pitch-line" dir="auto" title={p.name}>
                {surname(p.name)}
              </span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Lineups: both XIs on one vertical pitch (home top, away bottom), benches and coaches below. */
export function LineupsTab({ d }: { d: FixtureDetail }) {
  const { t } = useTranslation("live");
  const home = d.lineups.find((l) => l.teamId === d.home.id);
  const away = d.lineups.find((l) => l.teamId === d.away.id);
  if (!home && !away) return <EmptyState className="py-2" text={t("drawer.noLineups")} />;
  const line = "border-pitch-line/35";
  return (
    <div className="flex flex-col gap-5" data-testid="lineups">
      <div className="relative overflow-hidden rounded-lg bg-pitch">
        <div aria-hidden className="absolute inset-0 [background:repeating-linear-gradient(0deg,transparent_0_44px,rgb(255_255_255/0.035)_44px_88px)]" />
        <div aria-hidden className={cx("absolute inset-3 rounded-sm border", line)} />
        <div aria-hidden className={cx("absolute inset-x-3 top-1/2 border-t", line)} />
        <div aria-hidden className={cx("absolute left-1/2 top-1/2 size-20 -translate-x-1/2 -translate-y-1/2 rounded-full border", line)} />
        <div aria-hidden className={cx("absolute left-1/2 top-3 h-12 w-36 -translate-x-1/2 border border-t-0", line)} />
        <div aria-hidden className={cx("absolute left-1/2 bottom-3 h-12 w-36 -translate-x-1/2 border border-b-0", line)} />
        <div className="relative px-2">
          <div className="flex items-center justify-between px-3 pt-4 text-sm text-pitch-line" dir="ltr">
            <span className="font-semibold">{d.home.shortName}</span>
            <span className="tabular-nums">{home?.formation ?? ""}</span>
          </div>
          {home && <TeamShape l={home} name={d.home.name} flip={false} color={d.home.primaryColor ?? "#16181A"} />}
          {away && <TeamShape l={away} name={d.away.name} flip color={d.away.primaryColor ?? "#C94A22"} />}
          <div className="flex items-center justify-between px-3 pb-4 text-sm text-pitch-line" dir="ltr">
            <span className="font-semibold">{d.away.shortName}</span>
            <span className="tabular-nums">{away?.formation ?? ""}</span>
          </div>
        </div>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        {[home, away].map((l, i) =>
          l ? (
            <section key={l.teamId} aria-label={`${(i === 0 ? d.home : d.away).name}, ${t("drawer.bench")}`}>
              <h3 className="mb-2 text-base font-semibold text-ink">
                {(i === 0 ? d.home : d.away).name}
                <span className="ms-2 font-normal text-ink-muted">{t("drawer.bench")}</span>
              </h3>
              <ul className="flex flex-col">
                {l.players
                  .filter((p) => !p.starter)
                  .map((p) => (
                    <li key={`${p.name}-${p.number}`} className="flex min-h-9 items-center gap-3 border-b border-line text-base">
                      <span className="w-7 text-end font-score font-semibold tabular-nums text-ink-muted" dir="ltr">
                        {p.number ?? ""}
                      </span>
                      <span className="truncate text-ink" dir="auto">
                        {p.name}
                      </span>
                    </li>
                  ))}
              </ul>
              {l.coach && (
                <p className="mt-3 flex items-center gap-2 text-base">
                  <Avatar name={l.coach.name} size={28} />
                  <span className="text-ink-muted">{t("drawer.coach")}</span>
                  <span className="text-ink" dir="auto">
                    {l.coach.name}
                  </span>
                </p>
              )}
            </section>
          ) : (
            <div key={i} />
          ),
        )}
      </div>
    </div>
  );
}

