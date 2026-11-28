import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-turf text-bg-0 hover:bg-turf-deep hover:text-text-hi active:bg-turf-deep",
  secondary: "bg-bg-2 text-text-hi border border-line hover:border-text-lo",
  ghost: "text-text-md hover:text-text-hi hover:bg-bg-2",
  danger: "bg-bg-2 text-live border border-line hover:border-live",
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }
>(function Button({ variant = "secondary", size = "md", className, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-sm font-medium transition-colors duration-[120ms] ease-[var(--ease)]",
        "disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-turf",
        size === "sm" ? "h-7 px-2 text-[13px]" : "h-9 px-3 text-[14px]",
        variants[variant],
        className,
      )}
      {...rest}
    />
  );
});

export function Chip({ children, tone = "default", className }: { children: ReactNode; tone?: "default" | "turf" | "warn" | "info" | "live" | "goal"; className?: string }) {
  const tones = {
    default: "text-text-md border-line",
    turf: "text-turf border-turf/40",
    warn: "text-warn border-warn/40",
    info: "text-info border-info/40",
    live: "text-live border-live/40",
    goal: "text-goal border-goal/40",
  } as const;
  return <span className={cx("inline-flex items-center gap-1 rounded-sm border px-1.5 h-5 text-[12px]", tones[tone], className)}>{children}</span>;
}

export function Panel({ children, className, as: As = "section" }: { children: ReactNode; className?: string; as?: "section" | "div" | "article" | "aside" }) {
  return <As className={cx("bg-bg-1 border border-line rounded-md", className)}>{children}</As>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-line pb-2 mb-3">
      <h2 className="font-display uppercase tracking-[0.04em] text-[16px] text-text-hi">{children}</h2>
      {action}
    </div>
  );
}

/** Empty states: one line of text + one action. No illustrations. */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 py-8 text-text-md text-[14px]" role="status">
      <p>{text}</p>
      {action}
    </div>
  );
}

export function LoadingState({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-8 text-text-lo text-[13px]" role="status" aria-live="polite">
      <span className="inline-block size-2 rounded-full bg-text-lo animate-pulse motion-reduce:animate-none" />
      {label}
    </div>
  );
}

export function ErrorState({ text, retryLabel, onRetry }: { text: string; retryLabel: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 py-8 text-[14px]" role="alert">
      <p className="text-text-md">{text}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          {retryLabel}
        </Button>
      )}
    </div>
  );
}

/** Persistent REPLAY badge — cannot be disabled (§15 investor-demo honesty). */
export function ReplayBadge({ label = "REPLAY", className }: { label?: string; className?: string }) {
  return (
    <span
      data-testid="replay-badge"
      className={cx("inline-flex items-center h-5 px-1.5 rounded-sm border border-warn text-warn font-display tracking-[0.08em] text-[12px] uppercase", className)}
    >
      {label}
    </span>
  );
}

export function LiveDot({ className }: { className?: string }) {
  return <span aria-hidden className={cx("inline-block size-1.5 rounded-full bg-live", className)} />;
}
