import type { ReactNode } from "react";
import * as RMenu from "@radix-ui/react-dropdown-menu";
import { cx, useDocumentDir } from "./util.ts";

// ── Menu ────────────────────────────────────────────────────────────────────

/** Dropdown menu root; follows the document direction unless `dir` is given. */
export function Menu(props: RMenu.DropdownMenuProps) {
  const docDir = useDocumentDir();
  return <RMenu.Root dir={docDir} {...props} />;
}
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
