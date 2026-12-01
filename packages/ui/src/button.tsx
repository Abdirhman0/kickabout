import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cx } from "./util.ts";

export type ButtonVariant = "primary" | "brand" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-action text-action-ink shadow-sm hover:bg-action-strong",
  brand: "bg-brand text-brand-ink shadow-sm hover:bg-brand-strong",
  secondary: "bg-surface text-ink border border-line-strong/60 hover:border-line-strong hover:bg-surface-2",
  ghost: "text-ink hover:bg-surface-2",
  danger: "bg-surface text-danger border border-danger/50 hover:bg-danger-soft hover:border-danger",
};
const sizes: Record<ButtonSize, string> = {
  // sm is visually 36 px; the ::after extends its hit area to 44 px
  sm: "h-9 px-3 text-sm gap-1.5 rounded-sm relative after:absolute after:-inset-y-1 after:inset-x-0 after:content-['']",
  md: "h-11 px-4 text-base gap-2 rounded-md",
  lg: "h-13 px-6 text-lg gap-2.5 rounded-lg",
};

/** Class string for anything that should look like a button (router links, <a download>). */
export function buttonClass({ variant = "secondary", size = "md", block = false }: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean } = {}): string {
  return cx(
    "inline-flex select-none items-center justify-center whitespace-nowrap font-medium leading-none",
    "transition-[background-color,border-color,color,transform,box-shadow] duration-[var(--dur-press)] ease-[var(--motion-out)]",
    "active:scale-[0.97] motion-reduce:active:scale-100",
    "disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45",
    sizes[size],
    variants[variant],
    block && "w-full",
  );
}

function Spinner({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cx("size-[1.1em] animate-spin motion-reduce:animate-none", className)} aria-hidden fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  /** Shows a spinner, keeps the label for width, sets aria-busy and blocks clicks. */
  loading?: boolean;
  iconStart?: ReactNode;
  iconEnd?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", block, loading = false, iconStart, iconEnd, className, type = "button", disabled, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(buttonClass({ variant, size, block }), loading && "!opacity-100 cursor-progress", className)}
      {...rest}
    >
      {loading ? <Spinner /> : iconStart && <span aria-hidden className="inline-flex shrink-0">{iconStart}</span>}
      {children}
      {!loading && iconEnd && <span aria-hidden className="inline-flex shrink-0 rtl:-scale-x-100">{iconEnd}</span>}
    </button>
  );
});

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & {
  /** Required accessible name (also shown as a tooltip). */
  label: string;
  icon: ReactNode;
  variant?: "ghost" | "secondary" | "primary" | "brand";
  size?: "sm" | "md";
  /** Mirror the icon in RTL (arrows, chevrons). */
  flip?: boolean;
};

/** Icon-only button: always 44 × 44 hit area, always named. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, variant = "ghost", size = "md", flip, className, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        // keep a caller's absolute/fixed position (e.g. an eye button inside a password field): "relative" would win otherwise
        !/\b(absolute|fixed|sticky)\b/.test(className ?? "") && "relative",
        "inline-flex shrink-0 items-center justify-center rounded-full transition-[background-color,color,transform] duration-[var(--dur-press)]",
        "active:scale-[0.94] motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "size-9 after:absolute after:-inset-1 after:content-['']" : "size-11",
        variant === "ghost" && "text-ink-muted hover:bg-surface-2 hover:text-ink",
        variant === "secondary" && "border border-line bg-surface text-ink hover:border-line-strong",
        variant === "primary" && "bg-action text-action-ink hover:bg-action-strong",
        variant === "brand" && "bg-brand text-brand-ink hover:bg-brand-strong",
        className,
      )}
      {...rest}
    >
      <span aria-hidden className={cx("inline-flex", flip && "rtl:-scale-x-100")}>
        {icon}
      </span>
    </button>
  );
});
