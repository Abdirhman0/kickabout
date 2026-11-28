import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Button, ErrorState, LoadingState, Panel } from "@pw/ui";
import { ApiError, API_BASE, del } from "../../lib/api.ts";
import { useAuthActions, useMe } from "../../lib/auth.ts";

const input =
  "w-full h-9 px-3 rounded-sm bg-bg-2 border border-line text-text-hi text-[14px] outline-none focus:border-turf placeholder:text-text-lo";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-[13px] text-text-md">
      {label}
      {children}
    </label>
  );
}

function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="p-6 flex justify-center">
      <Panel className="w-full max-w-[400px] p-6 flex flex-col gap-4">
        <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{title}</h1>
        {children}
      </Panel>
    </div>
  );
}

function errorText(t: (k: string) => string, e: unknown): string | null {
  if (!e) return null;
  if (e instanceof ApiError) {
    if (e.code === "INVALID_CREDENTIALS") return t("auth.invalid");
    if (e.code === "EMAIL_TAKEN") return t("auth.taken");
    if (e.code === "CONSENT_REQUIRED") return t("auth.consentRequired");
  }
  return t("state.error");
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
    login.mutate({ email, password }, { onSuccess: () => void navigate({ to: search.next ?? "/live" }) });
  };
  return (
    <AuthFrame title={t("account.login")}>
      <form onSubmit={submit} className="flex flex-col gap-3" data-testid="login-form">
        <Field label={t("auth.email")}>
          <input className={input} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} name="email" dir="ltr" />
        </Field>
        <Field label={t("auth.password")}>
          <input className={input} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} name="password" dir="ltr" />
        </Field>
        {login.error && <p className="text-live text-[13px]" role="alert">{errorText(t, login.error)}</p>}
        <Button variant="primary" type="submit" disabled={login.isPending}>
          {t("auth.submitLogin")}
        </Button>
      </form>
      <p className="text-[13px] text-text-md">
        {t("auth.noAccount")}{" "}
        <Link to="/auth/register" className="text-info hover:underline">
          {t("account.register")}
        </Link>
      </p>
    </AuthFrame>
  );
}

export function RegisterPage() {
  const { t, i18n } = useTranslation();
  const { register } = useAuthActions();
  const navigate = useNavigate();
  const [f, setF] = useState({ email: "", password: "", displayName: "", consent: false });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    register.mutate({ ...f, locale: i18n.language }, { onSuccess: () => void navigate({ to: "/play" }) });
  };
  return (
    <AuthFrame title={t("account.register")}>
      <form onSubmit={submit} className="flex flex-col gap-3" data-testid="register-form">
        <Field label={t("auth.displayName")}>
          <input className={input} required minLength={2} maxLength={40} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} name="displayName" />
        </Field>
        <Field label={t("auth.email")}>
          <input className={input} type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} name="email" dir="ltr" />
        </Field>
        <Field label={t("auth.password")}>
          <input className={input} type="password" minLength={8} required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} name="password" dir="ltr" autoComplete="new-password" />
        </Field>
        <p className="text-[12px] text-text-lo">{t("auth.privacyNotice")}</p>
        <label className="flex items-start gap-2 text-[13px] text-text-md">
          <input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} className="mt-0.5 accent-[var(--turf)]" name="consent" />
          {t("auth.consent")}
        </label>
        {register.error && <p className="text-live text-[13px]" role="alert">{errorText(t, register.error)}</p>}
        <Button variant="primary" type="submit" disabled={register.isPending || !f.consent}>
          {t("auth.submitRegister")}
        </Button>
      </form>
      <p className="text-[13px] text-text-md">
        {t("auth.haveAccount")}{" "}
        <Link to="/auth/login" className="text-info hover:underline">
          {t("account.login")}
        </Link>
      </p>
    </AuthFrame>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { data: me, isLoading, error, refetch } = useMe();
  const { update, logout } = useAuthActions();
  const navigate = useNavigate();
  const [name, setName] = useState<string | null>(null);

  if (isLoading) return <div className="p-6"><LoadingState label={t("state.loading")} /></div>;
  if (error) return <div className="p-6"><ErrorState text={t("state.error")} retryLabel={t("state.retry")} onRetry={() => void refetch()} /></div>;
  if (!me) {
    return (
      <div className="p-6">
        <p className="text-text-md mb-3">{t("auth.loginRequired")}</p>
        <Link to="/auth/login" search={{ next: "/settings" }} className="text-info hover:underline">{t("account.login")}</Link>
      </div>
    );
  }
  return (
    <div className="p-6 max-w-[640px] flex flex-col gap-4">
      <h1 className="font-display uppercase tracking-[0.04em] text-[24px]">{t("settings.title")}</h1>
      <Panel className="p-4 flex flex-col gap-3">
        <Field label={t("auth.displayName")}>
          <input className={input} value={name ?? me.displayName} onChange={(e) => setName(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-[13px] text-text-md">
          <input type="checkbox" checked={me.prefs.globe} onChange={(e) => update.mutate({ prefs: { globe: e.target.checked } })} className="accent-[var(--turf)]" />
          {t("settings.globe")}
        </label>
        <label className="flex items-center gap-2 text-[13px] text-text-md">
          <input type="checkbox" checked={me.prefs.replayNotifications} onChange={(e) => update.mutate({ prefs: { replayNotifications: e.target.checked } })} className="accent-[var(--turf)]" />
          {t("settings.replayNotifications")}
        </label>
        <div>
          <Button variant="primary" disabled={!name || update.isPending} onClick={() => name && update.mutate({ displayName: name })}>
            {update.isSuccess ? t("settings.saved") : t("settings.save")}
          </Button>
        </div>
      </Panel>
      <Panel className="p-4 flex gap-2">
        <a className="inline-flex items-center h-9 px-3 rounded-sm bg-bg-2 border border-line text-[14px] hover:border-text-lo" href={`${API_BASE}/me/export`} download>
          {t("settings.export")}
        </a>
        <Button
          variant="danger"
          onClick={async () => {
            if (!window.confirm(t("settings.deleteConfirm"))) return;
            await del("/me");
            logout.reset();
            await navigate({ to: "/live" });
            window.location.reload();
          }}
        >
          {t("settings.delete")}
        </Button>
      </Panel>
    </div>
  );
}
