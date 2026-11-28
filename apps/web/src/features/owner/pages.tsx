import { useTranslation } from "react-i18next";
import { EmptyState } from "@pw/ui";

export function OwnerHomePage() {
  const { t } = useTranslation("owner");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.OwnerHomePage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function OwnerPitchPage() {
  const { t } = useTranslation("owner");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.OwnerPitchPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}
