import { useTranslation } from "react-i18next";
import { GlobeHemisphereWest, Heart, ListBullets, Timer, type Icon } from "@phosphor-icons/react";
import { cx } from "@pw/ui";
import { VIEWS, type ViewKey } from "./model.ts";
import { useMatchPrefs } from "./prefs.ts";

export const VIEW_ICON: Record<ViewKey, Icon> = { competition: ListBullets, timeline: Timer, mine: Heart, globe: GlobeHemisphereWest };

/** Primary + secondary view pickers (Matches settings popover and You → Settings). */
export function ViewPrefsForm({ idPrefix = "vp" }: { idPrefix?: string }) {
  const { t } = useTranslation("matches");
  const prefs = useMatchPrefs();
  const slot = (s: "primary" | "secondary") => (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-base font-semibold text-ink">{t(`prefs.${s}`)}</legend>
      <div role="radiogroup" aria-label={t(`prefs.${s}`)} className="grid grid-cols-2 gap-2">
        {VIEWS.map((v) => {
          const I = VIEW_ICON[v];
          const on = prefs[s] === v;
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => prefs.set(s, v)}
              data-testid={`${idPrefix}-${s}-${v}`}
              className={cx(
                "flex min-h-11 items-center gap-2 rounded-md border px-3 text-start text-sm font-medium transition-colors duration-[var(--dur-quick)]",
                on ? "border-brand bg-brand-soft text-brand" : "border-line bg-surface text-ink hover:border-line-strong",
              )}
            >
              <I aria-hidden size={18} weight={on ? "fill" : "regular"} />
              {t(`view.${v}`)}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
  return (
    <div className="flex flex-col gap-4" data-testid={`${idPrefix}-form`}>
      {slot("primary")}
      {slot("secondary")}
      <p className="text-sm text-ink-muted">{t("prefs.hint")}</p>
    </div>
  );
}

