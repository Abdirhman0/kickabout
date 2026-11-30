import { ratingBand, type FinalRating } from "@pw/league";
import { cx } from "@pw/ui";

/** <6 red · 6–6.9 orange · 7–8.9 green · 9+ blue (token colours, readable in both themes). */
const BAND = {
  poor: "bg-danger text-danger-ink",
  ok: "bg-warning-fill text-warning-fill-ink",
  good: "bg-success text-white",
  great: "bg-info text-white",
} as const;

export function RatingBadge({ rating, selfLabel, className }: { rating: FinalRating; selfLabel?: string; className?: string }) {
  return (
    <span
      className={cx("inline-flex items-center gap-0.5 rounded-full px-1.5 py-px font-display text-[11px] font-bold leading-4 tabular-nums", BAND[ratingBand(rating.value)], className)}
      dir="ltr"
      data-testid="rating-badge"
      data-band={ratingBand(rating.value)}
    >
      {rating.value.toFixed(1)}
      {rating.source === "self" && selfLabel && <span className="font-sans text-[9px] font-medium opacity-90">{selfLabel}</span>}
    </span>
  );
}
