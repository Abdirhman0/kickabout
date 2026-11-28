import { useTranslation } from "react-i18next";
import { EmptyState } from "@pw/ui";

export function PlayHomePage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.PlayHomePage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function NearbyTeamsPage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.NearbyTeamsPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function AmTeamPage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.AmTeamPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function AmMatchPage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.AmMatchPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function OpenSlotsPage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.OpenSlotsPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function PitchesPage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.PitchesPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}

export function PitchPage() {
  const { t } = useTranslation("play");
  return (
    <div className="p-6">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("pages.PitchPage")}</h1>
      <EmptyState text={t("common:state.empty")} />
    </div>
  );
}
