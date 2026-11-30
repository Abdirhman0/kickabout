import type { ReactNode } from "react";
import * as RDialog from "@radix-ui/react-dialog";
import { AnimatePresence, m } from "motion/react";
import { X } from "@phosphor-icons/react";
import { IconButton } from "./button.tsx";
import { cx } from "./util.ts";

// ── Dialog ──────────────────────────────────────────────────────────────────

/** Centered dialog (Radix): scale-and-fade in, fade out; reduced motion → fade only (MotionConfig). */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  closeLabel,
  size = "md",
  className,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  closeLabel: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <RDialog.Portal forceMount>
            <RDialog.Overlay asChild forceMount>
              <m.div className="fixed inset-0 z-50 bg-scrim/45" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} />
            </RDialog.Overlay>
            <RDialog.Content asChild forceMount>
              <m.div
                initial={{ opacity: 0, scale: 0.96, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98, y: 4 }}
                transition={{ type: "spring", stiffness: 460, damping: 36 }}
                className={cx(
                  "fixed left-1/2 top-[12vh] z-50 flex max-h-[80vh] w-[calc(100vw-32px)] flex-col rounded-xl border border-line bg-surface text-ink shadow-lg outline-none",
                  size === "sm" && "max-w-[400px]",
                  size === "md" && "max-w-[520px]",
                  size === "lg" && "max-w-[680px]",
                  className,
                )}
                style={{ x: "-50%" }}
              >
                <div className="flex items-start gap-3 px-5 pt-5 pb-2">
                  <div className="flex-1 min-w-0">
                    <RDialog.Title className="text-xl font-semibold">{title}</RDialog.Title>
                    {description ? (
                      <RDialog.Description className="mt-1 text-base text-ink-muted">{description}</RDialog.Description>
                    ) : (
                      <RDialog.Description className="sr-only">{title}</RDialog.Description>
                    )}
                  </div>
                  <RDialog.Close asChild>
                    <IconButton label={closeLabel} icon={<X size={20} />} className="-me-2 -mt-1" />
                  </RDialog.Close>
                </div>
                {children && <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>}
                {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-4">{footer}</div>}
              </m.div>
            </RDialog.Content>
          </RDialog.Portal>
        )}
      </AnimatePresence>
    </RDialog.Root>
  );
}

