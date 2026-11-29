import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { Search, User, Languages } from "lucide-react";
import { LOCALES } from "@pw/i18n";
import { cx } from "@pw/ui";
import { useAuthActions, useMe } from "../lib/auth.ts";
import { useDevPanel, usePalette } from "../lib/stores.ts";

const DEV_TOOLS = String(import.meta.env.VITE_DEV_TOOLS ?? "false") === "true";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const tabs = [
  { to: "/live", key: "nav.live" },
  { to: "/following", key: "nav.following" },
  { to: "/explore", key: "nav.explore" },
  { to: "/play", key: "nav.play" },
] as const;

const menuItem =
  "flex items-center h-8 px-2 rounded-sm text-[13px] text-text-md outline-none cursor-pointer data-[highlighted]:bg-bg-2 data-[highlighted]:text-text-hi";

export function TopBar() {
  const { t, i18n } = useTranslation();
  const { data: me } = useMe();
  const { logout, update } = useAuthActions();
  const openPalette = usePalette((s) => s.setOpen);
  const setDev = useDevPanel((s) => s.setOpen);
  const navigate = useNavigate();

  const changeLocale = (l: string) => {
    void i18n.changeLanguage(l);
    if (me) update.mutate({ locale: l as "en" | "tr" | "ar" });
  };

  return (
    <header className="h-[52px] shrink-0 border-b border-line bg-bg-0 flex items-center gap-2 sm:gap-6 px-2 sm:px-4 min-w-0 max-w-full" role="banner">
      <Link to="/live" className="shrink-0 font-display text-[20px] tracking-[0.04em] uppercase text-text-hi" aria-label="PitchWorld">
        <span aria-hidden>P<span className="max-sm:hidden">itch</span></span>
        <span aria-hidden className="text-turf">W<span className="max-sm:hidden">orld</span></span>
      </Link>
      <nav aria-label="Main" className="flex items-stretch h-full gap-0 sm:gap-1 min-w-0 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            className="relative shrink-0 flex items-center px-1.5 sm:px-3 font-display uppercase tracking-[0.04em] text-[14px] sm:text-[16px] text-text-md hover:text-text-hi"
            activeProps={{ className: "!text-text-hi after:absolute after:inset-x-1.5 sm:after:inset-x-3 after:bottom-0 after:h-[2px] after:bg-turf" }}
          >
            {t(tab.key)}
          </Link>
        ))}
      </nav>
      <div className="ms-auto flex items-center gap-1 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={() => openPalette(true)}
          className="flex items-center gap-2 h-8 ps-2 pe-1.5 rounded-sm border border-line bg-bg-1 text-text-md text-[13px] hover:border-text-lo lg:min-w-[200px]"
          aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
          data-testid="search-button"
        >
          <Search size={16} strokeWidth={1.5} aria-hidden />
          <span className="max-lg:sr-only">{t("search.button")}</span>
          <kbd aria-hidden className="ms-auto font-mono text-[12px] text-text-md border border-line rounded-sm px-1 max-lg:hidden" dir="ltr">
            {isMac ? "⌘ K" : "Ctrl K"}
          </kbd>
        </button>

        <Dropdown.Root>
          <Dropdown.Trigger className="h-8 px-2 flex items-center gap-1 rounded-sm text-text-md hover:text-text-hi hover:bg-bg-2" data-testid="locale-switcher">
            <Languages size={16} strokeWidth={1.5} aria-hidden />
            <span className="sr-only">{t("locale.label")} </span>
            <span className="text-[13px] uppercase max-sm:sr-only">{i18n.language}</span>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-[160px] bg-bg-1 border border-line rounded-md p-1">
              {LOCALES.map((l) => (
                <Dropdown.Item key={l} className={cx(menuItem, i18n.language === l && "text-turf")} onSelect={() => changeLocale(l)} data-testid={`locale-${l}`}>
                  {t(`locale.${l}`)}
                </Dropdown.Item>
              ))}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>

        <Dropdown.Root>
          <Dropdown.Trigger className="h-8 px-2 flex items-center gap-1.5 rounded-sm text-text-md hover:text-text-hi hover:bg-bg-2" data-testid="account-menu">
            <User size={16} strokeWidth={1.5} aria-hidden />
            <span className="sr-only">{t("account.menu")} </span>
            <span className="text-[13px] max-w-[120px] truncate max-md:sr-only">{me ? me.displayName : t("account.login")}</span>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-[200px] bg-bg-1 border border-line rounded-md p-1">
              {me ? (
                <>
                  <Dropdown.Item className={menuItem} onSelect={() => void navigate({ to: "/settings" })}>
                    {t("account.settings")}
                  </Dropdown.Item>
                  {(me.role === "owner" || me.role === "admin") && (
                    <Dropdown.Item className={menuItem} onSelect={() => void navigate({ to: "/owner" })} data-testid="menu-owner">
                      {t("account.ownerConsole")}
                    </Dropdown.Item>
                  )}
                  {DEV_TOOLS && (
                    <Dropdown.Item className={menuItem} onSelect={() => setDev(true)} data-testid="menu-dev">
                      {t("account.devPanel")}
                    </Dropdown.Item>
                  )}
                  <Dropdown.Separator className="h-px bg-line my-1" />
                  <Dropdown.Item className={menuItem} onSelect={() => logout.mutate()}>
                    {t("account.logout")}
                  </Dropdown.Item>
                </>
              ) : (
                <>
                  <Dropdown.Item className={menuItem} onSelect={() => void navigate({ to: "/auth/login" })}>
                    {t("account.login")}
                  </Dropdown.Item>
                  <Dropdown.Item className={menuItem} onSelect={() => void navigate({ to: "/auth/register" })}>
                    {t("account.register")}
                  </Dropdown.Item>
                  {DEV_TOOLS && (
                    <Dropdown.Item className={menuItem} onSelect={() => setDev(true)} data-testid="menu-dev">
                      {t("account.devPanel")}
                    </Dropdown.Item>
                  )}
                </>
              )}
            </Dropdown.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
    </header>
  );
}
