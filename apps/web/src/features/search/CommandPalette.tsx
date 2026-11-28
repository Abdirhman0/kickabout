import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { usePalette } from "../../lib/stores.ts";

/** Placeholder palette — the search workstream replaces this with grouped /api/search results (§11.5). */
export function CommandPalette() {
  const { t } = useTranslation();
  const { open, setOpen } = usePalette();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-bg-0/70 z-50" />
        <Dialog.Content className="fixed z-50 top-[12vh] start-1/2 -translate-x-1/2 rtl:translate-x-1/2 w-[640px] max-w-[calc(100vw-32px)] bg-bg-1 border border-line rounded-lg" aria-describedby={undefined}>
          <Dialog.Title className="sr-only">{t("search.button")}</Dialog.Title>
          <Command label={t("search.button")}>
            <Command.Input autoFocus placeholder={t("search.placeholder")} className="w-full h-12 px-4 bg-transparent border-b border-line outline-none text-[16px]" data-testid="palette-input" />
            <Command.List className="max-h-[420px] overflow-auto p-2">
              <Command.Empty className="p-4 text-text-md">{t("search.empty")}</Command.Empty>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
