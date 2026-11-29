import { Check, Desktop, Moon, Sun, Translate } from "@phosphor-icons/react";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "./overlay.tsx";
import { SegmentedControl } from "./segmented.tsx";
import { cx } from "./util.ts";

export type ThemePref = "system" | "light" | "dark";

/** Theme preference as a 3-way segmented control (System / Light / Dark). */
export function ThemeToggle({ value, onChange, labels, size = "md", block }: {
  value: ThemePref;
  onChange: (v: ThemePref) => void;
  labels: { group: string; system: string; light: string; dark: string };
  size?: "sm" | "md";
  block?: boolean;
}) {
  return (
    <SegmentedControl<ThemePref>
      label={labels.group}
      value={value}
      onChange={onChange}
      size={size}
      block={block}
      options={[
        { value: "system", label: labels.system, icon: <Desktop size={18} />, "data-testid": "theme-system" },
        { value: "light", label: labels.light, icon: <Sun size={18} />, "data-testid": "theme-light" },
        { value: "dark", label: labels.dark, icon: <Moon size={18} />, "data-testid": "theme-dark" },
      ]}
    />
  );
}

export type LanguageOption = { code: string; label: string };

/** Language menu. `variant="list"` renders a radio list (settings/onboarding) instead of a dropdown. */
export function LanguageSwitcher({ value, options, onChange, label, variant = "menu", compact }: {
  value: string;
  options: LanguageOption[];
  onChange: (code: string) => void;
  label: string;
  variant?: "menu" | "list";
  /** Menu trigger shows only the icon + code. */
  compact?: boolean;
}) {
  if (variant === "list") {
    return (
      <div role="radiogroup" aria-label={label} className="flex flex-col gap-2">
        {options.map((o) => {
          const on = o.code === value;
          return (
            <button
              key={o.code}
              type="button"
              role="radio"
              aria-checked={on}
              lang={o.code}
              data-testid={`language-${o.code}`}
              onClick={() => onChange(o.code)}
              className={cx(
                "flex min-h-14 items-center gap-3 rounded-lg border px-4 text-start text-lg transition-colors duration-[var(--dur-quick)]",
                on ? "border-brand bg-brand-soft text-ink font-semibold" : "border-line bg-surface text-ink hover:border-line-strong",
              )}
            >
              <span className="flex-1">{o.label}</span>
              <span
                aria-hidden
                className={cx("inline-flex size-6 items-center justify-center rounded-full border", on ? "border-brand bg-brand text-brand-ink" : "border-line-strong")}
              >
                {on && <Check size={14} weight="bold" />}
              </span>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        data-testid="locale-switcher"
        aria-label={label}
        className="inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-ink-muted hover:bg-surface-2 hover:text-ink data-[state=open]:bg-surface-2"
      >
        <Translate aria-hidden size={20} />
        <span className={cx("text-sm font-medium uppercase", compact && "max-sm:sr-only")}>{value}</span>
      </MenuTrigger>
      <MenuContent>
        {options.map((o) => (
          <MenuItem key={o.code} selected={o.code === value} onSelect={() => onChange(o.code)} data-testid={`locale-${o.code}`}>
            <span lang={o.code}>{o.label}</span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
