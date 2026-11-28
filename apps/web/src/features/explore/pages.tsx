import { useTranslation } from "react-i18next";
import { EmptyState } from "@pw/ui";

export function ExplorePage() {
  const { t } = useTranslation("explore");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.ExplorePage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}
