// The six Extras modules (PLAN_V2 §5). Each is a compact card; data + writes come from api.ts, pure helpers from format.ts.
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowsClockwise, Check, Plus, Trash } from "@phosphor-icons/react";
import type { FairPosition, GameDetail, ModuleId } from "@pw/contracts";
import { Badge, Button, Input } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { useMe } from "../../lib/auth.ts";
import {
  useCostWrites, useCosts, useGame, useHomeArea, useItemWrites, useItems, usePollWrites, usePolls, usePrayerClash, usePrayerTimes, useWeather,
} from "./api.ts";
import {
  BIB_SWATCH, costSummary, defaultPollOptions, formatClock, formatTemp, heatTone, itemName, itemsSummary, minutesUntil, newSeed, nextPrayer,
  parseAmount, parseNames, pollBars, splitSides, toggleVote, type TeamPlayer,
} from "./format.ts";

export type ModuleCtx = { gameId?: string };

function Note({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-ink-muted">{children}</p>;
}

// ── 1. Fair teams ───────────────────────────────────────────────────────────
function FairTeams({ gameId }: ModuleCtx) {
  const { t } = useTranslation("extras");
  const game = useGame(gameId);
  const [seed, setSeed] = useState(() => newSeed());
  const [names, setNames] = useState("");
  const fromGame: TeamPlayer[] = (game.data?.players ?? [])
    .filter((p) => p.status === "in")
    .map((p) => ({ id: p.userId, name: p.displayName, position: (p.position === "ANY" ? undefined : p.position) as FairPosition | undefined }));
  const players = fromGame.length >= 2 ? fromGame : parseNames(names).map((n, i) => ({ id: `n${i}`, name: n }));
  const split = splitSides(players, seed);
  return (
    <div className="flex flex-col gap-3">
      {fromGame.length < 2 && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("fair.namesLabel")}</span>
          <textarea className="min-h-20 rounded-md border border-line bg-surface p-2 text-sm" value={names} onChange={(e) => setNames(e.target.value)} placeholder={t("fair.namesPlaceholder")} />
        </label>
      )}
      {split ? (
        <div className="grid grid-cols-2 gap-2" data-testid="fair-sides">
          {split.sides.map((s, i) => (
            <div key={i} className="rounded-lg bg-surface-2 p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold">
                <span aria-hidden className="size-3 rounded-full border border-line" style={{ background: BIB_SWATCH[s.bib] }} />
                {t(`bib.${s.bib}`)} · {s.count}
              </div>
              <ul className="space-y-0.5 text-sm">{s.players.map((p) => <li key={p.id} className="truncate"><bdi>{p.name}</bdi></li>)}</ul>
            </div>
          ))}
        </div>
      ) : (
        <Note>{t("fair.needTwo")}</Note>
      )}
      {split && (
        <Button size="sm" variant="secondary" className="self-start" onClick={() => setSeed(newSeed())}>
          <ArrowsClockwise aria-hidden size={16} />
          {t("fair.reshuffle")}
        </Button>
      )}
    </div>
  );
}

// ── 2. Heat & weather ───────────────────────────────────────────────────────
function useWhereWhen(gameId?: string) {
  const game = useGame(gameId);
  const home = useHomeArea();
  const g: GameDetail | undefined = game.data;
  const where = g ? g.place.location : home;
  const at = g ? g.startsAt : new Date().toISOString();
  return { where, at, game: g, tz: g?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone };
}

function Weather({ gameId }: ModuleCtx) {
  const { t } = useTranslation("extras");
  const { where, at, tz } = useWhereWhen(gameId);
  const q = useWeather(where ? { ...where, at } : null);
  const locale = intlLocale();
  if (!where) return <Note>{t("state.noArea")}</Note>;
  if (q.isPending) return <Note>{t("state.loading")}</Note>;
  if (!q.data) return <Note>{t("state.unavailable")}</Note>;
  const w = q.data;
  return (
    <div className="flex flex-col gap-2" data-testid="weather">
      <div className="flex items-center gap-3">
        <span className="font-display text-4xl font-bold tabular-nums" dir="ltr">{formatTemp(w.temperatureC)}</span>
        <span className="flex flex-col text-sm text-ink-muted">
          <span>{t("weather.feels", { t: formatTemp(w.feelsLikeC) })}</span>
          <span>{t("weather.wind", { v: Math.round(w.windKmh) })}</span>
        </span>
        <Badge tone={heatTone(w.heatRisk)} className="ms-auto">{t(`heat.${w.heatRisk}`)}</Badge>
      </div>
      {w.coolerSlots.length > 0 && (
        <p className="text-sm">
          {t("weather.cooler")}{" "}
          {w.coolerSlots.map((s) => <bdi key={s.startsAt} dir="ltr" className="me-2 font-medium">{formatClock(s.startsAt, tz, locale)} ({formatTemp(s.feelsLikeC)})</bdi>)}
        </p>
      )}
    </div>
  );
}

// ── 3. Prayer times ─────────────────────────────────────────────────────────
function Prayers({ gameId }: ModuleCtx) {
  const { t } = useTranslation("extras");
  const { where, at, game } = useWhereWhen(gameId);
  const times = usePrayerTimes(where ? { ...where, date: at.slice(0, 10) } : null);
  const clash = usePrayerClash(where && game ? { ...where, start: game.startsAt, durationMin: game.durationMin } : null);
  if (!where) return <Note>{t("state.noArea")}</Note>;
  if (!times.data) return <Note>{times.isPending ? t("state.loading") : t("state.unavailable")}</Note>;
  const nxt = nextPrayer(times.data.times, Date.now());
  return (
    <div className="flex flex-col gap-2" data-testid="prayers">
      <ul className="grid grid-cols-5 gap-1 text-center">
        {times.data.times.map((p) => (
          <li key={p.name} className={`rounded-md px-1 py-1.5 ${nxt?.name === p.name ? "bg-brand-soft" : "bg-surface-2"}`}>
            <div className="text-[11px] text-ink-muted">{t(`prayer.${p.name}`)}</div>
            <div className="font-display text-sm font-bold tabular-nums" dir="ltr">{p.local}</div>
          </li>
        ))}
      </ul>
      {clash.data && (
        <p className={`text-sm ${clash.data.clear ? "text-success" : "text-warning"}`}>
          {clash.data.clear ? t("prayers.clear") : t("prayers.clash", { names: clash.data.clashes.map((c) => t(`prayer.${c.name}`)).join(", ") })}
        </p>
      )}
      {nxt && !game && <p className="text-xs text-ink-muted">{t("prayers.next")}: {t(`prayer.${nxt.name}`)} · {minutesUntil(nxt.at, Date.now())} min</p>}
    </div>
  );
}

// ── 4. Cost splitter ────────────────────────────────────────────────────────
function Costs({ gameId }: ModuleCtx) {
  const { t } = useTranslation("extras");
  const q = useCosts(gameId);
  const w = useCostWrites(gameId ?? "");
  const [amount, setAmount] = useState("");
  const locale = intlLocale();
  if (!gameId) return <Note>{t("tray.gameOnly")}</Note>;
  if (!q.data) return <Note>{q.isPending ? t("state.loading") : t("state.unavailable")}</Note>;
  const c = q.data;
  if (!c.configured) {
    if (!c.canEdit) return <Note>{t("cost.notSetPlayer")}</Note>;
    const currency = c.currency ?? "KWD";
    return (
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const minor = parseAmount(amount, currency);
          if (minor != null) w.save.mutate({ mode: "per_player", amountMinor: minor, currency, note: "" });
        }}
      >
        <label className="flex flex-1 flex-col gap-1 text-sm">
          <span className="font-medium">{t("cost.perPlayer")} ({currency})</span>
          <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} dir="ltr" />
        </label>
        <Button type="submit" size="sm">{t("cost.save")}</Button>
      </form>
    );
  }
  const s = costSummary(c, locale);
  return (
    <div className="flex flex-col gap-2" data-testid="costs">
      <div className="flex items-baseline justify-between text-sm">
        <span>{t("cost.perPlayer")}: <bdi dir="ltr" className="font-semibold">{s.perPlayer}</bdi></span>
        <span className="text-ink-muted">{t("cost.paidCount", { paid: s.paid, count: s.players })}</span>
      </div>
      <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-surface-3"><span className="block h-full bg-success" style={{ width: `${s.pct}%` }} /></span>
      <ul className="divide-y divide-line text-sm">
        {c.players.map((p) => (
          <li key={p.userId} className="flex items-center gap-2 py-1.5">
            <bdi className="min-w-0 flex-1 truncate">{p.displayName}</bdi>
            {c.canEdit ? (
              <Button size="sm" variant={p.paid ? "secondary" : "ghost"} onClick={() => w.mark.mutate({ userId: p.userId, paid: !p.paid })} aria-label={t(p.paid ? "cost.markUnpaid" : "cost.markPaid", { name: p.displayName })}>
                {p.paid && <Check aria-hidden size={14} weight="bold" />}
                {p.paid ? t("cost.paid") : t("cost.unpaid")}
              </Button>
            ) : (
              <Badge tone={p.paid ? "success" : "neutral"}>{p.paid ? t("cost.paid") : t("cost.unpaid")}</Badge>
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs text-ink-muted">{t("cost.cash")}</p>
    </div>
  );
}

// ── 5. Best-day poll ────────────────────────────────────────────────────────
function Poll({ gameId }: ModuleCtx) {
  const { t } = useTranslation("extras");
  const game = useGame(gameId);
  const scope = game.data?.group ? ("group" as const) : ("game" as const);
  const scopeId = game.data?.group?.id ?? gameId;
  const q = usePolls(scope, scopeId);
  const w = usePollWrites(scope, scopeId ?? "");
  const locale = intlLocale();
  if (!gameId) return <Note>{t("tray.gameOnly")}</Note>;
  const poll = q.data?.find((p) => p.status === "open") ?? q.data?.[0];
  if (!poll)
    return (
      <div className="flex flex-col gap-2">
        <Note>{t("poll.none")}</Note>
        <Button size="sm" className="self-start" onClick={() => w.create.mutate({ scope, scopeId: scopeId!, title: t("poll.untitled"), options: defaultPollOptions(new Date()).map((startsAt) => ({ startsAt })) })}>
          <Plus aria-hidden size={16} />
          {t("poll.create")}
        </Button>
      </div>
    );
  return (
    <div className="flex flex-col gap-2" data-testid="poll">
      <div className="flex items-center justify-between text-sm font-medium">
        <bdi>{poll.title}</bdi>
        <Badge tone={poll.status === "open" ? "brand" : "neutral"}>{t(`poll.${poll.status}`)}</Badge>
      </div>
      <ul className="flex flex-col gap-1.5">
        {pollBars(poll).map((b) => (
          <li key={b.id}>
            <button
              type="button"
              disabled={poll.status !== "open"}
              onClick={() => w.vote.mutate({ pollId: poll.id, optionIds: toggleVote(poll, b.id) })}
              className={`relative flex min-h-10 w-full items-center overflow-hidden rounded-md border px-2.5 text-sm ${b.mine ? "border-brand" : "border-line"}`}
            >
              <span aria-hidden className="absolute inset-y-0 start-0 bg-brand-soft" style={{ width: `${b.pct}%` }} />
              <span className="relative flex-1 text-start" dir="ltr">{new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", hour: "2-digit", minute: "2-digit", numberingSystem: "latn" }).format(new Date(b.startsAt))}</span>
              <span className="relative font-display font-bold tabular-nums">{b.votes}</span>
              {b.mine && <Check aria-hidden size={14} weight="bold" className="relative ms-1.5 text-brand" />}
            </button>
          </li>
        ))}
      </ul>
      {poll.canManage && poll.status === "open" && (
        <Button size="sm" variant="secondary" className="self-start" onClick={() => w.close.mutate(poll.id)}>{t("poll.close")}</Button>
      )}
    </div>
  );
}

// ── 6. Who brings what ──────────────────────────────────────────────────────
function Items({ gameId }: ModuleCtx) {
  const { t } = useTranslation("extras");
  const { data: me } = useMe();
  const q = useItems(gameId);
  const w = useItemWrites(gameId ?? "");
  if (!gameId) return <Note>{t("tray.gameOnly")}</Note>;
  if (!q.data) return <Note>{q.isPending ? t("state.loading") : t("state.unavailable")}</Note>;
  const d = q.data;
  const sum = itemsSummary(d);
  return (
    <div className="flex flex-col gap-2" data-testid="items">
      <p className="text-xs text-ink-muted">{t("items.summary", { claimed: sum.claimed, total: sum.total })}</p>
      {!d.items.length && <Note>{t("items.none")}</Note>}
      <ul className="divide-y divide-line text-sm">
        {d.items.map((i) => {
          const mine = i.claimedBy?.userId === me?.id;
          return (
            <li key={i.id} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate">
                {itemName(i, t)}{i.quantity > 1 && <span className="text-ink-muted" dir="ltr"> ×{i.quantity}</span>}
                {i.claimedBy && <span className="block text-xs text-ink-muted">{mine ? t("items.you") : <bdi>{i.claimedBy.displayName}</bdi>}</span>}
              </span>
              {(!i.claimedBy || mine) && (
                <Button size="sm" variant={mine ? "secondary" : "ghost"} onClick={() => (mine ? w.unclaim.mutate(i.id) : w.claim.mutate(i.id))}>
                  {mine ? t("items.unclaim") : t("items.claim")}
                </Button>
              )}
              {d.canEdit && (
                <button type="button" className="grid size-8 place-items-center rounded-md text-ink-muted hover:bg-surface-2" aria-label={t("items.remove", { name: itemName(i, t) })} onClick={() => w.remove.mutate(i.id)}>
                  <Trash aria-hidden size={16} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {d.canEdit && (
        <div className="flex flex-wrap gap-1.5">
          {(["ball", "bibs", "cones", "water", "first_aid"] as const).filter((k) => !d.items.some((i) => i.kind === k)).map((k) => (
            <Button key={k} size="sm" variant="secondary" onClick={() => w.add.mutate({ kind: k, quantity: 1 })}>
              <Plus aria-hidden size={14} />
              {t(`item.${k}`)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export const MODULES: Record<ModuleId, (p: ModuleCtx) => ReactNode> = {
  fairTeams: (p) => <FairTeams {...p} />,
  weather: (p) => <Weather {...p} />,
  prayerTimes: (p) => <Prayers {...p} />,
  costSplitter: (p) => <Costs {...p} />,
  bestDayPoll: (p) => <Poll {...p} />,
  whoBrings: (p) => <Items {...p} />,
};
