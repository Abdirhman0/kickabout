// Horizontal card row: swipe on touch; on desktop, previous/next arrow buttons (a mouse can't swipe) plus
// a thin scrollbar. Arrows only show when there is more to scroll that way, and mirror in RTL.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { cx } from "@pw/ui";

export function ScrollRow({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  const { t } = useTranslation("discover");
  const ref = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const pos = Math.abs(el.scrollLeft); // negative in RTL
    setEdge({ start: pos < 4, end: pos + el.clientWidth >= el.scrollWidth - 4 });
  }, []);

  useEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update, children]);

  const go = (forward: boolean) => {
    const el = ref.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    const step = Math.max(el.clientWidth * 0.8, 240) * (forward ? 1 : -1) * (rtl ? -1 : 1);
    el.scrollBy({ left: step, behavior: "smooth" });
  };

  const arrow = "absolute top-1/2 z-10 hidden size-11 -translate-y-1/2 place-items-center rounded-full border border-line bg-surface text-ink shadow-lg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus desk:grid";
  return (
    <div className="relative">
      <ul
        ref={ref}
        onScroll={update}
        data-testid={testId}
        className={cx(
          "-mx-4 mt-3 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:thin] desk:-mx-6 desk:scroll-px-6 desk:px-6",
          className,
        )}
      >
        {children}
      </ul>
      {!edge.start && (
        <button type="button" onClick={() => go(false)} aria-label={t("feed.scrollPrev")} className={cx(arrow, "-start-3")}>
          <CaretLeft aria-hidden size={20} className="rtl:-scale-x-100" />
        </button>
      )}
      {!edge.end && (
        <button type="button" onClick={() => go(true)} aria-label={t("feed.scrollNext")} className={cx(arrow, "-end-3")}>
          <CaretRight aria-hidden size={20} className="rtl:-scale-x-100" />
        </button>
      )}
    </div>
  );
}
