import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as Popover from "@radix-ui/react-popover";
import { m } from "motion/react";
import { Button } from "./button.tsx";

function useTarget(selector: string, enabled: boolean): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    let tries = 0;
    const find = () => {
      const found = document.querySelector<HTMLElement>(selector);
      // only visible targets (the same button can exist in both the desktop and mobile bar)
      if (found && found.getClientRects().length > 0) setEl(found);
      else if (tries++ < 120) raf = requestAnimationFrame(find);
    };
    find();
    return () => cancelAnimationFrame(raf);
  }, [selector, enabled]);
  return enabled ? el : null;
}

function useRect(el: HTMLElement | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!el) return;
    const up = () => setRect(el.getBoundingClientRect());
    up();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(up) : null;
    ro?.observe(el);
    window.addEventListener("resize", up);
    window.addEventListener("scroll", up, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", up);
      window.removeEventListener("scroll", up, true);
    };
  }, [el]);
  return rect;
}

/**
 * Coach mark: a one-time hint pointing at a real control (found by CSS selector). Draws a soft ring around the target
 * and a small bubble with one "Got it" button. It does not steal focus; Esc or the button dismisses it. The caller
 * decides "shown once" (persist on `onDismiss`).
 */
export function CoachMark({
  target,
  title,
  text,
  dismissLabel,
  open,
  onDismiss,
  side = "bottom",
  step,
}: {
  target: string;
  title: ReactNode;
  text: ReactNode;
  dismissLabel: string;
  open: boolean;
  onDismiss: () => void;
  side?: "top" | "bottom" | "left" | "right";
  /** e.g. "1 / 2" when several marks run in sequence. */
  step?: string;
}) {
  const el = useTarget(target, open);
  const rect = useRect(el);
  const anchor = useMemo(() => ({ current: el }), [el]);
  if (!open || !el || !rect) return null;
  return (
    <>
      {createPortal(
        <m.span
          aria-hidden
          data-testid="coachmark-ring"
          initial={{ opacity: 0, scale: 1.25 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.32 }}
          className="pointer-events-none fixed z-[70] rounded-full ring-[3px] ring-action ring-offset-2 ring-offset-bg"
          style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8, borderRadius: Math.min(rect.height, 999) }}
        />,
        document.body,
      )}
      <Popover.Root open onOpenChange={(o) => !o && onDismiss()}>
        <Popover.Anchor virtualRef={anchor as { current: HTMLElement }} />
        <Popover.Portal>
          <Popover.Content
            side={side}
            sideOffset={14}
            collisionPadding={12}
            onOpenAutoFocus={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
            data-testid="coachmark"
            className="z-[71] w-[min(300px,calc(100vw-24px))] rounded-lg bg-ink p-4 text-bg shadow-lg data-[state=open]:animate-[ka-pop_220ms_var(--motion-out)]"
          >
            <div role="status" aria-live="polite">
              <p className="text-base font-semibold">{title}</p>
              <p className="mt-1 text-sm opacity-85">{text}</p>
            </div>
            <div className="mt-3 flex items-center gap-3">
              {step && <span className="font-score text-base font-semibold opacity-70" dir="ltr">{step}</span>}
              <Button size="sm" variant="primary" className="ms-auto" onClick={onDismiss} data-testid="coachmark-dismiss">
                {dismissLabel}
              </Button>
            </div>
            <Popover.Arrow className="fill-ink" width={16} height={8} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
