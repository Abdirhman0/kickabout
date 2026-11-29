import { useTranslation } from "react-i18next";
import { ArrowLeftRight, Goal, MonitorPlay, RectangleVertical } from "lucide-react";
import type { FixtureDetail, FixtureEvent, FixtureStat, Lineup } from "@pw/contracts";
import { cx, EmptyState, Monogram } from "@pw/ui";

const minuteLabel = (e: Pick<FixtureEvent, "minute" | "extra">) =>
  e.extra ? `${e.minute}+${e.extra}'` : `${e.minute}'`;

function EventIcon({ e }: { e: FixtureEvent }) {
  const p = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;
  if (e.type === "goal") return <Goal {...p} className="text-goal" />;
  if (e.type === "card") {
    const red = /red/i.test(e.detail);
    return <RectangleVertical {...p} className={red ? "text-live" : "text-warn"} fill="currentColor" />;
  }
  if (e.type === "subst") return <ArrowLeftRight {...p} className="text-text-md" />;
  return <MonitorPlay {...p} className="text-info" />;
}

function eventKind(t: (k: string) => string, e: FixtureEvent): string {
  if (e.type === "goal")
    return /own/i.test(e.detail)
      ? t("event.ownGoal")
      : /pen/i.test(e.detail)
        ? t("event.penalty")
        : t("event.goal");
  if (e.type === "card") return /red/i.test(e.detail) ? t("event.redCard") : t("event.yellowCard");
  if (e.type === "subst") return t("event.sub");
  return t("event.var");
}

/** Overview: timeline of goals (with assists), cards and substitutions. */
export function OverviewTab({ d }: { d: FixtureDetail }) {
  const { t } = useTranslation("live");
  const events = [...d.events].sort((a, b) => a.minute - b.minute || (a.extra ?? 0) - (b.extra ?? 0));
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-text-lo">{t("drawer.kickoff")}</dt>
        <dd className="font-mono text-text-md" dir="ltr">
          {new Intl.DateTimeFormat("en-GB", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "UTC",
          }).format(new Date(d.kickoffUtc))}{" "}
          UTC
        </dd>
        {d.venue && (
          <>
            <dt className="text-text-lo">{t("drawer.venue")}</dt>
            <dd className="text-text-md" dir="auto">
              {d.venue.name}
              {d.venue.city ? ` · ${d.venue.city}` : ""}
              {d.venue.capacity ? (
                <span className="font-mono" dir="ltr">
                  {" "}
                  · {d.venue.capacity.toLocaleString("en-US")}
                </span>
              ) : null}
            </dd>
          </>
        )}
        {d.round && (
          <>
            <dt className="text-text-lo">{t("drawer.round")}</dt>
            <dd className="text-text-md" dir="auto">
              {d.round}
            </dd>
          </>
        )}
      </dl>
      <section aria-label={t("drawer.timeline")}>
        <h3 className="font-display uppercase tracking-[0.04em] text-[14px] text-text-md border-b border-line pb-1 mb-1">
          {t("drawer.timeline")}
        </h3>
        {!events.length ? (
          <EmptyState text={t("drawer.noEvents")} />
        ) : (
          <ol className="flex flex-col" data-testid="timeline">
            {events.map((e) => {
              const home = e.teamId === d.home.id;
              const team = home ? d.home : d.away;
              return (
                <li key={e.id} className="flex items-center gap-3 min-h-9 border-b border-line text-[13px]">
                  <span className="w-12 shrink-0 font-mono text-text-md tabular-nums" dir="ltr">
                    {minuteLabel(e)}
                  </span>
                  <EventIcon e={e} />
                  <span
                    className="w-10 shrink-0 font-display uppercase tracking-[0.04em] text-text-lo"
                    dir="ltr"
                  >
                    {team.shortName}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="sr-only">{eventKind(t, e)}: </span>
                    {e.type === "subst" ? (
                      <span dir="auto">
                        <span className="text-text-hi">{e.assist?.name ?? "—"}</span>
                        <span className="text-text-lo"> {t("event.for")} </span>
                        <span className="text-text-md">{e.player?.name ?? "—"}</span>
                      </span>
                    ) : (
                      <span dir="auto">
                        <span className={cx(e.type === "goal" ? "text-text-hi font-medium" : "text-text-hi")}>
                          {e.player?.name ?? t("event.unknown")}
                        </span>
                        {e.type === "goal" && e.assist && (
                          <span className="text-text-md">
                            {" "}
                            · {t("event.assist", { name: e.assist.name })}
                          </span>
                        )}
                        {e.type === "goal" && /own|pen/i.test(e.detail) && (
                          <span className="text-text-lo"> ({eventKind(t, e)})</span>
                        )}
                      </span>
                    )}
                  </span>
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
  return keys
    .map((key) => ({ key, home: val(homeId, key), away: val(awayId, key) }))
    .filter((r) => r.home != null || r.away != null);
}

const fmtStat = (key: string, v: number | null) =>
  v == null
    ? "–"
    : key === "ball_possession" || key === "passes_pct"
      ? `${v}%`
      : key === "expected_goals"
        ? v.toFixed(2)
        : String(v);

/** Stats: paired bars (home grows toward the start edge, away toward the end edge). */
export function StatsTab({ d }: { d: FixtureDetail }) {
  const { t } = useTranslation("live");
  const rows = pairStats(d.stats, d.home.id, d.away.id);
  if (!rows.length) return <EmptyState text={t("drawer.noStats")} />;
  return (
    <div className="flex flex-col" data-testid="stats">
      <div
        className="flex justify-between font-display uppercase tracking-[0.04em] text-[14px] text-text-md pb-2"
        dir="ltr"
      >
        <span>{d.home.shortName}</span>
        <span>{d.away.shortName}</span>
      </div>
      {rows.map((r) => {
        const total = (r.home ?? 0) + (r.away ?? 0);
        const hp = total > 0 ? ((r.home ?? 0) / total) * 100 : 50;
        return (
          <div key={r.key} className="py-2 border-b border-line">
            <div className="flex items-center text-[13px]" dir="ltr">
              <span className="w-14 font-mono tabular-nums text-text-hi">{fmtStat(r.key, r.home)}</span>
              <span className="flex-1 text-center text-text-md" dir="auto">
                {t(`stat.${r.key}`, { defaultValue: r.key.replace(/_/g, " ") })}
              </span>
              <span className="w-14 font-mono tabular-nums text-text-hi text-end">
                {fmtStat(r.key, r.away)}
              </span>
            </div>
            <div className="mt-1.5 flex gap-0.5 h-1" dir="ltr" aria-hidden>
              <div className="flex-1 flex justify-end bg-bg-2">
                <div className="h-full bg-text-hi" style={{ width: `${hp}%` }} />
              </div>
              <div className="flex-1 bg-bg-2">
                <div className="h-full bg-text-lo" style={{ width: `${100 - hp}%` }} />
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
    const m = /^(\d+):(\d+)$/.exec(p.grid ?? "");
    if (!m) {
      loose.push(p);
      continue;
    }
    const x = Number(m[1]);
    if (!rows.has(x)) rows.set(x, []);
    rows.get(x)!.push(p);
  }
  for (const r of rows.values())
    r.sort((a, b) => Number(a.grid!.split(":")[1]) - Number(b.grid!.split(":")[1]));
  const out = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  if (loose.length) out.push(loose);
  return out;
}

const shortName = (n: string) => {
  const parts = n.split(/\s+/);
  return parts.length > 1 ? parts.slice(1).join(" ") : n;
};

function TeamShape({ l, name, flip }: { l: Lineup; name: string; flip: boolean }) {
  const rows = formationRows(l);
  const ordered = flip ? [...rows].reverse() : rows;
  return (
    <div
      className={cx("flex flex-col justify-around gap-1 py-2 min-h-[200px]", flip ? "" : "")}
      aria-label={name}
    >
      {ordered.map((r, i) => (
        <div key={i} className="flex justify-around" dir="ltr">
          {r.map((p) => (
            <div key={`${p.name}-${p.number}`} className="flex flex-col items-center w-14 text-center">
              <span className="inline-flex items-center justify-center size-6 rounded-full border border-text-md bg-bg-0 font-mono text-[12px] text-text-hi">
                {p.number ?? "·"}
              </span>
              <span
                className="mt-0.5 text-[11px] leading-tight text-text-md truncate w-full"
                dir="auto"
                title={p.name}
              >
                {shortName(p.name)}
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
  if (!home && !away) return <EmptyState text={t("drawer.noLineups")} />;
  return (
    <div className="flex flex-col gap-4" data-testid="lineups">
      <div className="relative border border-line rounded-md bg-bg-1 overflow-hidden">
        <div aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-line" />
        <div
          aria-hidden
          className="absolute start-1/2 top-1/2 size-16 -translate-x-1/2 -translate-y-1/2 rtl:translate-x-1/2 rounded-full border border-line"
        />
        <div
          aria-hidden
          className="absolute start-1/2 top-0 w-28 h-8 -translate-x-1/2 rtl:translate-x-1/2 border border-t-0 border-line"
        />
        <div
          aria-hidden
          className="absolute start-1/2 bottom-0 w-28 h-8 -translate-x-1/2 rtl:translate-x-1/2 border border-b-0 border-line"
        />
        <div className="relative">
          <div className="flex justify-between px-3 pt-2 text-[12px]" dir="ltr">
            <span className="font-display uppercase tracking-[0.04em] text-text-hi">{d.home.shortName}</span>
            <span className="font-mono text-text-md">{home?.formation ?? ""}</span>
          </div>
          {home && <TeamShape l={home} name={d.home.name} flip={false} />}
          {away && <TeamShape l={away} name={d.away.name} flip />}
          <div className="flex justify-between px-3 pb-2 text-[12px]" dir="ltr">
            <span className="font-display uppercase tracking-[0.04em] text-text-hi">{d.away.shortName}</span>
            <span className="font-mono text-text-md">{away?.formation ?? ""}</span>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 text-[13px]">
        {[home, away].map((l, i) =>
          l ? (
            <section key={l.teamId} aria-label={t("drawer.bench")}>
              <h3 className="font-display uppercase tracking-[0.04em] text-[14px] text-text-md border-b border-line pb-1 mb-1">
                {(i === 0 ? d.home : d.away).shortName} · {t("drawer.bench")}
              </h3>
              <ul className="flex flex-col gap-0.5">
                {l.players
                  .filter((p) => !p.starter)
                  .map((p) => (
                    <li key={`${p.name}-${p.number}`} className="flex gap-2">
                      <span className="w-6 font-mono text-text-lo text-end" dir="ltr">
                        {p.number ?? ""}
                      </span>
                      <span className="text-text-md truncate" dir="auto">
                        {p.name}
                      </span>
                    </li>
                  ))}
              </ul>
              {l.coach && (
                <p className="mt-2 flex items-center gap-2 text-text-md">
                  <Monogram name={l.coach.name} size={20} />
                  <span className="text-text-lo">{t("drawer.coach")}</span>
                  <span dir="auto">{l.coach.name}</span>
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
