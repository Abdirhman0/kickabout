import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import * as RTabs from "@radix-ui/react-tabs";
import { m } from "motion/react";
import { cx, useDocumentDir } from "./util.ts";

export type SegmentOption<T extends string> = { value: T; label: ReactNode; icon?: ReactNode; "data-testid"?: string };

/**
 * Segmented control = a radiogroup: one tab stop, ←/→ (mirrored in RTL) and Home/End move + select.
 * The selected "thumb" slides with a shared-layout spring (instant under reduced motion via MotionConfig).
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
  block,
  className,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
  /** Accessible name of the group. */
  label: string;
  size?: "sm" | "md";
  block?: boolean;
  className?: string;
}) {
  const layoutId = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const move = (to: number) => {
    const n = (to + options.length) % options.length;
    onChange(options[n]!.value);
    refs.current[n]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const rtl = (e.currentTarget as HTMLElement).closest("[dir]")?.getAttribute("dir") === "rtl";
    const fwd = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    if (e.key === fwd || e.key === "ArrowDown") move(idx + 1);
    else if (e.key === back || e.key === "ArrowUp") move(idx - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(options.length - 1);
    else return;
    e.preventDefault();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKey}
      className={cx("inline-flex rounded-full bg-surface-2 p-1 gap-1 border border-line", block && "flex w-full", className)}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            data-testid={o["data-testid"]}
            onClick={() => onChange(o.value)}
            className={cx(
              "relative inline-flex flex-1 items-center justify-center gap-1.5 rounded-full font-medium transition-colors duration-[var(--dur-quick)]",
              size === "sm" ? "h-9 px-3 text-sm" : "h-10 px-4 text-base",
              on ? "text-ink" : "text-ink-muted hover:text-ink",
            )}
          >
            {on && (
              <m.span
                layoutId={layoutId}
                aria-hidden
                className="absolute inset-0 rounded-full bg-surface shadow-sm border border-line"
                transition={{ type: "spring", stiffness: 520, damping: 40 }}
              />
            )}
            <span className="relative inline-flex items-center gap-1.5">
              {o.icon && <span aria-hidden className="inline-flex">{o.icon}</span>}
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export type TabItem = { value: string; label: ReactNode; content: ReactNode; "data-testid"?: string };

/** Tabs (Radix): underline indicator slides between triggers; keyboard per WAI-ARIA tabs. */
export function Tabs({ items, value, onValueChange, defaultValue, label, className, dir }: {
  /** Reading direction; defaults to the document's (<html dir>). */
  dir?: "ltr" | "rtl";
  items: TabItem[];
  value?: string;
  onValueChange?: (v: string) => void;
  defaultValue?: string;
  label: string;
  className?: string;
}) {
  const layoutId = useId();
  const docDir = useDocumentDir();
  const [inner, setInner] = useState(defaultValue ?? items[0]?.value ?? "");
  const cur = value ?? inner;
  const change = (v: string) => {
    setInner(v);
    onValueChange?.(v);
  };
  return (
    <RTabs.Root value={cur} onValueChange={change} className={className} dir={dir ?? docDir}>
      <RTabs.List aria-label={label} className="flex gap-1 border-b border-line overflow-x-auto [scrollbar-width:none]">
        {items.map((it) => (
          <RTabs.Trigger
            key={it.value}
            value={it.value}
            data-testid={it["data-testid"]}
            className="relative inline-flex h-11 shrink-0 items-center px-3 text-base font-medium text-ink-muted hover:text-ink data-[state=active]:text-ink"
          >
            {it.label}
            {it.value === cur && (
              <m.span
                layoutId={layoutId}
                aria-hidden
                className="absolute inset-x-2 -bottom-px h-[3px] rounded-full bg-brand"
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              />
            )}
          </RTabs.Trigger>
        ))}
      </RTabs.List>
      {items.map((it) => (
        <RTabs.Content key={it.value} value={it.value} className="pt-4 focus-visible:outline-none">
          {it.content}
        </RTabs.Content>
      ))}
    </RTabs.Root>
  );
}
