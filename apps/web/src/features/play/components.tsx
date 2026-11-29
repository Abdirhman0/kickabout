import { useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Banknote, Car, Coffee, CreditCard, Lightbulb, Landmark, Shirt, ShowerHead, Smartphone, Volleyball, Warehouse, X, DoorOpen,
} from "lucide-react";
import { exponentFor, type PitchAvailabilityDTO, type PublicSlot, type SideAvailability } from "@pw/contracts";
import { Chip, GeneratedCrest, cx } from "@pw/ui";
import { intlLocale, weekInfo } from "../../lib/i18n.ts";
import { dayLabel } from "./api.ts";

export function TeamCrest({ team, size = 32 }: { team: { crestSeed: number; shortCode: string }; size?: number }) {
  return <GeneratedCrest seed={team.crestSeed} code={team.shortCode} size={size} />;
}

const tabs = [
  { to: "/play", key: "nav.myTeam" },
  { to: "/play/teams/nearby", key: "nav.nearby" },
  { to: "/play/open-slots", key: "nav.openSlots" },
  { to: "/play/pitches", key: "nav.pitches" },
] as const;

/** Play header: title, sub-navigation and the chalk-line divider (§12.4 pitch-markings motif). */
export function PlayHeader({ title, action, sub }: { title: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  const { t } = useTranslation("play");
  return (
    <header className="px-6 pt-4">
      <nav aria-label={t("nav.label")} className="flex gap-4 text-[13px] mb-3">
        {tabs.map((x) => (
          <Link key={x.to} to={x.to} activeOptions={{ exact: true }} className="text-text-md hover:text-text-hi pb-1" activeProps={{ className: "!text-text-hi border-b-2 border-turf" }}>
            {t(x.key)}
          </Link>
        ))}
      </nav>
      <div className="flex items-end justify-between gap-4 pb-3">
        <div className="min-w-0">
          <h1 className="font-display uppercase tracking-[0.04em] text-[24px] leading-[1.1] text-text-hi truncate">{title}</h1>
          {sub && <div className="text-[13px] text-text-md mt-1">{sub}</div>}
        </div>
        {action}
      </div>
      <div className="chalk-divider" aria-hidden />
    </header>
  );
}

const STATUS_TONE: Record<string, "turf" | "warn" | "info" | "default" | "live"> = {
  confirmed: "turf", accepted: "turf", free: "turf", filled: "turf",
  awaiting_pitch: "warn", requested: "warn", pending: "warn", open: "warn",
  completed: "info",
  cancelled: "default", declined: "default", expired: "default", withdrawn: "default", closed: "default", no_show: "live",
};
export function StatusChip({ status }: { status: string }) {
  const { t } = useTranslation("play");
  return <Chip tone={STATUS_TONE[status] ?? "default"}>{t(`status.${status}`)}</Chip>;
}

/** going / needed meter; "Need N" when short (§8.5). */
export function AvailabilityMeter({ side, label }: { side: SideAvailability; label?: string }) {
  const { t } = useTranslation("play");
  const pct = Math.min(100, (side.going / side.needed) * 100);
  const short = side.needed - side.going;
  return (
    <div className="min-w-[140px]" data-testid="availability-meter">
      <div className="flex items-baseline justify-between gap-2 text-[12px] text-text-md">
        <span className="truncate">{label}</span>
        <span className="font-mono text-text-hi" dir="ltr">
          {side.going}/{side.needed}
        </span>
      </div>
      <div className="h-1.5 mt-1 bg-bg-2 rounded-sm overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={side.needed} aria-valuenow={side.going} aria-label={t("availability.meter")}>
        <div className={cx("h-full", short > 0 ? "bg-warn" : "bg-turf")} style={{ width: `${pct}%` }} />
      </div>
      <div className={cx("text-[12px] mt-1", short > 0 ? "text-warn" : "text-turf")}>
        {short > 0 ? t("availability.need", { count: short }) : t("availability.full")}
        {side.guests > 0 && <span className="text-text-lo"> · {t("availability.guests", { count: side.guests })}</span>}
      </div>
    </div>
  );
}

const AMENITY_ICON: Record<string, typeof Car> = {
  parking: Car, showers: ShowerHead, changing_rooms: DoorOpen, cafe: Coffee, lighting: Lightbulb, indoor: Warehouse, bibs: Shirt, ball_rental: Volleyball,
};
export function Amenities({ items }: { items: string[] }) {
  const { t } = useTranslation("play");
  return (
    <ul className="flex flex-wrap gap-3">
      {items.map((a) => {
        const I = AMENITY_ICON[a] ?? Lightbulb;
        return (
          <li key={a} className="flex items-center gap-1.5 text-[13px] text-text-md">
            <I size={16} strokeWidth={1.5} aria-hidden />
            {t(`amenity.${a}`)}
          </li>
        );
      })}
    </ul>
  );
}

const PAY_ICON: Record<string, typeof Car> = { cash: Banknote, card_on_site: CreditCard, bank_transfer: Landmark, mobile_wallet: Smartphone };
export function PaymentChips({ items }: { items: string[] }) {
  const { t } = useTranslation("play");
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((p) => {
        const I = PAY_ICON[p] ?? Banknote;
        return (
          <Chip key={p}>
            <I size={12} strokeWidth={1.5} aria-hidden />
            {t(`payment.${p}`)}
          </Chip>
        );
      })}
    </div>
  );
}

/** Amount without currency symbol, with the ISO exponent (KWD → 3 decimals). */
export function amount(minor: number, currency: string): string {
  const e = exponentFor(currency);
  return new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: e, maximumFractionDigits: e }).format(minor / 10 ** e);
}

/**
 * 7-day × slot grid (§11.7): free | pending | booked, peak marker, deal tag, prices with currency exponent.
 * Weekend columns follow the locale (ar-KW → Fri–Sat).
 */
export function SlotGrid({
  data, fieldId, selected, onSelect, compact,
}: { data: PitchAvailabilityDTO; fieldId: string; selected?: string | null; onSelect?: (s: PublicSlot) => void; compact?: boolean }) {
  const { t } = useTranslation("play");
  const f = data.fields.find((x) => x.field.id === fieldId) ?? data.fields[0];
  const { weekend } = weekInfo();
  const times = useMemo(() => {
    if (!f) return [];
    const set = new Map<string, number>();
    for (const d of f.days) for (const s of d.slots) {
      // order by minutes since business-day start (after-midnight slots last)
      const [h, m] = s.localTime.split(":").map(Number) as [number, number];
      const mins = h * 60 + m + (h < 6 ? 1440 : 0);
      set.set(s.localTime, mins);
    }
    return [...set.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  }, [f]);
  if (!f) return null;
  const empty = f.days.every((d) => d.slots.length === 0);
  if (empty) return <p className="text-[13px] text-text-md py-4">{t("slots.none")}</p>;
  return (
    <div className="overflow-x-auto" data-testid="slot-grid">
      <table className="border-separate border-spacing-1 text-[12px]">
        <caption className="sr-only">{t("slots.caption")}</caption>
        <thead>
          <tr>
            <th className="w-12" />
            {f.days.map((d) => (
              <th key={d.date} scope="col" className={cx("font-medium text-text-md px-1 pb-1 text-center whitespace-nowrap", weekend.includes(d.weekday) && "text-text-hi")}>
                {dayLabel(d.date)}
                {weekend.includes(d.weekday) && <div className="h-[2px] mt-1 bg-line" aria-hidden />}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {times.map((time) => (
            <tr key={time}>
              <th scope="row" className="font-mono text-text-lo pe-1 text-end" dir="ltr">
                {time}
              </th>
              {f.days.map((d) => {
                const s = d.slots.find((x) => x.localTime === time);
                if (!s) return <td key={d.date} className={cx(weekend.includes(d.weekday) && "bg-bg-1")} />;
                const isSel = selected === s.startAt;
                const free = s.status === "free";
                return (
                  <td key={d.date} className={cx(weekend.includes(d.weekday) && "bg-bg-1", "rounded-sm")}>
                    <button
                      type="button"
                      disabled={!free || !onSelect}
                      onClick={() => onSelect?.(s)}
                      aria-pressed={isSel}
                      aria-label={`${dayLabel(d.date)} ${time} ${t(`slots.${s.status}`)}${free ? ` ${amount(s.priceMinor, s.currency)} ${s.currency}` : ""}`}
                      data-status={s.status}
                      data-start={s.startAt}
                      className={cx(
                        "w-full rounded-sm border px-1.5 text-start transition-colors duration-[120ms]",
                        compact ? "h-8 min-w-[64px]" : "h-10 min-w-[76px]",
                        isSel && "bg-turf border-turf text-bg-0",
                        !isSel && free && "border-line text-text-hi hover:border-turf",
                        s.status === "pending" && "border-warn/40 text-warn slot-striped cursor-not-allowed",
                        s.status === "booked" && "border-transparent bg-bg-2 text-text-lo cursor-not-allowed",
                      )}
                    >
                      {free ? (
                        <span className="flex flex-col leading-tight">
                          <span className="font-mono" dir="ltr">{amount(s.priceMinor, s.currency)}</span>
                          <span className={cx("text-[11px]", isSel ? "text-bg-0" : s.dealPct ? "text-goal" : "text-text-lo")}>
                            {s.dealPct ? t("slots.deal", { pct: s.dealPct }) : s.peak ? t("slots.peak") : t("slots.offPeak")}
                          </span>
                        </span>
                      ) : (
                        <span className="text-[11px]">{t(`slots.${s.status}`)}</span>
                      )}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[12px] text-text-lo mt-2">{t("slots.priceNote", { currency: data.currency, tz: data.timezone })}</p>
    </div>
  );
}

export function FieldTabs({ fields, value, onChange }: { fields: { id: string; name: string; format: string }[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="tablist" className="flex gap-1 mb-3">
      {fields.map((f) => (
        <button
          key={f.id}
          type="button"
          role="tab"
          aria-selected={value === f.id}
          onClick={() => onChange(f.id)}
          className={cx("h-8 px-3 rounded-sm border text-[13px]", value === f.id ? "border-turf text-text-hi" : "border-line text-text-md hover:text-text-hi")}
        >
          {f.name} <span className="font-mono text-text-lo">{f.format}</span>
        </button>
      ))}
    </div>
  );
}

/** Radix dialog with Floodlight chrome (8 px radius, hairline, no shadow). */
export function Modal({ open, onOpenChange, title, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: ReactNode; wide?: boolean }) {
  const { t } = useTranslation("common");
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-bg-0/80" />
        <Dialog.Content
          className={cx("fixed z-50 top-[8vh] start-1/2 -translate-x-1/2 rtl:translate-x-1/2 max-h-[84vh] overflow-auto bg-bg-1 border border-line rounded-lg p-5", wide ? "w-[min(960px,94vw)]" : "w-[min(520px,94vw)]")}
          aria-describedby={undefined}
        >
          <div className="flex items-center justify-between mb-4">
            <Dialog.Title className="font-display uppercase tracking-[0.04em] text-[20px]">{title}</Dialog.Title>
            <Dialog.Close className="text-text-lo hover:text-text-hi" aria-label={t("actions.close")}>
              <X size={16} strokeWidth={1.5} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-text-md">
      <span>{label}</span>
      {children}
      {hint && <span className="text-[12px] text-text-lo">{hint}</span>}
    </label>
  );
}
export const inputCls = "h-9 px-2 rounded-sm bg-bg-2 border border-line text-text-hi text-[14px] focus-visible:outline-2 focus-visible:outline-turf";

export function useToggle(initial = false) {
  const [v, set] = useState(initial);
  return [v, set, () => set((x) => !x)] as const;
}

/** One-line section label used inside panels. */
export function Label({ children }: { children: ReactNode }) {
  return <div className="text-[12px] uppercase tracking-[0.04em] text-text-lo mb-2 font-display">{children}</div>;
}
