import { Toaster as SonnerToaster, toast } from "sonner";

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

