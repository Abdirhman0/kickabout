import type { ReactNode } from "react";
import { Drawer } from "vaul";
import * as RDialog from "@radix-ui/react-dialog";
import * as RMenu from "@radix-ui/react-dropdown-menu";
import { AnimatePresence, m } from "motion/react";
import { Toaster as SonnerToaster, toast } from "sonner";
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

// ── Toasts ──────────────────────────────────────────────────────────────────

/** Sonner, styled with tokens. Placement: bottom-centre above the tab bar on phones, bottom inline-end on desktop. */
export function Toaster({ dir = "ltr", mobile = false, label }: { dir?: "ltr" | "rtl"; mobile?: boolean; label?: string }) {
  return (
    <SonnerToaster
      dir={dir}
      position={mobile ? "top-center" : dir === "rtl" ? "bottom-left" : "bottom-right"}
      visibleToasts={4}
      gap={10}
      offset={mobile ? 12 : 20}
      containerAriaLabel={label}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "group pointer-events-auto flex w-[min(360px,calc(100vw-24px))] items-start gap-3 rounded-lg border border-line bg-surface p-3.5 text-ink shadow-lg",
          title: "text-base font-semibold leading-snug",
          description: "mt-0.5 text-sm text-ink-muted",
          actionButton: "ms-auto shrink-0 rounded-md bg-ink px-3 h-9 text-sm font-medium text-bg",
          cancelButton: "shrink-0 rounded-md px-3 h-9 text-sm text-ink-muted",
          closeButton: "!bg-surface !border-line !text-ink-muted",
          icon: "mt-0.5 shrink-0",
          success: "[&_[data-icon]]:text-success",
          error: "[&_[data-icon]]:text-danger",
          warning: "[&_[data-icon]]:text-warning",
          info: "[&_[data-icon]]:text-info",
        },
      }}
    />
  );
}
export { toast };

// ── Menu ────────────────────────────────────────────────────────────────────

export const Menu = RMenu.Root;
export const MenuTrigger = RMenu.Trigger;

export function MenuContent({ children, align = "end", className }: { children: ReactNode; align?: "start" | "end" | "center"; className?: string }) {
  return (
    <RMenu.Portal>
      <RMenu.Content
        align={align}
        sideOffset={8}
        collisionPadding={12}
        className={cx(
          "z-50 min-w-[220px] rounded-lg border border-line bg-surface p-1.5 text-ink shadow-lg",
          "origin-[var(--radix-dropdown-menu-content-transform-origin)] data-[state=open]:animate-[ka-pop_160ms_var(--motion-out)]",
          className,
        )}
      >
        {children}
      </RMenu.Content>
    </RMenu.Portal>
  );
}

export function MenuItem({ children, onSelect, icon, selected, tone, ...rest }: {
  children: ReactNode;
  onSelect?: () => void;
  icon?: ReactNode;
  selected?: boolean;
  tone?: "danger";
  "data-testid"?: string;
}) {
  return (
    <RMenu.Item
      onSelect={onSelect}
      data-testid={rest["data-testid"]}
      className={cx(
        "flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 text-base outline-none",
        "data-[highlighted]:bg-surface-2",
        tone === "danger" ? "text-danger" : "text-ink",
        selected && "font-semibold",
      )}
    >
      {icon && <span aria-hidden className="inline-flex text-ink-muted">{icon}</span>}
      <span className="flex-1">{children}</span>
      {selected && <span aria-hidden className="size-2 rounded-full bg-brand" />}
    </RMenu.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <RMenu.Label className="px-3 pt-2 pb-1 text-sm text-ink-muted">{children}</RMenu.Label>;
}
export function MenuSeparator() {
  return <RMenu.Separator className="my-1.5 h-px bg-line" />;
}
