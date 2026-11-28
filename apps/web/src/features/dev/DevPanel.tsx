import * as Dialog from "@radix-ui/react-dialog";
import { useTranslation } from "react-i18next";
import { useDevPanel } from "../../lib/stores.ts";

/** Placeholder Dev Panel — the live workstream implements §1.4. */
export function DevPanel() {
  const { t } = useTranslation("dev");
  const { open, setOpen } = useDevPanel();
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Content className="fixed z-50 top-[52px] bottom-0 end-0 w-[420px] bg-bg-1 border-s border-line p-4 overflow-auto" aria-describedby={undefined}>
          <Dialog.Title className="font-display uppercase tracking-[0.04em] text-[20px]">{t("title")}</Dialog.Title>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
