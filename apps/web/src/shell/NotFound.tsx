import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@pw/ui";

export function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="p-6">
      <EmptyState text={t("notFound.title")} action={<Link to="/live" className="text-info hover:underline">{t("notFound.back")}</Link>} />
    </div>
  );
}
