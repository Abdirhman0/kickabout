import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { CaretDown, Eye, EyeSlash, Heart, IdentificationCard, MapPinArea, PencilSimple, ShieldCheck, SignIn, UsersThree } from "@phosphor-icons/react";
import { LOCALES } from "@pw/i18n";
import {
  Avatar,
  BrandMark,
  Button,
  buttonClass,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  IconButton,
  Input,
  LanguageSwitcher,
  LoadingState,
  SectionTitle,
  Skeleton,
  ThemeToggle,
  toast,
  Toggle,
} from "@pw/ui";
import { ApiError, API_BASE, del } from "../../lib/api.ts";
import { useAuthActions, useMe } from "../../lib/auth.ts";
import { useFirstRun } from "../../lib/firstRun.ts";
import { useTheme } from "../../lib/theme.ts";
import { Page, useDocumentTitle } from "../../shell/Page.tsx";
import { useLocaleChange } from "../../shell/TopBar.tsx";
import { FollowingPanel } from "../following/pages.tsx";
import { ViewPrefsForm } from "../matches/PrefsForm.tsx";
import { usePlayerCard } from "../play/games-api.ts";
import { PlayerCard } from "../play/PlayerCard.tsx";
import { FeedSection, FollowCounts, FollowPrivacySettings } from "../social/components.tsx";

function errorText(t: (k: string) => string, e: unknown): string | null {
  if (!e) return null;
  if (e instanceof ApiError) {
    if (e.code === "INVALID_CREDENTIALS") return t("auth.invalid");
    if (e.code === "EMAIL_TAKEN") return t("auth.taken");
    if (e.code === "CONSENT_REQUIRED") return t("auth.consentRequired");
  }
  return t("state.error");
}

function AuthFrame({ title, lead, children, footer }: { title: string; lead: string; children: ReactNode; footer: ReactNode }) {
  useDocumentTitle(title);
  return (
    <div className="flex min-h-full justify-center px-4 py-10 desk:py-16">
      <div className="w-full max-w-[440px]">
        <BrandMark size={48} className="mb-6" />
        <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink">{title}</h1>
        <p className="mt-2 mb-6 text-lg text-ink-muted">{lead}</p>
        <Card className="p-5 desk:p-6">{children}</Card>
        <p className="mt-5 text-base text-ink-muted">{footer}</p>
      </div>
    </div>
  );
}

function PasswordInput({ value, onChange, autoComplete, minLength }: { value: string; onChange: (v: string) => void; autoComplete: string; minLength?: number }) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        required
        minLength={minLength}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        name="password"
        dir="ltr"
        className="pe-12"
      />
      <IconButton
        size="sm"
        label={show ? t("auth.hidePassword") : t("auth.showPassword")}
        icon={show ? <EyeSlash size={20} /> : <Eye size={20} />}
        onClick={() => setShow(!show)}
        aria-pressed={show}
        className="absolute end-1 top-1/2 -translate-y-1/2"
      />
    </div>
  );
}

export function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuthActions();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { next?: string };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ email, password }, { onSuccess: () => void navigate({ to: search.next ?? "/play" }) });
  };
  return (
    <AuthFrame
      title={t("auth.loginTitle")}
      lead={t("auth.loginText")}
      footer={
        <>
          {t("auth.noAccount")}{" "}
          <Link to="/auth/register" search={search.next ? { next: search.next } : {}} className="font-semibold text-brand underline-offset-4 hover:underline">
            {t("account.register")}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" data-testid="login-form">
        <Field label={t("auth.email")}>
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} name="email" dir="ltr" inputMode="email" />
        </Field>
        <Field label={t("auth.password")}>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" />
        </Field>
        {login.error && (
          <p className="rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger" role="alert">
            {errorText(t, login.error)}
          </p>
        )}
        <Button variant="primary" type="submit" size="lg" block loading={login.isPending}>
          {t("auth.submitLogin")}
        </Button>
      </form>
    </AuthFrame>
  );
}

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const { register } = useAuthActions();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { next?: string };
  const [f, setF] = useState({ email: "", password: "", displayName: "", consent: false });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    register.mutate({ ...f, locale: i18n.language }, { onSuccess: () => void navigate({ to: search.next ?? "/play" }) });
  };
  return (
    <AuthFrame
      title={t("auth.registerTitle")}
      lead={t("auth.registerText")}
      footer={
        <>
          {t("auth.haveAccount")}{" "}
          <Link to="/auth/login" search={search.next ? { next: search.next } : {}} className="font-semibold text-brand underline-offset-4 hover:underline">
            {t("account.login")}
          </Link>
        </>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4" data-testid="register-form">
        <Field label={t("auth.displayName")} hint={t("auth.displayNameHint")}>
          <Input required minLength={2} maxLength={40} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} name="displayName" autoComplete="nickname" />
        </Field>
        <Field label={t("auth.email")}>
          <Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} name="email" dir="ltr" autoComplete="email" inputMode="email" />
        </Field>
        <Field label={t("auth.password")} hint={t("auth.passwordHint")}>
          <PasswordInput value={f.password} onChange={(password) => setF({ ...f, password })} autoComplete="new-password" minLength={8} />
        </Field>
        <p className="text-sm text-ink-muted">{t("auth.privacyNotice")}</p>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 text-base text-ink">
          <input
            type="checkbox"
            checked={f.consent}
            onChange={(e) => setF({ ...f, consent: e.target.checked })}
            className="mt-1 size-5 shrink-0 accent-[var(--brand)]"
            name="consent"
          />
          {t("auth.consent")}
        </label>
        {register.error && (
          <p className="rounded-md bg-danger-soft px-3 py-2.5 text-sm text-danger" role="alert">
            {errorText(t, register.error)}
          </p>
        )}
        <Button variant="primary" type="submit" size="lg" block loading={register.isPending} disabled={!f.consent}>
          {t("auth.submitRegister")}
        </Button>
      </form>
    </AuthFrame>
  );
}

function SettingsGroup({ id, title, text, children, open }: { id?: string; title: string; text?: string; children: ReactNode; open?: boolean }) {
  // Phone-first: each settings group is a tap-to-open row instead of a long always-open stack.
  return (
    <details id={id} open={open} className="group scroll-mt-24 border-b border-line last:border-b-0">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-ink">{title}</span>
          {text && <span className="block truncate text-sm text-ink-muted">{text}</span>}
        </span>
        <CaretDown aria-hidden size={18} className="shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-2 px-4 pb-4">{children}</div>
    </details>
  );
}

/** You: profile, groups (placeholder until Phase B), following, settings (appearance, language, area, alerts, data). */
export function YouPage() {
  const { t, i18n } = useTranslation();
  const { data: me, isLoading, error, refetch } = useMe();
  const { update, logout } = useAuthActions();
  const navigate = useNavigate();
  const { pref, setPref } = useTheme();
  const changeLocale = useLocaleChange();
  const firstRun = useFirstRun();
  const [name, setName] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (location.hash === "#settings") { const el = document.getElementById("settings") as HTMLDetailsElement | null; if (el) { el.open = true; el.scrollIntoView(); } }
  }, [me]);

  const area = me?.homeLabel ?? firstRun.home?.label ?? null;
  const prefs = (
    <>
      <SettingsGroup id="settings" title={t("settings.appearance")} text={t("settings.appearanceText")}>
        <ThemeToggle
          value={pref}
          onChange={setPref}
          block
          labels={{ group: t("theme.label"), system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") }}
        />
      </SettingsGroup>
      <SettingsGroup title={t("settings.language")}>
        <LanguageSwitcher
          variant="list"
          label={t("locale.label")}
          value={i18n.language}
          onChange={changeLocale}
          options={LOCALES.map((l) => ({ code: l, label: t(`locale.${l}`) }))}
        />
      </SettingsGroup>
      <SettingsGroup title={t("matches:prefs.title")} text={t("matches:prefs.settingsText")}>
        <ViewPrefsForm idPrefix="settings-views" />
      </SettingsGroup>
      <SettingsGroup title={t("settings.area")} text={t("settings.areaText")}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex flex-1 items-center gap-2 text-base text-ink">
            <MapPinArea aria-hidden size={22} className="text-brand" />
            {area ?? <span className="text-ink-muted">{t("settings.areaNone")}</span>}
          </span>
          <Button
            size="sm"
            onClick={() => void navigate({ to: "/welcome", search: { next: "/you", step: 1 } })}
            data-testid="change-area"
          >
            {t("settings.areaChange")}
          </Button>
        </div>
      </SettingsGroup>
    </>
  );

  if (isLoading) return <Page title={t("you.title")}><LoadingState label={t("state.loading")} /></Page>;
  if (error) return <Page title={t("you.title")}><ErrorState text={t("state.error")} retryLabel={t("state.retry")} onRetry={() => void refetch()} /></Page>;

  if (!me) {
    return (
      <Page title={t("you.title")}>
        <div className="flex flex-col gap-8">
          <Card className="p-6">
            <EmptyState
              className="py-0"
              icon={<SignIn size={24} />}
              title={t("you.guestTitle")}
              text={t("you.guestText")}
              action={
                <div className="flex flex-wrap gap-2">
                  <Link to="/auth/login" search={{ next: "/you" }} className={buttonClass({ variant: "primary" })} data-testid="you-login">
                    {t("account.login")}
                  </Link>
                  <Link to="/auth/register" search={{ next: "/you" }} className={buttonClass({ variant: "secondary" })}>
                    {t("account.register")}
                  </Link>
                </div>
              }
            />
          </Card>
          <Card className="p-0">{prefs}</Card>
        </div>
      </Page>
    );
  }

  const saveName = () => name && update.mutate({ displayName: name }, { onSuccess: () => toast.success(t("settings.saved")) });
  return (
    <Page title={t("you.title")}>
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
        <Card className="overflow-hidden p-0">
          <div className="flex items-center gap-4 bg-pitch p-5 text-pitch-line">
            <Avatar name={name || me.displayName} size={64} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-2xl font-extrabold">{me.displayName}</p>
              <p className="flex items-center gap-1 truncate text-sm opacity-80">
                <MapPinArea aria-hidden size={16} />
                {area ?? t("you.subtitle")}
              </p>
            </div>
          </div>
          <details className="group border-t border-line">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
              <PencilSimple aria-hidden size={16} />
              {t("you.editName")}
              <CaretDown aria-hidden size={16} className="ms-auto text-ink-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="flex flex-col gap-3 px-5 pb-5 desk:flex-row desk:items-end">
              <Field label={t("auth.displayName")} className="flex-1" hint={t("auth.displayNameHint")}>
                <Input value={name ?? me.displayName} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={40} />
              </Field>
              <Button variant="brand" disabled={!name || name === me.displayName} loading={update.isPending} onClick={saveName}>
                {t("settings.save")}
              </Button>
            </div>
          </details>
        </Card>

        <nav aria-label={t("you.title")} className={me.role === "admin" ? "grid grid-cols-2 gap-2 sm:grid-cols-4" : "grid grid-cols-3 gap-2"}>
          {[
            { to: "/play/players/$id" as const, params: { id: me.id }, icon: <IdentificationCard size={24} />, label: t("you.tileCard") },
            { to: "/play" as const, icon: <UsersThree size={24} />, label: t("you.tileGroups") },
            { to: "/matches" as const, search: { view: "mine" }, icon: <Heart size={24} />, label: t("you.tileFollowing") },
            ...(me.role === "admin" ? [{ to: "/you/admin" as const, icon: <ShieldCheck size={24} />, label: t("admin:tile"), testId: "you-admin" }] : []),
          ].map((x) => (
            <Link key={x.label} data-testid={"testId" in x ? x.testId : undefined} to={x.to} params={("params" in x ? x.params : undefined) as never} search={("search" in x ? x.search : undefined) as never} className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-lg border border-line bg-surface p-3 text-center text-sm font-semibold text-ink hover:bg-surface-2">
              <span aria-hidden className="text-brand">{x.icon}</span>
              {x.label}
            </Link>
          ))}
        </nav>

        <YourCardPreview userId={me.id} />

        <section aria-labelledby="you-people" data-testid="you-people">
          <SectionTitle>
            <span id="you-people">{t("social:locker.title")}</span>
          </SectionTitle>
          <Card className="flex flex-col gap-4 p-4">
            <FollowCounts userId={me.id} displayName={me.displayName} />
            <div>
              <h3 className="mb-2 text-base font-semibold text-ink">{t("social:feed.title")}</h3>
              <FeedSection />
            </div>
          </Card>
        </section>

        <section>
          <SectionTitle>{t("you.followingTitle")}</SectionTitle>
          <Card className="p-4">
            <FollowingPanel next="/you" />
          </Card>
        </section>

        <section>
          <SectionTitle>{t("you.settings")}</SectionTitle>
          <Card className="p-0">
        {prefs}

        <SettingsGroup title={t("settings.notifications")}>
          <Toggle checked={me.prefs.goals} onChange={(v) => update.mutate({ prefs: { goals: v } })} label={t("settings.goals")} />
          <Toggle checked={me.prefs.kickoff} onChange={(v) => update.mutate({ prefs: { kickoff: v } })} label={t("settings.kickoff")} />
          <Toggle checked={me.prefs.playUpdates} onChange={(v) => update.mutate({ prefs: { playUpdates: v } })} label={t("settings.playUpdates")} />
          {(["follows", "clips", "gameSpots", "gameStarting", "weeklyRsvp", "chat"] as const).map((k) => (
            <Toggle key={k} checked={me.prefs[k]} onChange={(v) => update.mutate({ prefs: { [k]: v } })} label={t(`settings.${k}`)} />
          ))}
          <Link to="/you/notifications" className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline-offset-4 hover:underline" data-testid="open-notifications">
            {t("notify:seeAll")}
          </Link>
          <Toggle checked={me.prefs.replayNotifications} onChange={(v) => update.mutate({ prefs: { replayNotifications: v } })} label={t("settings.replayNotifications")} />
          <Toggle checked={me.prefs.globe} onChange={(v) => update.mutate({ prefs: { globe: v } })} label={t("settings.globe")} />
        </SettingsGroup>

        <SettingsGroup title={t("social:privacy.title")} text={t("social:privacy.text")}>
          <FollowPrivacySettings />
        </SettingsGroup>

        <SettingsGroup title={t("settings.data")} text={t("settings.dataText")}>
          <div className="flex flex-wrap gap-2">
            <a className={buttonClass({ variant: "secondary" })} href={`${API_BASE}/me/export`} download>
              {t("settings.export")}
            </a>
            <Button variant="danger" onClick={() => setConfirmDelete(true)} data-testid="delete-account">
              {t("settings.delete")}
            </Button>
            <Button variant="ghost" className="ms-auto" onClick={() => logout.mutate()}>
              {t("account.logout")}
            </Button>
          </div>
        </SettingsGroup>
          </Card>
        </section>
      </div>

      <Dialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("settings.delete")}
        description={t("settings.deleteConfirm")}
        closeLabel={t("actions.close")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              {t("actions.cancel")}
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  await del("/me");
                  logout.reset();
                  await navigate({ to: "/play" });
                  window.location.reload();
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {t("settings.delete")}
            </Button>
          </>
        }
      />
    </Page>
  );
}

/** v1 export name. */
export const SettingsPage = YouPage;

function YourCardPreview({ userId }: { userId: string }) {
  const { t } = useTranslation(["common", "play"]);
  const q = usePlayerCard(userId);
  if (!q.isLoading && (q.isError || !q.data)) return null;
  return (
    <section>
      <SectionTitle
        action={
          <Link to="/play/players/$id" params={{ id: userId }} className={buttonClass({ variant: "secondary", size: "sm" })} data-testid="you-view-card">
            {t("play:v2.card.viewCard")}
          </Link>
        }
      >
        {t("play:v2.card.yourCard")}
      </SectionTitle>
      <Card className="flex flex-col items-center gap-5 p-5 sm:flex-row sm:items-center desk:p-6">
        {q.isLoading ? (
          <Skeleton className="aspect-[3/4.2] w-full max-w-[196px]" rounded="lg" />
        ) : q.data ? (
          <>
            <Link to="/play/players/$id" params={{ id: userId }} className="shrink-0 outline-none focus-visible:outline-2 focus-visible:outline-focus">
              <PlayerCard card={q.data} compact />
            </Link>
            <div className="flex min-w-0 flex-1 flex-col gap-3 text-center sm:text-start">
              <p className="text-sm text-ink-muted">
                {q.data.ratingsCount > 0
                  ? t("play:v2.card.basedOnRatings", { count: q.data.ratingsCount })
                  : t("play:v2.card.noRatingsYet")}
              </p>
              <div className="flex flex-wrap justify-center gap-4 sm:justify-start">
                <div>
                  <span className="block text-xs text-ink-muted">{t("play:v2.card.career.gamesPlayed")}</span>
                  <span dir="ltr" className="font-score text-2xl font-bold tabular-nums text-ink">{q.data.gamesPlayed}</span>
                </div>
                <div>
                  <span className="block text-xs text-ink-muted">{t("play:v2.card.career.ratingsReceived")}</span>
                  <span dir="ltr" className="font-score text-2xl font-bold tabular-nums text-ink">{q.data.ratingsCount}</span>
                </div>
                <div>
                  <span className="block text-xs text-ink-muted">{t("play:v2.card.career.groups")}</span>
                  <span dir="ltr" className="font-score text-2xl font-bold tabular-nums text-ink">{q.data.groupsCount}</span>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </Card>
    </section>
  );
}
