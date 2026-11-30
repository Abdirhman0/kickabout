import { useMemo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { DayPicker } from "react-day-picker";
import { ar, enGB, tr } from "react-day-picker/locale";
import { CalendarBlank, CaretLeft, CaretRight } from "@phosphor-icons/react";
import { controlClass, Select } from "./field.tsx";
import { cx, weekStartFor } from "./util.ts";

const dpLocale = (l: string) => (l.startsWith("ar") ? ar : l.startsWith("tr") ? tr : enGB);
const intlTag = (l: string) => (l.startsWith("ar") ? "ar-KW" : l.startsWith("tr") ? "tr-TR" : "en-GB");

/** "Sat 6 Dec" style label in the UI locale, Latin digits everywhere (sports/booking convention). */
export function formatDay(d: Date, locale: string): string {
  return new Intl.DateTimeFormat(intlTag(locale), { weekday: "short", day: "numeric", month: "short", numberingSystem: "latn" }).format(d);
}

export function Calendar({
  value,
  onChange,
  locale,
  disabledBefore,
}: {
  value: Date | null;
  onChange: (d: Date) => void;
  locale: string;
  /** Days before this date cannot be picked (e.g. today for new games). */
  disabledBefore?: Date;
}) {
  const rtl = locale.startsWith("ar");
  return (
    <DayPicker
      mode="single"
      required
      selected={value ?? undefined}
      onSelect={(d) => d && onChange(d)}
      locale={dpLocale(locale)}
      weekStartsOn={weekStartFor(locale)}
      dir={rtl ? "rtl" : "ltr"}
      numerals="latn"
      disabled={disabledBefore ? { before: disabledBefore } : undefined}
      defaultMonth={value ?? undefined}
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? <CaretLeft size={18} aria-hidden className="rtl:-scale-x-100" /> : <CaretRight size={18} aria-hidden className="rtl:-scale-x-100" />,
      }}
      classNames={{
        root: "relative p-1 text-ink",
        months: "flex flex-col",
        month: "flex flex-col gap-2",
        month_caption: "flex h-11 items-center px-2 text-base font-semibold",
        nav: "absolute end-1 top-1 flex gap-1",
        button_previous: "inline-flex size-11 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30",
        button_next: "inline-flex size-11 items-center justify-center rounded-full text-ink-muted hover:bg-surface-2 hover:text-ink disabled:opacity-30",
        month_grid: "border-collapse",
        weekdays: "flex",
        weekday: "w-11 text-center text-xs font-medium text-ink-muted",
        week: "flex",
        day: "size-11 p-0 text-center",
        day_button:
          "inline-flex size-11 items-center justify-center rounded-full text-base tabular-nums hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus",
        selected: "[&>button]:bg-brand [&>button]:text-brand-ink [&>button]:font-semibold [&>button:hover]:bg-brand-strong",
        today: "[&>button]:font-semibold [&>button]:text-action",
        outside: "[&>button]:text-ink-muted/50",
        disabled: "[&>button]:opacity-30 [&>button]:pointer-events-none",
      }}
    />
  );
}

/** Date field: shows the picked day, opens a calendar popover (week starts Saturday in Arabic). */
export function DatePicker({
  value,
  onChange,
  locale,
  placeholder,
  label,
  disabledBefore,
  id,
}: {
  value: Date | null;
  onChange: (d: Date) => void;
  locale: string;
  placeholder: string;
  /** Accessible name of the trigger when not inside a <Field>. */
  label?: string;
  disabledBefore?: Date;
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        id={id}
        aria-label={label}
        className={cx(controlClass, "inline-flex items-center gap-2.5 text-start", !value && "text-ink-muted")}
        data-testid="date-picker"
      >
        <CalendarBlank aria-hidden size={20} className="text-ink-muted" />
        <span className="flex-1">{value ? formatDay(value, locale) : placeholder}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 rounded-lg border border-line bg-surface p-2 shadow-lg data-[state=open]:animate-[ka-pop_160ms_var(--motion-out)]"
        >
          <Calendar
            value={value}
            locale={locale}
            disabledBefore={disabledBefore}
            onChange={(d) => {
              onChange(d);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** "HH:MM" slots between `from` and `to` (24 h, Latin digits). */
export function timeSlots(stepMin = 15, from = "06:00", to = "23:45"): string[] {
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const out: string[] = [];
  for (let t = toMin(from); t <= toMin(to); t += stepMin) out.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
  return out;
}

/** Time field: native select of slots (great on phones, keyboard-friendly), 24 h Latin digits. */
export function TimePicker({
  value,
  onChange,
  step = 15,
  from,
  to,
  placeholder,
  label,
  id,
}: {
  value: string | null;
  onChange: (hhmm: string) => void;
  step?: number;
  from?: string;
  to?: string;
  placeholder: string;
  label?: string;
  id?: string;
}) {
  const slots = useMemo(() => timeSlots(step, from, to), [step, from, to]);
  return (
    <Select id={id} aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value)} data-testid="time-picker">
      <option value="" disabled>
        {placeholder}
      </option>
      {slots.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </Select>
  );
}
