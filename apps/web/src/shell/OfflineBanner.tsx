// Offline: a quiet strip ("You're offline · showing what was loaded at 21:04") instead of error screens.
// Cached query data stays on screen; the strip goes away on its own when the connection returns.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { WifiSlash } from "@phosphor-icons/react";

export function OfflineBanner() {
  const { t, i18n } = useTranslation();
  const [since, setSince] = useState<Date | null>(() => (typeof navigator !== "undefined" && !navigator.onLine ? new Date() : null));
  useEffect(() => {
    const off = () => setSince(new Date());
    const on = () => setSince(null);
    window.addEventListener("offline", off);
    window.addEventListener("online", on);
    return () => {
      window.removeEventListener("offline", off);
      window.removeEventListener("online", on);
    };
  }, []);
  if (!since) return null;
  const time = since.toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit" });
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-line bg-warning-soft px-4 py-2 text-sm text-warning" data-testid="offline-banner">
      <WifiSlash aria-hidden size={16} />
      {t("offline.banner", { time })}
    </div>
  );
}
