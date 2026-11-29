import type { HTMLAttributes, ReactNode } from "react";
import { X } from "@phosphor-icons/react";
import { cx } from "./util.ts";
import { Button } from "./button.tsx";

export { cx } from "./util.ts";

// ── Surfaces ────────────────────────────────────────────────────────────────

type CardTag = "section" | "div" | "article" | "aside" | "li";

/**
 * Card: white sheet on paper, 14 px radius, one soft shadow. `interactive` adds hover lift + press
 * (use it on cards that are themselves a link/button target).
 */
export function Card({
  children,
  className,
  as: As = "div",
  interactive,
  tone = "default",
  ...rest
}: { children: ReactNode; className?: string; as?: CardTag; interactive?: boolean; tone?: "default" | "sunk" | "brand" } & HTMLAttributes<HTMLElement>) {
  return (
    <As
      className={cx(
        "rounded-lg border",
        tone === "default" && "bg-surface border-line shadow-sm",
        tone === "sunk" && "bg-surface-2 border-transparent",
        tone === "brand" && "bg-brand text-brand-ink border-transparent",
        interactive &&
          "transition-[box-shadow,transform,border-color] duration-[var(--dur-base)] ease-[var(--motion-out)] hover:shadow-md hover:border-line-strong/50 active:scale-[0.99] motion-reduce:active:scale-100",
        className,
      )}
      {...rest}
    >
      {children}
    </As>
  );
}

/** v1 name — a Card rendered as <section> by default. */
export function Panel({ children, className, as = "section" }: { children: ReactNode; className?: string; as?: "section" | "div" | "article" | "aside" }) {
  return (
    <Card as={as} className={className}>
      {children}
    </Card>
  );
}

/** Section heading with an optional trailing action (sentence case, no caps eyebrow). */
export function SectionTitle({ children, action, as: As = "h2" }: { children: ReactNode; action?: ReactNode; as?: "h2" | "h3" }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <As className="text-lg font-semibold text-ink">{children}</As>
      {action}
    </div>
  );
}

// ── Badges & chips ──────────────────────────────────────────────────────────

export type Tone = "neutral" | "brand" | "action" | "live" | "info" | "success" | "warning" | "danger";
const toneCls: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink-muted",
  brand: "bg-brand-soft text-brand",
  action: "bg-action-soft text-action-strong",
  live: "bg-live-soft text-live",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
};

/** Small status label (never interactive). */
export function Badge({ children, tone = "neutral", icon, className }: { children: ReactNode; tone?: Tone; icon?: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap", toneCls[tone], className)}>
      {icon && <span aria-hidden className="inline-flex">{icon}</span>}
      {children}
    </span>
  );
}

type LegacyTone = "default" | "turf" | "warn" | "info" | "live" | "goal";
const legacyTone: Record<LegacyTone, Tone> = { default: "neutral", turf: "brand", warn: "warning", info: "info", live: "live", goal: "warning" };

/**
 * Chip. Static (v1 API: `tone`) or a filter toggle when `onClick` is given (`selected` → aria-pressed),
 * or removable when `onRemove` is given.
 */
export function Chip({
  children,
  tone = "default",
  className,
  selected,
  onClick,
  onRemove,
  removeLabel,
  icon,
}: {
  children: ReactNode;
  tone?: LegacyTone | Tone;
  className?: string;
  selected?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  icon?: ReactNode;
}) {
  const t: Tone = tone in legacyTone ? legacyTone[tone as LegacyTone] : (tone as Tone);
  if (onClick) {
    return (
      <button
        type="button"
        aria-pressed={!!selected}
        onClick={onClick}
        className={cx(
          "relative inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors duration-[var(--dur-quick)]",
          "after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']",
          selected ? "border-ink bg-ink text-bg" : "border-line-strong/60 bg-surface text-ink hover:border-line-strong",
          className,
        )}
      >
        {icon && <span aria-hidden className="inline-flex">{icon}</span>}
        {children}
      </button>
    );
  }
  return (
    <span className={cx("inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap", toneCls[t], className)}>
      {icon && <span aria-hidden className="inline-flex">{icon}</span>}
      {children}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={removeLabel} className="-me-1 inline-flex size-5 items-center justify-center rounded-full hover:bg-ink/10">
          <X aria-hidden size={12} weight="bold" />
        </button>
      )}
    </span>
  );
}

/** Persistent REPLAY badge — cannot be disabled (investor-demo honesty). */
export function ReplayBadge({ label = "REPLAY", className }: { label?: string; className?: string }) {
  return (
    <span
      data-testid="replay-badge"
      className={cx("inline-flex h-6 items-center rounded-full bg-warning-soft px-2.5 text-xs font-semibold text-warning whitespace-nowrap", className)}
    >
      {label}
    </span>
  );
}

/** Live dot: pulses (only when truly live — callers render it only then); static under reduced motion. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cx("relative inline-flex size-2 shrink-0", className)}>
      <span className="absolute inset-0 rounded-full bg-live opacity-60 animate-ping motion-reduce:hidden [animation-duration:1.6s]" />
      <span className="relative inline-block size-2 rounded-full bg-live" />
    </span>
  );
}

// ── Loading / empty / error ─────────────────────────────────────────────────

export function Skeleton({ className, rounded = "md" }: { className?: string; rounded?: "md" | "full" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cx(
        "block bg-surface-3/70 animate-pulse motion-reduce:animate-none",
        rounded === "full" ? "rounded-full" : rounded === "lg" ? "rounded-lg" : "rounded-md",
        className,
      )}
    />
  );
}

/** N lines of text placeholder; the last line is shorter, like real copy. */
export function SkeletonText({ lines = 2, className }: { lines?: number; className?: string }) {
  return (
    <span aria-hidden className={cx("flex flex-col gap-2", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cx("h-3.5", i === lines - 1 && lines > 1 ? "w-3/5" : "w-full")} />
      ))}
    </span>
  );
}

/**
 * Empty state: what is going on (title, optional), what to do next (text) and ONE action.
 * Optional small icon; never an illustration.
 */
export function EmptyState({
  title,
  text,
  action,
  icon,
  className,
  align = "start",
}: {
  title?: ReactNode;
  text: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
  align?: "start" | "center";
}) {
  return (
    <div
      role="status"
      className={cx("flex flex-col gap-3 py-8", align === "center" ? "items-center text-center" : "items-start", className)}
    >
      {icon && (
        <span aria-hidden className="inline-flex size-11 items-center justify-center rounded-full bg-brand-soft text-brand">
          {icon}
        </span>
      )}
      <div className="flex max-w-[52ch] flex-col gap-1">
        {title && <p className="text-lg font-semibold text-ink">{title}</p>}
        <p className="text-base text-ink-muted">{text}</p>
      </div>
      {action}
    </div>
  );
}

export function LoadingState({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-3 py-6" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-5 w-48" />
      <SkeletonText lines={3} className="max-w-md" />
    </div>
  );
}

export function ErrorState({ text, retryLabel, onRetry }: { text: string; retryLabel: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 py-8" role="alert">
      <p className="text-base text-ink">{text}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
