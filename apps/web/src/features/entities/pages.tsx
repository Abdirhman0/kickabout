import { useTranslation } from "react-i18next";
import { EmptyState } from "@pw/ui";

export function PlayerPage() {
  const { t } = useTranslation("entities");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.PlayerPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function TeamPage() {
  const { t } = useTranslation("entities");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.TeamPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function LeaguePage() {
  const { t } = useTranslation("entities");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.LeaguePage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function CountryPage() {
  const { t } = useTranslation("entities");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.CountryPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}
