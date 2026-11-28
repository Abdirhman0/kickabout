import { useTranslation } from "react-i18next";
import { EmptyState } from "@pw/ui";

/**
 * 2D Replay tab content for the match detail drawer (§9.3).
 * Owned by the sim workstream; the live drawer renders it only when `simSourceId` is set.
 */
export function ReplayTab({ simSourceId }: { simSourceId: string }) {
  const { t } = useTranslation("sim");
  return <EmptyState text={`${t("title")} · ${simSourceId}`} />;
}
