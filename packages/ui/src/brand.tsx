import { cx } from "./util.ts";

/**
 * Kickabout mark: a pitch seen from above — green tile, halfway line, centre circle — with the kit-orange ball waiting
 * on the centre spot ("kick-off"). Fixed colours so it reads the same on paper and at night.
 */
export function BrandMark({ size = 32, className, title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={cx("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <rect x="1" y="1" width="30" height="30" rx="9" fill="#0F5B3A" />
      <path d="M16 1v30" stroke="#F5F2EA" strokeWidth="1.8" />
      <circle cx="16" cy="16" r="7.2" fill="none" stroke="#F5F2EA" strokeWidth="1.8" />
      <circle cx="16" cy="16" r="3.6" fill="#E4572E" stroke="#0F5B3A" strokeWidth="1.2" />
    </svg>
  );
}

/** Mark + localized name ("Kickabout" / "كيك أباوت"). */
export function Wordmark({ name, size = 32, className, hideNameOnMobile }: { name: string; size?: number; className?: string; hideNameOnMobile?: boolean }) {
  return (
    <span className={cx("inline-flex items-center gap-2", className)}>
      <BrandMark size={size} />
      <span
        className={cx("font-semibold tracking-[-0.02em] text-ink leading-none", hideNameOnMobile && "max-sm:sr-only")}
        style={{ fontSize: size * 0.66 }}
      >
        {name}
      </span>
    </span>
  );
}
