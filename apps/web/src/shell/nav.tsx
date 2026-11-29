import { Link, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { m } from "motion/react";
import { Compass, SneakerMove, SoccerBall, UserCircle, type Icon } from "@phosphor-icons/react";
import { cx } from "@pw/ui";

export type TabKey = "play" | "matches" | "discover" | "you";

export const TABS: { key: TabKey; to: "/play" | "/matches" | "/discover" | "/you"; icon: Icon }[] = [
  { key: "play", to: "/play", icon: SneakerMove },
  { key: "matches", to: "/matches", icon: SoccerBall },
  { key: "discover", to: "/discover", icon: Compass },
  { key: "you", to: "/you", icon: UserCircle },
];

/** Which of the 4 tabs a path belongs to (old v1 paths included). */
export function tabFor(pathname: string): TabKey | null {
  if (pathname === "/" || pathname.startsWith("/play") || pathname.startsWith("/owner")) return "play";
  if (pathname.startsWith("/matches") || pathname.startsWith("/live") || pathname.startsWith("/following")) return "matches";
  if (/^\/(discover|explore|player|team|league|country)(\/|$)/.test(pathname)) return "discover";
  if (pathname.startsWith("/you") || pathname.startsWith("/settings") || pathname.startsWith("/auth")) return "you";
  return null;
}

export function useActiveTab(): TabKey | null {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return tabFor(pathname);
}

/** Desktop: pill tabs in the top bar; the pill slides between tabs (shared layout). */
export function DesktopTabs() {
  const { t } = useTranslation();
  const active = useActiveTab();
  return (
    <nav aria-label={t("nav.label")} className="flex items-center gap-1">
      {TABS.map(({ key, to, icon: I }) => {
        const on = active === key;
        return (
          <Link
            key={key}
            to={to}
            data-testid={`tab-${key}`}
            aria-current={on ? "page" : undefined}
            className={cx(
              "relative inline-flex h-11 items-center gap-2 rounded-full px-4 text-base font-medium transition-colors duration-[var(--dur-quick)]",
              on ? "text-brand-ink" : "text-ink-muted hover:text-ink hover:bg-surface-2",
            )}
          >
            {on && <m.span layoutId="desktop-tab" aria-hidden className="absolute inset-0 rounded-full bg-brand" transition={{ type: "spring", stiffness: 480, damping: 38 }} />}
            <I aria-hidden size={20} weight={on ? "fill" : "regular"} className="relative" />
            <span className="relative">{t(`nav.${key}`)}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Phone: fixed-height bottom bar inside the layout column (content never hides behind it), safe-area aware. */
export function TabBar() {
  const { t } = useTranslation();
  const active = useActiveTab();
  return (
    <nav aria-label={t("nav.label")} className="shrink-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]" data-testid="tab-bar">
      <ul className="grid grid-cols-4">
        {TABS.map(({ key, to, icon: I }) => {
          const on = active === key;
          return (
            <li key={key}>
              <Link
                to={to}
                data-testid={`tabbar-${key}`}
                aria-current={on ? "page" : undefined}
                className={cx("relative flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium", on ? "text-brand" : "text-ink-muted")}
              >
                <span className="relative inline-flex h-8 w-14 items-center justify-center">
                  {on && <m.span layoutId="mobile-tab" aria-hidden className="absolute inset-0 rounded-full bg-brand-soft" transition={{ type: "spring", stiffness: 480, damping: 38 }} />}
                  <I aria-hidden size={24} weight={on ? "fill" : "regular"} className="relative" />
                </span>
                {t(`nav.${key}`)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
