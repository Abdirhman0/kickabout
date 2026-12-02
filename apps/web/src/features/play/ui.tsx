// Feature components for the v2 Play screens (kit primitives stay in packages/ui). The one bold element is the
// "fixture ticket": a date stub in the score face torn off from the game body — every game reads like a matchday ticket.
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { m } from "motion/react";
import { CopySimple, MapPin as MapPinIcon, ShareNetwork, UsersThree } from "@phosphor-icons/react";
import { localDateOf, type GameSummary, type GroupSummary, type PositionHint } from "@pw/contracts";
import { Badge, Button, cx, GeneratedCrest, ProgressMeter, toast, type Tone } from "@pw/ui";
import { intlLocale } from "../../lib/i18n.ts";
import { money } from "./api.ts";
import "./play.css";

// ── formatting ──────────────────────────────────────────────────────────────
const at = (date: string) => new Date(`${date}T12:00:00Z`);
const fmt = (date: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(), { ...o, timeZone: "UTC", numberingSystem: "latn" }).format(at(date));
export const weekdayShort = (date: string) => fmt(date, { weekday: "short" });
export const monthShort = (date: string) => fmt(date, { month: "short" });
export const dayNum = (date: string) => String(Number(date.slice(8, 10)));
export const longDay = (date: string) => fmt(date, { weekday: "long", day: "numeric", month: "long" });

/** "today" | "tomorrow" | null for a game-local date. */
export function relDay(date: string, tz: string): "today" | "tomorrow" | null {
  const today = localDateOf(Date.now(), tz);
  if (date === today) return "today";
  const tmr = localDateOf(Date.now() + 86_400_000, tz);
  return date === tmr ? "tomorrow" : null;
}

export const costText = (c: GameSummary["cost"], free: string) => (c ? money(c.perPlayerMinor, c.currency) : free);

export const TYPE_TONE: Record<GameSummary["type"], Tone> = { internal: "brand", vs_group: "info", open: "action" };

/** Stagger for data lists: fade + 8 px rise, no overshoot, 320 ms, capped delay. */
export const listItem = (i: number) => ({
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] as const, delay: Math.min(i, 8) * 0.04 },
});

// ── ticket stub ─────────────────────────────────────────────────────────────
export function DateStub({ date, time, tz, size = "md", className }: { date: string; time: string; tz: string; size?: "md" | "lg"; className?: string }) {
  const { t } = useTranslation("play");
  const rel = relDay(date, tz);
  return (
    <div className={cx("flex shrink-0 flex-col items-center justify-center text-center", size === "lg" ? "w-28 gap-1 py-5" : "w-20 gap-0.5 py-3", className)}>
      <span className={cx("font-medium", size === "lg" ? "text-base" : "text-xs", rel ? "text-action-strong" : "text-ink-muted")}>{rel ? t(`v2.when.${rel}`) : weekdayShort(date)}</span>
      <span className={cx("font-score font-bold leading-none text-ink", size === "lg" ? "text-6xl" : "text-4xl")} dir="ltr">
        {dayNum(date)}
      </span>
      <span className={cx("text-ink-muted", size === "lg" ? "text-base" : "text-xs")}>{monthShort(date)}</span>
      <span className={cx("mt-1 rounded-sm bg-ink px-1.5 font-score font-semibold leading-tight text-bg tabular-nums", size === "lg" ? "text-xl" : "text-base")} dir="ltr">
        {time}
      </span>
    </div>
  );
}

/** Dashed tear line with two notches, between the stub and the body. */
export function Perforation({ vertical = true }: { vertical?: boolean }) {
  return vertical ? (
    <span aria-hidden className="relative w-0 self-stretch border-s-2 border-dashed border-line">
      <span className="absolute -top-2.5 -start-[11px] size-5 rounded-full border border-line bg-bg [clip-path:inset(50%_0_0_0)]" />
      <span className="absolute -bottom-2.5 -start-[11px] size-5 rounded-full border border-line bg-bg [clip-path:inset(0_0_50%_0)]" />
    </span>
  ) : (
    <span aria-hidden className="block h-0 w-full border-t-2 border-dashed border-line" />
  );
}

export function TypeBadge({ type }: { type: GameSummary["type"] }) {
  const { t } = useTranslation("play");
  return <Badge tone={TYPE_TONE[type]}>{t(`v2.type.${type}.short`)}</Badge>;
}

/** View-transition name for the card → page shared element (Chromium View Transitions; see DECISIONS). */
export const vtName = (id: string) => `game-${id.slice(0, 8)}`;

/** Game as a fixture ticket: stub (date, time) | title, place, meter, tags. The whole card is one link. */
export function GameCard({ g, highlight }: { g: GameSummary; highlight?: boolean }) {
  const { t } = useTranslation("play");
  const full = g.counts.freeSpots <= 0;
  const mine = g.myStatus === "in" || g.myStatus === "waitlist" || g.myStatus === "requested";
  return (
    <Link
      to="/play/games/$id"
      params={{ id: g.id }}
      viewTransition
      data-testid="game-card"
      data-game-id={g.id}
      className={cx(
        "group relative flex overflow-hidden rounded-lg border bg-surface outline-none transition-[box-shadow,border-color] duration-[var(--dur-base)]",
        "hover:border-line-strong/50 focus-visible:outline-2 focus-visible:outline-focus",
        highlight ? "border-action/60" : "border-line",
        g.status === "cancelled" && "opacity-60",
      )}
    >
      <DateStub date={g.localDate} time={g.localTime} tz={g.timezone} className="bg-surface-2" />
      <Perforation />
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-4" style={{ viewTransitionName: highlight ? undefined : vtName(g.id) }}>
        <div className="flex items-start justify-between gap-2">
          <h3 className="line-clamp-2 text-lg font-semibold leading-snug text-ink">{g.title || g.place.name}</h3>
          {g.group && <GeneratedCrest seed={g.group.crestSeed} code={g.group.shortCode} size={30} />}
        </div>
        <p className="flex min-w-0 items-center gap-1.5 text-sm text-ink-muted">
          <MapPinIcon aria-hidden size={16} weight="duotone" className="shrink-0 text-brand" />
          <span className="truncate">{g.place.name}</span>
          {g.distanceKm !== null && (
            <span className="shrink-0 tabular-nums">
              {t("v2.km", { n: g.distanceKm })}
            </span>
          )}
        </p>
        <ProgressMeter size="sm" value={g.counts.in} max={g.counts.max} unit={t("v2.meter.in")} label={t("v2.meter.label", { n: g.counts.in, max: g.counts.max })} />
        <div className="flex flex-wrap items-center gap-1.5">
          <TypeBadge type={g.type} />
          <Badge>{t(`v2.level.${g.level}`)}</Badge>
          {g.format !== "any" && <Badge>{t(`format.${g.format}`)}</Badge>}
          <Badge tone={g.cost ? "neutral" : "success"}>{costText(g.cost, t("v2.free"))}</Badge>
          {g.need && g.status !== "cancelled" && <Badge tone="action">{t("gd.need.badge")}</Badge>}
          {g.status === "cancelled" ? (
            <Badge tone="danger">{t("v2.status.cancelled")}</Badge>
          ) : mine ? (
            <Badge tone="brand">{t(`v2.myStatus.${g.myStatus}`)}</Badge>
          ) : full ? (
            <Badge tone="warning">{t("v2.status.full")}</Badge>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

export function GameCardSkeleton() {
  return (
    <div aria-hidden className="flex overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex w-20 flex-col items-center gap-2 bg-surface-2 py-4">
        <span className="h-3 w-8 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
        <span className="h-8 w-10 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
        <span className="h-4 w-12 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <span className="h-5 w-3/4 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
        <span className="h-3.5 w-1/2 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
        <span className="h-2.5 w-full animate-pulse rounded-full bg-surface-3 motion-reduce:animate-none" />
        <span className="flex gap-1.5">
          <span className="h-6 w-16 animate-pulse rounded-full bg-surface-3 motion-reduce:animate-none" />
          <span className="h-6 w-14 animate-pulse rounded-full bg-surface-3 motion-reduce:animate-none" />
        </span>
      </div>
    </div>
  );
}

export function GroupCard({ g }: { g: GroupSummary }) {
  const { t } = useTranslation("play");
  return (
    <Link
      to="/play/groups/$id"
      params={{ id: g.id }}
      data-testid="group-card"
      className="flex min-h-20 items-center gap-3 rounded-lg border border-line bg-surface p-3 outline-none transition-[box-shadow,border-color] duration-[var(--dur-base)] hover:border-line-strong/50 focus-visible:outline-2 focus-visible:outline-focus"
    >
      <GeneratedCrest seed={g.crestSeed} code={g.shortCode} size={48} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-ink">{g.name}</p>
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-ink-muted">
          <span>{g.homeLabel}</span>
          <span className="inline-flex items-center gap-1">
            <UsersThree aria-hidden size={15} />
            {t("v2.group.members", { count: g.memberCount })}
          </span>
          {g.distanceKm !== null && (
            <span className="tabular-nums">
              {t("v2.km", { n: g.distanceKm })}
            </span>
          )}
        </p>
      </div>
      {g.myRole ? <Badge tone="brand">{t(`v2.role.${g.myRole}`)}</Badge> : g.visibility === "invite_only" ? <Badge>{t("v2.visibility.invite_only")}</Badge> : null}
    </Link>
  );
}

export function GroupCardSkeleton() {
  return (
    <div aria-hidden className="flex min-h-20 items-center gap-3 rounded-lg border border-line bg-surface p-3">
      <span className="size-12 animate-pulse rounded-md bg-surface-3 motion-reduce:animate-none" />
      <span className="flex flex-1 flex-col gap-2">
        <span className="h-4 w-1/2 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
        <span className="h-3 w-1/3 animate-pulse rounded bg-surface-3 motion-reduce:animate-none" />
      </span>
    </div>
  );
}

// ── share: link + QR ────────────────────────────────────────────────────────
export function QrCode({ text, size = 176, label }: { text: string; size?: number; label: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import("qrcode").then((q) =>
      q.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#16181A", light: "#FFFFFF" } }).then((s) => live && setSvg(s)),
    );
    return () => {
      live = false;
    };
  }, [text]);
  return (
    <div
      role="img"
      aria-label={label}
      data-testid="qr-code"
      className="shrink-0 rounded-md border border-line bg-white p-2 [&>svg]:h-full [&>svg]:w-full"
      style={{ width: size, height: size }}
      // generated locally by the qrcode package from our own URL
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}

export function ShareBlock({ url, title, qrLabel, stacked }: { url: string; title: string; qrLabel: string; stacked?: boolean }) {
  const { t } = useTranslation("play");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("v2.share.copied"), { testId: "toast" });
    } catch {
      toast(url);
    }
  };
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <div className={cx("flex flex-col gap-4", !stacked && "sm:flex-row sm:items-center")}>
      <QrCode text={url} label={qrLabel} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <label className="text-sm font-medium text-ink" htmlFor="share-url">
          {t("v2.share.link")}
        </label>
        <input
          id="share-url"
          readOnly
          value={url}
          dir="ltr"
          onFocus={(e) => e.currentTarget.select()}
          data-testid="share-url"
          className="min-h-11 w-full rounded-md border border-line-strong/60 bg-surface-2 px-3 text-sm text-ink"
        />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" iconStart={<CopySimple size={18} />} onClick={copy} data-testid="copy-link">
            {t("v2.share.copy")}
          </Button>
          {canShare && (
            <Button variant="ghost" iconStart={<ShareNetwork size={18} />} onClick={() => void navigator.share({ title, url }).catch(() => undefined)}>
              {t("v2.share.share")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── small bits ──────────────────────────────────────────────────────────────
export function Section({ title, action, children, className, id, count }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string; count?: number }) {
  return (
    <section className={cx("flex flex-col gap-3", className)} aria-labelledby={id}>
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 id={id} className="flex items-baseline gap-2 text-xl font-semibold text-ink">
          {title}
          {count !== undefined && count > 0 && (
            <span className="font-score text-lg font-semibold text-ink-muted tabular-nums" dir="ltr">
              {count}
            </span>
          )}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const POSITIONS: PositionHint[] = ["GK", "DF", "MF", "FW"];

/** Position tag as a short pill; positions stay in the UI language. */
export function PositionTag({ p }: { p: PositionHint }) {
  const { t } = useTranslation("play");
  return <span className="inline-flex h-6 items-center rounded-full border border-line px-2 text-xs text-ink-muted">{t(`v2.pos.${p}`)}</span>;
}

export function Stagger({ children, i, as = "li", className }: { children: ReactNode; i: number; as?: "li" | "div"; className?: string }) {
  const C = as === "li" ? m.li : m.div;
  return (
    <C {...listItem(i)} className={className}>
      {children}
    </C>
  );
}
