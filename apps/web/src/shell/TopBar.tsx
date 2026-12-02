import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Gear, MagnifyingGlass, Palette, SignIn, SignOut, Storefront, UserCircle, UserPlus, Wrench } from "@phosphor-icons/react";
import { LOCALES } from "@pw/i18n";
import { Avatar, LanguageSwitcher, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, Wordmark } from "@pw/ui";
import { useAuthActions, useMe } from "../lib/auth.ts";
import { useDevPanel, usePalette } from "../lib/stores.ts";
import { DesktopTabs } from "./nav.tsx";
import { NotificationBell } from "../features/notifications/components.tsx";

export const DEV_TOOLS = String(import.meta.env.VITE_DEV_TOOLS ?? "false") === "true";
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

export function useLocaleChange() {
  const { i18n } = useTranslation();
  const { data: me } = useMe();
  const { update } = useAuthActions();
  return (l: string) => {
    void i18n.changeLanguage(l);
    if (me && me.locale !== l) update.mutate({ locale: l as "en" | "tr" | "ar" });
  };
}

function AccountMenu() {
  const { t } = useTranslation();
  const { data: me } = useMe();
  const { logout } = useAuthActions();
  const setDev = useDevPanel((s) => s.setOpen);
  const navigate = useNavigate();
  return (
    <Menu>
      <MenuTrigger
        data-testid="account-menu"
        aria-label={t("account.menu")}
        className="inline-flex h-11 items-center gap-2 rounded-full ps-1 pe-1 desk:pe-3 hover:bg-surface-2 data-[state=open]:bg-surface-2"
      >
        {me ? (
          <Avatar name={me.displayName} size={36} />
        ) : (
          <span className="inline-flex size-9 items-center justify-center rounded-full bg-surface-2 text-ink-muted">
            <UserCircle aria-hidden size={24} />
          </span>
        )}
        <span className="max-w-[140px] truncate text-sm font-medium text-ink max-desk:sr-only">{me ? me.displayName : t("account.login")}</span>
      </MenuTrigger>
      <MenuContent>
        {me ? (
          <>
            <MenuLabel>{t("account.signedInAs", { name: me.displayName })}</MenuLabel>
            <MenuItem icon={<UserCircle size={20} />} onSelect={() => void navigate({ to: "/you" })} data-testid="menu-you">
              {t("account.profile")}
            </MenuItem>
            <MenuItem icon={<Gear size={20} />} onSelect={() => void navigate({ to: "/you", hash: "settings" })} data-testid="menu-settings">
              {t("account.settings")}
            </MenuItem>
            {(me.role === "owner" || me.role === "admin") && (
              <MenuItem icon={<Storefront size={20} />} onSelect={() => void navigate({ to: "/owner" })} data-testid="menu-owner">
                {t("account.ownerConsole")}
              </MenuItem>
            )}
          </>
        ) : (
          <>
            <MenuItem icon={<SignIn size={20} />} onSelect={() => void navigate({ to: "/auth/login" })} data-testid="menu-login">
              {t("account.login")}
            </MenuItem>
            <MenuItem icon={<UserPlus size={20} />} onSelect={() => void navigate({ to: "/auth/register" })} data-testid="menu-register">
              {t("account.register")}
            </MenuItem>
          </>
        )}
        {DEV_TOOLS && (
          <>
            <MenuSeparator />
            <MenuItem icon={<Wrench size={20} />} onSelect={() => setDev(true)} data-testid="menu-dev">
              {t("account.devPanel")}
            </MenuItem>
            <MenuItem icon={<Palette size={20} />} onSelect={() => void navigate({ to: "/dev/ui" })} data-testid="menu-uikit">
              {t("account.uiKit")}
            </MenuItem>
          </>
        )}
        {me && (
          <>
            <MenuSeparator />
            <MenuItem icon={<SignOut size={20} />} onSelect={() => logout.mutate()} data-testid="menu-logout">
              {t("account.logout")}
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

export function TopBar() {
  const { t, i18n } = useTranslation();
  const openPalette = usePalette((s) => s.setOpen);
  const changeLocale = useLocaleChange();
  return (
    <header role="banner" className="relative z-30 shrink-0 border-b border-line bg-bg/95 backdrop-blur-sm pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-14 desk:h-16 max-w-[1440px] items-center gap-3 desk:gap-6 px-4 desk:px-6">
        <Link to="/" aria-label={t("appName")} data-testid="brand" className="shrink-0 rounded-md">
          <Wordmark name={t("appName")} size={30} />
        </Link>
        <div className="max-desk:hidden">
          <DesktopTabs />
        </div>
        <div className="ms-auto flex items-center gap-1 desk:gap-2">
          <button
            type="button"
            onClick={() => openPalette(true)}
            aria-label={t("search.button")}
            aria-keyshortcuts={isMac ? "Meta+K" : "Control+K"}
            data-testid="search-button"
            className="inline-flex h-11 items-center gap-2 rounded-full text-ink-muted hover:text-ink max-desk:w-11 max-desk:justify-center max-desk:hover:bg-surface-2 desk:min-w-[220px] desk:border desk:border-line desk:bg-surface desk:ps-3.5 desk:pe-2 desk:hover:border-line-strong"
          >
            <MagnifyingGlass aria-hidden size={20} />
            <span className="text-sm max-desk:sr-only">{t("search.button")}</span>
            <kbd aria-hidden dir="ltr" className="ms-auto rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-xs font-medium text-ink-muted max-desk:hidden">
              {isMac ? "⌘ K" : "Ctrl K"}
            </kbd>
          </button>
          <div className="max-desk:hidden">
            <LanguageSwitcher
              label={t("locale.label")}
              value={i18n.language}
              onChange={changeLocale}
              options={LOCALES.map((l) => ({ code: l, label: t(`locale.${l}`) }))}
            />
          </div>
          <NotificationBell />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
