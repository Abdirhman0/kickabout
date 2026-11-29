import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { CaretDown, Check, MagnifyingGlass } from "@phosphor-icons/react";
import { cx } from "./util.ts";

type FieldCtx = { id: string; describedBy?: string; invalid: boolean };
const Ctx = createContext<FieldCtx | null>(null);

/** Label + control + hint/error, wired with ids (aria-describedby, aria-invalid). */
export function Field({
  label,
  hint,
  error,
  children,
  className,
  optional,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Text such as "optional" shown after the label. */
  optional?: string;
}) {
  const id = useId();
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const value = useMemo(() => ({ id, describedBy: [errId, hintId].filter(Boolean).join(" ") || undefined, invalid: !!error }), [id, errId, hintId, error]);
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
        {optional && <span className="ms-1.5 font-normal text-ink-muted">{optional}</span>}
      </label>
      <Ctx.Provider value={value}>{children}</Ctx.Provider>
      {error ? (
        <p id={errId} className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="text-sm text-ink-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

const useField = () => useContext(Ctx);

export const controlClass = cx(
  "w-full min-h-11 rounded-md border bg-surface px-3.5 text-base text-ink placeholder:text-ink-muted/80",
  "border-line-strong/70 hover:border-line-strong transition-[border-color,box-shadow] duration-[var(--dur-quick)]",
  "focus:outline-none focus-visible:outline-none focus:border-focus focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--focus)_25%,transparent)]",
  "aria-[invalid=true]:border-danger disabled:opacity-50",
);

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, id, ...rest }, ref) {
  const f = useField();
  return (
    <input
      ref={ref}
      id={id ?? f?.id}
      aria-describedby={f?.describedBy}
      aria-invalid={f?.invalid || undefined}
      className={cx(controlClass, className)}
      {...rest}
    />
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, id, rows = 3, ...rest }, ref) {
  const f = useField();
  return (
    <textarea
      ref={ref}
      id={id ?? f?.id}
      rows={rows}
      aria-describedby={f?.describedBy}
      aria-invalid={f?.invalid || undefined}
      className={cx(controlClass, "py-2.5 leading-[var(--lh-body)] resize-y", className)}
      {...rest}
    />
  );
});

/** Native select (best on phones, fully accessible) with the kit's look. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, id, children, ...rest }, ref) {
  const f = useField();
  return (
    <div className="relative">
      <select
        ref={ref}
        id={id ?? f?.id}
        aria-describedby={f?.describedBy}
        aria-invalid={f?.invalid || undefined}
        className={cx(controlClass, "appearance-none pe-10 cursor-pointer", className)}
        {...rest}
      >
        {children}
      </select>
      <CaretDown aria-hidden size={18} className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-ink-muted" />
    </div>
  );
});

export type ComboOption = { value: string; label: string; hint?: string };

/**
 * Combobox (WAI-ARIA 1.2 "list autocomplete"): type to filter, ↑/↓ to move, Enter to pick, Esc to close.
 * Options are passed in (filter locally or pass server results + `onQueryChange`).
 */
export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  emptyText,
  onQueryChange,
  filter = true,
  className,
}: {
  options: ComboOption[];
  value: string | null;
  onChange: (value: string, option: ComboOption) => void;
  placeholder?: string;
  emptyText: string;
  onQueryChange?: (q: string) => void;
  /** false when `options` are already server-filtered. */
  filter?: boolean;
  className?: string;
}) {
  const f = useField();
  const autoId = useId();
  const id = f?.id ?? autoId;
  const listId = `${id}-list`;
  const selected = options.find((o) => o.value === value) ?? null;
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = query === null ? selected?.label ?? "" : query;
  const list = useMemo(() => {
    if (!filter || !query) return options;
    const q = query.toLocaleLowerCase();
    return options.filter((o) => o.label.toLocaleLowerCase().includes(q));
  }, [options, query, filter]);

  const pick = (o: ComboOption) => {
    onChange(o.value, o);
    setQuery(null);
    setOpen(false);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((a) => Math.min(list.length - 1, open ? a + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      const o = list[active];
      if (open && o) {
        e.preventDefault();
        pick(o);
      }
    } else if (e.key === "Escape") {
      if (open) e.preventDefault();
      setOpen(false);
      setQuery(null);
    }
  };
  const activeId = open && list[active] ? `${listId}-${active}` : undefined;
  return (
    <div className={cx("relative", className)}>
      <MagnifyingGlass aria-hidden size={18} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        aria-describedby={f?.describedBy}
        aria-invalid={f?.invalid || undefined}
        autoComplete="off"
        placeholder={placeholder}
        value={shown}
        className={cx(controlClass, "ps-10")}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
          onQueryChange?.(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKey}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-50 mt-1.5 max-h-72 overflow-auto rounded-lg border border-line bg-surface p-1 shadow-lg"
        >
          {list.length === 0 && <li className="px-3 py-2.5 text-sm text-ink-muted">{emptyText}</li>}
          {list.map((o, i) => (
            <li
              key={o.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.value === value}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
              onMouseEnter={() => setActive(i)}
              className={cx(
                "flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-base",
                i === active ? "bg-surface-2 text-ink" : "text-ink",
              )}
            >
              <span className="flex-1 truncate">{o.label}</span>
              {o.hint && <span className="text-sm text-ink-muted">{o.hint}</span>}
              {o.value === value && <Check aria-hidden size={18} className="text-brand" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Checkbox / switch row with a 44 px target. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-center gap-3">
      <div className="flex-1">
        <label htmlFor={id} className="text-base text-ink cursor-pointer">
          {label}
        </label>
        {description && <p className="text-sm text-ink-muted">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-[var(--dur-quick)]",
          "after:absolute after:-inset-2 after:content-[''] disabled:opacity-45",
          checked ? "border-brand bg-brand" : "border-line-strong bg-surface-2",
        )}
      >
        <span
          aria-hidden
          className={cx(
            "inline-block size-5 rounded-full shadow-sm transition-transform duration-[var(--dur-base)] ease-[var(--motion-out)]",
            checked ? "bg-brand-ink translate-x-6 rtl:-translate-x-6" : "bg-surface translate-x-1 rtl:-translate-x-1 border border-line-strong/60",
          )}
        />
      </button>
    </div>
  );
}
