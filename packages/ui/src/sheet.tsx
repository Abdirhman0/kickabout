import type { ReactNode } from "react";
import { Drawer } from "vaul";
import { X } from "@phosphor-icons/react";
import { IconButton } from "./button.tsx";
import { cx, useDocumentDir, useIsMobile } from "./util.ts";

// ── Sheet ───────────────────────────────────────────────────────────────────

/**
 * Sheet (Vaul): bottom sheet with drag handle on phones (≤ 768 px), side panel at the inline end on desktop
 * (right in LTR, left in RTL). Focus is trapped, Esc and the scrim close it.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  closeLabel,
  side,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  closeLabel: string;
  /** Force a placement; default = bottom on mobile, inline end on desktop. */
  side?: "bottom" | "end";
}) {
  const mobile = useIsMobile();
  const dir = useDocumentDir();
  const placement = side ?? (mobile ? "bottom" : "end");
  const direction = placement === "bottom" ? "bottom" : dir === "rtl" ? "left" : "right";
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} direction={direction}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-scrim/45" />
        <Drawer.Content
          dir={dir}
          data-testid="sheet"
          className={cx(
            "fixed z-50 flex flex-col bg-surface text-ink shadow-lg outline-none",
            direction === "bottom" && "inset-x-0 bottom-0 max-h-[92dvh] rounded-t-xl pb-[env(safe-area-inset-bottom)]",
            direction === "right" && "inset-y-2 right-2 w-[min(440px,calc(100vw-16px))] rounded-xl",
            direction === "left" && "inset-y-2 left-2 w-[min(440px,calc(100vw-16px))] rounded-xl",
          )}
        >
          {direction === "bottom" && <Drawer.Handle className="!mt-2.5 !mb-1 !h-1.5 !w-11 !bg-line-strong/50" />}
          <div className="flex items-start gap-3 px-5 pt-4 pb-2">
            <div className="flex-1 min-w-0">
              <Drawer.Title className="text-xl font-semibold text-ink">{title}</Drawer.Title>
              {description ? (
                <Drawer.Description className="mt-1 text-base text-ink-muted">{description}</Drawer.Description>
              ) : (
                <Drawer.Description className="sr-only">{title}</Drawer.Description>
              )}
            </div>
            <Drawer.Close asChild>
              <IconButton label={closeLabel} icon={<X size={20} />} className="-me-2 -mt-1" />
            </Drawer.Close>
          </div>
          <div className="flex-1 overflow-y-auto px-5 pb-5">{children}</div>
          {footer && <div className="flex gap-2 border-t border-line px-5 py-4">{footer}</div>}
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

