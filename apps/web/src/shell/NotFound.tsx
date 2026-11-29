import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MapPinArea } from "@phosphor-icons/react";
import { buttonClass, EmptyState } from "@pw/ui";
import { Page } from "./Page.tsx";

export function NotFound() {
  const { t } = useTranslation();
  return (
    <Page title={t("notFound.title")} width="sm">
      <EmptyState
        icon={<MapPinArea size={24} />}
        text={t("notFound.text")}
        action={
          <Link to="/play" className={buttonClass({ variant: "primary" })}>
            {t("notFound.back")}
          </Link>
        }
      />
    </Page>
  );
}
