import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m } from "motion/react";
import { Crosshair, Heart, SneakerMove, SoccerBall, type Icon } from "@phosphor-icons/react";
import { LOCALES } from "@pw/i18n";
import { BrandMark, Button, Chip, cx, Field, Input, LanguageSwitcher, Skeleton, Stepper, useDocumentDir } from "@pw/ui";
import { useAuthActions, useMe } from "../../lib/auth.ts";
import { QUICK_AREAS, roundArea, useFirstRun, type HomeArea, type Intent } from "../../lib/firstRun.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useLocaleChange } from "../../shell/TopBar.tsx";

const MapPinPicker = lazy(() => import("./MapPinPicker.tsx"));

/** The one expressive moment of the app: a chalk-lined pitch, centre circle and the kick-off spot. */
function PitchPanel({ tagline, name }: { tagline: string; name: string }) {
  return (
    <div className="relative flex h-full flex-col justify-between overflow-hidden bg-pitch p-8 text-pitch-line desk:p-12">
      <svg aria-hidden viewBox="0 0 400 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full opacity-[0.22]">
        <g fill="none" stroke="currentColor" strokeWidth="3">
          <rect x="24" y="24" width="352" height="552" rx="4" />
          <path d="M24 300h352" />
          <circle cx="200" cy="300" r="70" />
          <rect x="110" y="24" width="180" height="90" />
          <rect x="155" y="24" width="90" height="34" />
          <rect x="110" y="486" width="180" height="90" />
          <rect x="155" y="542" width="90" height="34" />
          <path d="M160 114a50 50 0 0 0 80 0M160 486a50 50 0 0 1 80 0" />
        </g>
      </svg>
      <m.span
        aria-hidden
        className="absolute left-1/2 top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E4572E] shadow-lg"
        initial={{ scale: 0, y: -60 }}
        animate={{ scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 260, damping: 14, delay: 0.25 }}
      />
      <div className="relative flex items-center gap-3">
        <BrandMark size={40} />
        <span className="text-2xl font-semibold tracking-[-0.02em]">{name}</span>
      </div>
      <p className="relative max-w-[14ch] text-4xl font-semibold leading-[1.05] tracking-[-0.02em] desk:text-5xl">{tagline}</p>
    </div>
  );
}

function IntentCard({ value, selected, onSelect, icon: I, title, text }: { value: Intent; selected: boolean; onSelect: (v: Intent) => void; icon: Icon; title: string; text: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-testid={`intent-${value}`}
      onClick={() => onSelect(value)}
      className={cx(
        "flex min-h-20 items-center gap-4 rounded-lg border p-4 text-start transition-[border-color,background-color,transform] duration-[var(--dur-quick)] active:scale-[0.99]",
        selected ? "border-brand bg-brand-soft" : "border-line bg-surface hover:border-line-strong",
      )}
    >
      <span aria-hidden className={cx("inline-flex size-12 shrink-0 items-center justify-center rounded-full", selected ? "bg-brand text-brand-ink" : "bg-surface-2 text-ink")}>
        <I size={26} weight={selected ? "fill" : "regular"} />
      </span>
      <span className="flex-1">
        <span className="block text-lg font-semibold text-ink">{title}</span>
        <span className="block text-base text-ink-muted">{text}</span>
      </span>
    </button>
  );
}

function StepFrame({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-3xl font-semibold tracking-[-0.015em] text-ink" tabIndex={-1} data-step-title>
        {title}
      </h2>
      <p className="mt-2 mb-6 max-w-[52ch] text-lg text-ink-muted">{text}</p>
      {children}
    </div>
  );
}

/** First run (PLAN_V2 §1.5): language → area → intent. Skippable at every step, shown once. */
export function WelcomePage() {
  const { t, i18n } = useTranslation(["onboarding", "common"]);
  useDocumentTitle(t("onboarding:title"));
  const search = useSearch({ strict: false }) as { next?: string; step?: 0 | 1 | 2 };
  const navigate = useNavigate();
  const dir = useDocumentDir();
  const { data: me, isLoading } = useMe();
  const { update } = useAuthActions();
  const fr = useFirstRun();
  const changeLocale = useLocaleChange();
  const [step, setStep] = useState<number>(search.step ?? 0);
  const [moved, setMoved] = useState(1);
  const [home, setHome] = useState<HomeArea | null>(fr.home);
  const [intent, setIntent] = useState<Intent | null>(fr.intent);
  const [locating, setLocating] = useState(false);
  const [denied, setDenied] = useState(false);
  const editing = search.step !== undefined;

  // a signed-in user who already has an area has done this before (another device) → straight in
  useEffect(() => {
    if (editing || isLoading || !me?.home || fr.onboarded) return;
    fr.finish({ intent: null, home: { lat: me.home.lat, lng: me.home.lng, label: me.homeLabel ?? "" } });
    void navigate({ to: search.next ?? "/play", replace: true });
  }, [editing, isLoading, me, fr, navigate, search.next]);

  useEffect(() => {
    if (me?.home && !home) setHome({ lat: me.home.lat, lng: me.home.lng, label: me.homeLabel ?? "" });
  }, [me, home]);

  useEffect(() => {
    document.querySelector<HTMLElement>("[data-step-title]")?.focus({ preventScroll: true });
  }, [step]);

  const steps = [t("onboarding:steps.language"), t("onboarding:steps.area"), t("onboarding:steps.intent")];
  const go = (n: number) => {
    setMoved(n > step ? 1 : -1);
    setStep(n);
  };
  const place = (p: { lat: number; lng: number }, label?: string) =>
    setHome((h) => ({ lat: roundArea(p.lat), lng: roundArea(p.lng), label: label ?? h?.label ?? "" }));

  const useLocation = () => {
    if (!("geolocation" in navigator)) return setDenied(true);
    setLocating(true);
    setDenied(false);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        place({ lat: pos.coords.latitude, lng: pos.coords.longitude }, home?.label || t("onboarding:area.myArea"));
      },
      () => {
        setLocating(false);
        setDenied(true);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    );
  };

  const leave = (to?: string) => void navigate({ to: to ?? search.next ?? (intent === "follow" ? "/matches" : "/play"), replace: true });
  const finish = () => {
    const area = home ? { ...home, label: home.label.trim() || t("onboarding:area.myArea") } : null;
    fr.finish({ intent, home: area });
    if (me && area) update.mutate({ home: { lat: area.lat, lng: area.lng }, homeLabel: area.label });
    leave();
  };
  const skip = () => {
    fr.skip();
    leave(search.next ?? "/play");
  };

  const last = step === steps.length - 1;
  const canContinue = step !== 2 || intent !== null;
  const xOff = (d: number) => (dir === "rtl" ? -d : d) * 40;

  return (
    <div className="grid min-h-full desk:grid-cols-[minmax(320px,5fr)_7fr]">
      <div className="sticky top-0 h-[100dvh] max-desk:hidden">
        <PitchPanel tagline={t("common:tagline")} name={t("common:appName")} />
      </div>
      <div className="flex min-h-full flex-col">
        <div className="flex items-center gap-3 px-5 pt-5 desk:px-12 desk:pt-10">
          <BrandMark size={32} className="desk:hidden" />
          <h1 className="text-base font-medium text-ink-muted">{t("onboarding:title")}</h1>
          <Button variant="ghost" size="sm" className="ms-auto" onClick={skip} data-testid="welcome-skip">
            {t("onboarding:actions.skip")}
          </Button>
        </div>
        <div className="px-5 pt-6 desk:px-12">
          <Stepper label={t("onboarding:steps.label")} steps={steps} current={step} />
        </div>
        <div className="relative flex-1 overflow-x-hidden px-5 py-8 desk:px-12">
          <AnimatePresence mode="wait" initial={false} custom={moved}>
            <m.div
              key={step}
              initial={{ opacity: 0, x: xOff(moved) }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: xOff(-moved) }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="max-w-[640px]"
            >
              {step === 0 && (
                <StepFrame title={t("onboarding:language.title")} text={t("onboarding:language.text")}>
                  <LanguageSwitcher
                    variant="list"
                    label={t("common:locale.label")}
                    value={i18n.language}
                    onChange={changeLocale}
                    options={LOCALES.map((l) => ({ code: l, label: t(`common:locale.${l}`) }))}
                  />
                </StepFrame>
              )}
              {step === 1 && (
                <StepFrame title={t("onboarding:area.title")} text={t("onboarding:area.text")}>
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <Button variant="brand" iconStart={<Crosshair size={20} />} loading={locating} onClick={useLocation} data-testid="use-location">
                        {locating ? t("onboarding:area.locating") : t("onboarding:area.useLocation")}
                      </Button>
                      {home && (
                        <span className="text-base text-ink" role="status" data-testid="area-set">
                          {t("onboarding:area.set", { label: home.label || t("onboarding:area.myArea") })}
                        </span>
                      )}
                    </div>
                    {denied && (
                      <p role="alert" className="rounded-md bg-warning-soft px-3 py-2.5 text-sm text-warning">
                        {t("onboarding:area.denied")}
                      </p>
                    )}
                    <div>
                      <p className="mb-2 text-sm font-medium text-ink">{t("onboarding:area.quick")}</p>
                      <div className="flex flex-wrap gap-2">
                        {QUICK_AREAS.map((a) => {
                          const label = t(`onboarding:areas.${a.key}`);
                          return (
                            <Chip key={a.key} selected={home?.lat === a.lat && home?.lng === a.lng} onClick={() => place(a, label)}>
                              {label}
                            </Chip>
                          );
                        })}
                      </div>
                    </div>
                    <Suspense fallback={<Skeleton className="h-[260px] w-full" rounded="lg" />}>
                      <MapPinPicker
                        value={home}
                        onChange={(p) => place(p)}
                        label={t("onboarding:area.mapLabel")}
                        className="h-[260px] w-full overflow-hidden rounded-lg border border-line desk:h-[300px]"
                      />
                    </Suspense>
                    <p className="-mt-2 text-sm text-ink-muted">{t("onboarding:area.mapHint")}</p>
                    {home && (
                      <Field label={t("onboarding:area.nameLabel")} hint={t("onboarding:area.nameHint")}>
                        <Input
                          value={home.label}
                          maxLength={80}
                          placeholder={t("onboarding:area.namePlaceholder")}
                          onChange={(e) => setHome({ ...home, label: e.target.value })}
                          data-testid="area-name"
                        />
                      </Field>
                    )}
                  </div>
                </StepFrame>
              )}
              {step === 2 && (
                <StepFrame title={t("onboarding:intent.title")} text={t("onboarding:intent.text")}>
                  <div role="radiogroup" aria-label={t("onboarding:intent.title")} className="flex flex-col gap-3">
                    <IntentCard value="play" selected={intent === "play"} onSelect={setIntent} icon={SneakerMove} title={t("onboarding:intent.play.title")} text={t("onboarding:intent.play.text")} />
                    <IntentCard value="follow" selected={intent === "follow"} onSelect={setIntent} icon={SoccerBall} title={t("onboarding:intent.follow.title")} text={t("onboarding:intent.follow.text")} />
                    <IntentCard value="both" selected={intent === "both"} onSelect={setIntent} icon={Heart} title={t("onboarding:intent.both.title")} text={t("onboarding:intent.both.text")} />
                  </div>
                </StepFrame>
              )}
            </m.div>
          </AnimatePresence>
        </div>
        <div className="sticky bottom-0 flex items-center gap-3 border-t border-line bg-bg px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] desk:px-12">
          {step > 0 && (
            <Button variant="ghost" onClick={() => go(step - 1)}>
              {t("onboarding:actions.back")}
            </Button>
          )}
          <Button
            variant="primary"
            size="lg"
            className="ms-auto min-w-40"
            disabled={!canContinue}
            onClick={() => (last || (editing && step === 1) ? finish() : go(step + 1))}
            data-testid="welcome-next"
          >
            {last || (editing && step === 1) ? t("onboarding:actions.finish") : t("onboarding:actions.continue")}
          </Button>
        </div>
      </div>
    </div>
  );
}
