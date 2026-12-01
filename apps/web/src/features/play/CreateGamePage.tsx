import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m } from "motion/react";
import { ArrowLeft, ArrowRight, Check, Crosshair, MagnifyingGlass, MapPin, Minus, Plus, Storefront, UsersThree, X } from "@phosphor-icons/react";
import {
  PLACE_KINDS, addDays, defaultMaxPlayers, localDateOf, zonedWallToUtc, type CreateGameBody, type PlaceKind, type GameDetail, type GameFormat, type GameLevel, type GameType, type PitchSummaryDTO, type PublicSlot,
} from "@pw/contracts";
import { Badge, Button, buttonClass, Card, cx, DatePicker, EmptyState, Field, Input, Select, SegmentedControl, Skeleton, Stepper, Textarea, TimePicker, Toggle } from "@pw/ui";
import i18n from "../../lib/i18n.ts";
import { useMe } from "../../lib/auth.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { money, useAvailability, usePitches } from "./api.ts";
import { currencyFor, minorFactor, timezoneFor, useArea } from "./area.ts";
import { gameApi, groupApi, useErrorText, useGroupsNearby, useMyGroups } from "./games-api.ts";
import { PlayMap } from "./LazyMap.tsx";
import { placeApi, usePlaces } from "./places.tsx";
import { DateStub, Perforation, ShareBlock } from "./ui.tsx";

type PlaceMode = "custom" | "pitch";
type Draft = {
  date: string; // YYYY-MM-DD (place-local)
  time: string | null;
  duration: number;
  weekly: boolean;
  placeMode: PlaceMode;
  pin: { lat: number; lng: number } | null;
  pinName: string;
  placeId: string | null; // a user-added place picked from the list
  savePlace: boolean; // also add the dropped pin as a place for everyone
  placeKind: PlaceKind;
  pitch: PitchSummaryDTO | null;
  fieldId: string | null;
  slotPrice: { minor: number; currency: string } | null;
  type: GameType;
  groupId: string; // "" none, "new" create one
  newGroupName: string;
  opponentGroupId: string;
  format: GameFormat;
  maxPlayers: number;
  cost: string; // major units as typed
  level: GameLevel;
  note: string;
  title: string;
};

const FORMATS: GameFormat[] = ["any", "F5", "F6", "F7", "F8", "F11"];
const toDate = (d: string) => new Date(`${d}T12:00:00`);
const fromDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function CreateGamePage() {
  const { t } = useTranslation(["play", "common"]);
  useDocumentTitle(t("v2.create.title"));
  const { data: me, isLoading } = useMe();
  if (isLoading) return <div className="p-6" aria-busy="true" />;
  if (!me)
    return (
      <div className="mx-auto max-w-[560px] px-4 pt-10">
        <EmptyState
          title={t("v2.create.title")}
          text={t("v2.create.login")}
          action={
            <Link to="/auth/login" search={{ next: "/play/games/new" }} className={buttonClass({ variant: "primary" })}>
              {t("v2.home.login")}
            </Link>
          }
        />
      </div>
    );
  return <CreateGame />;
}

function CreateGame() {
  const { t } = useTranslation(["play", "common"]);
  const { area } = useArea();
  const navigate = useNavigate();
  const errorText = useErrorText();
  const center = area ?? { lat: 29.338, lng: 48.076, label: "" };
  const tzHome = timezoneFor(center.lat, center.lng);
  const myGroups = useMyGroups(true);
  const organized = (myGroups.data ?? []).filter((g) => g.myRole === "organizer" || g.myRole === "co_organizer");
  const [step, setStep] = useState(0);
  const [dirFwd, setDirFwd] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<GameDetail | null>(null);
  const [d, setD] = useState<Draft>(() => ({
    date: addDays(localDateOf(Date.now(), tzHome), 1),
    time: "17:00",
    duration: 90,
    weekly: false,
    placeMode: "custom",
    pin: { lat: center.lat, lng: center.lng },
    pinName: "",
    placeId: null,
    savePlace: false,
    placeKind: "park",
    pitch: null,
    fieldId: null,
    slotPrice: null,
    type: "open",
    groupId: "",
    newGroupName: "",
    opponentGroupId: "",
    format: "F7",
    maxPlayers: defaultMaxPlayers("F7"),
    cost: "",
    level: "casual",
    note: "",
    title: "",
  }));
  // "Start a game here" from a place sheet: preselect that place
  const placeParam = (useSearch({ strict: false }) as { place?: string }).place;
  useEffect(() => {
    if (!placeParam) return;
    let live = true;
    placeApi.get(placeParam).then(
      (x) => live && setD((s) => ({ ...s, placeMode: "custom", placeId: x.id, pinName: x.name, pin: { lat: x.location.lat, lng: x.location.lng }, savePlace: false })),
      () => {},
    );
    return () => { live = false; };
  }, [placeParam]);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((s) => ({ ...s, [k]: v }));
  // default "who": a group game when you organize one
  useEffect(() => {
    if (organized.length && !d.groupId && d.type === "open" && step < 2) setD((s) => ({ ...s, type: "internal", groupId: organized[0]!.id }));
    // run once when groups arrive
  }, [organized.length]);

  const placeLoc = d.placeMode === "pitch" ? d.pitch?.location ?? null : d.pin;
  const tz = placeLoc ? timezoneFor(placeLoc.lat, placeLoc.lng) : tzHome;
  const currency = d.slotPrice?.currency ?? (placeLoc ? currencyFor(placeLoc.lat, placeLoc.lng) : "KWD");

  const steps = [t("v2.create.steps.when"), t("v2.create.steps.where"), t("v2.create.steps.who"), t("v2.create.steps.details")];
  const valid = [
    !!d.date && !!d.time,
    d.placeMode === "custom" ? !!d.pin && d.pinName.trim().length >= 2 : !!d.fieldId,
    d.type === "open" || (d.groupId === "new" ? d.newGroupName.trim().length >= 2 : !!d.groupId) && (d.type !== "vs_group" || !!d.opponentGroupId),
    d.cost === "" || Number.isFinite(Number(d.cost.replace(",", "."))),
  ];
  const go = (n: number) => {
    setDirFwd(n > step);
    setError(null);
    setStep(n);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const [hh, mm] = (d.time ?? "00:00").split(":").map(Number) as [number, number];
      const utc = zonedWallToUtc(d.date, hh * 60 + mm, tz);
      if (utc === null) throw new Error("time");
      let groupId = d.type === "open" ? undefined : d.groupId || undefined;
      if (groupId === "new") {
        const g = await groupApi.create({ name: d.newGroupName.trim(), visibility: "public" });
        groupId = g.id;
      }
      let placeId = d.placeMode === "custom" ? d.placeId : null;
      if (d.placeMode === "custom" && !placeId && d.savePlace && d.pin) {
        placeId = (await placeApi.create({ kind: d.placeKind, name: d.pinName.trim(), location: { lat: d.pin.lat, lng: d.pin.lng } })).id;
      }
      const costMajor = d.cost.trim() === "" ? null : Number(d.cost.replace(",", "."));
      const body: CreateGameBody = {
        title: d.title.trim(),
        startsAt: new Date(utc).toISOString(),
        durationMin: d.duration,
        timezone: tz,
        place: d.placeMode === "pitch" ? { kind: "pitch", fieldId: d.fieldId! } : placeId ? { kind: "place", placeId } : { kind: "custom", location: { lat: Math.round(d.pin!.lat * 1e4) / 1e4, lng: Math.round(d.pin!.lng * 1e4) / 1e4 }, name: d.pinName.trim() },
        format: d.format,
        maxPlayers: d.maxPlayers,
        level: d.level,
        type: d.type,
        groupId,
        opponentGroupId: d.type === "vs_group" ? d.opponentGroupId : undefined,
        visibility: "public",
        recurrence: d.weekly ? { weekly: true } : undefined,
        note: d.note.trim(),
        organizerPlays: true,
        ...(costMajor !== null && costMajor > 0 ? { costPerPlayerMinor: Math.round(costMajor * minorFactor(currency)), currency } : {}),
      };
      const g = await gameApi.create(body);
      setCreated(g);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (created) return <Success g={created} onOpen={() => void navigate({ to: "/play/games/$id", params: { id: created.id } })} />;

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 pb-28 pt-5 desk:px-6 desk:pt-8">
      <Link to="/play" className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden size={16} className="rtl:-scale-x-100" />
        {t("v2.back.play")}
      </Link>
      <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{t("v2.create.title")}</h1>
      <p className="mt-1.5 text-lg text-ink-muted">{t("v2.create.lead")}</p>
      <Stepper steps={steps} current={step} label={t("v2.create.stepsLabel")} className="my-6" />

      <Card className="relative overflow-hidden p-5 desk:p-6">
        <AnimatePresence mode="wait" initial={false} custom={dirFwd}>
          <m.div
            key={step}
            initial={{ opacity: 0, x: dirFwd ? 24 : -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dirFwd ? -24 : 24 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            data-testid={`create-step-${step}`}
          >
            {step === 0 && <StepWhen d={d} set={set} tz={tz} />}
            {step === 1 && <StepWhere d={d} set={set} setD={setD} center={center} />}
            {step === 2 && <StepWho d={d} set={set} organized={organized} center={center} />}
            {step === 3 && <StepDetails d={d} set={set} currency={currency} />}
          </m.div>
        </AnimatePresence>
        {error && (
          <p role="alert" className="mt-4 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
      </Card>

      {/* sticky action bar */}
      <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex items-center justify-between gap-3 border-t border-line bg-bg px-4 py-3 desk:static desk:mx-0 desk:border-0 desk:bg-transparent desk:px-0">
        <Button variant="ghost" onClick={() => go(step - 1)} disabled={step === 0} iconStart={<ArrowLeft size={18} className="rtl:-scale-x-100" />}>
          {t("common:actions.back")}
        </Button>
        {step < 3 ? (
          <Button variant="primary" size="lg" onClick={() => go(step + 1)} disabled={!valid[step]} iconEnd={<ArrowRight size={18} />} data-testid="create-next">
            {t("common:actions.next")}
          </Button>
        ) : (
          <Button variant="primary" size="lg" onClick={() => void submit()} loading={busy} disabled={!valid.every(Boolean)} iconStart={<Check size={18} weight="bold" />} data-testid="create-submit">
            {t("v2.create.submit")}
          </Button>
        )}
      </div>
    </div>
  );
}

type StepProps = { d: Draft; set: <K extends keyof Draft>(k: K, v: Draft[K]) => void };

function Choice({ selected, onClick, icon, title, text, testId }: { selected: boolean; onClick: () => void; icon: ReactNode; title: string; text: string; testId?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      data-testid={testId}
      className={cx(
        "flex min-h-16 w-full items-start gap-3 rounded-md border p-3.5 text-start transition-colors duration-[var(--dur-quick)]",
        selected ? "border-ink bg-surface-2 shadow-[inset_0_0_0_1px_var(--ink)]" : "border-line-strong/50 hover:border-line-strong",
      )}
    >
      <span aria-hidden className={cx("mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-full", selected ? "bg-ink text-bg" : "bg-brand-soft text-brand")}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-base font-semibold text-ink">{title}</span>
        <span className="block text-sm text-ink-muted">{text}</span>
      </span>
    </button>
  );
}

function StepWhen({ d, set, tz }: StepProps & { tz: string }) {
  const { t } = useTranslation("play");
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-semibold text-ink">{t("v2.create.when.title")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("v2.create.when.date")}>
          <DatePicker value={toDate(d.date)} onChange={(x) => set("date", fromDate(x))} locale={i18n.language} placeholder={t("v2.create.when.pickDate")} disabledBefore={toDate(localDateOf(Date.now(), tz))} />
        </Field>
        <Field label={t("v2.create.when.time")}>
          <TimePicker value={d.time} onChange={(v) => set("time", v)} step={15} placeholder={t("v2.create.when.pickTime")} />
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-ink" id="dur-label">
          {t("v2.create.when.duration")}
        </span>
        <SegmentedControl
          label={t("v2.create.when.duration")}
          value={String(d.duration)}
          onChange={(v) => set("duration", Number(v))}
          className="[&_button]:whitespace-nowrap"
          options={[60, 90, 120].map((n) => ({ value: String(n), label: t("v2.create.when.minutes", { n }) }))}
        />
      </div>
      <Toggle checked={d.weekly} onChange={(v) => set("weekly", v)} label={t("v2.create.when.weekly")} description={t("v2.create.when.weeklyHint")} />
    </div>
  );
}

function StepWhere({ d, set, setD, center }: StepProps & { setD: (fn: (s: Draft) => Draft) => void; center: { lat: number; lng: number; label: string } }) {
  const { t } = useTranslation("play");
  const [locating, setLocating] = useState(false);
  const [search, setSearch] = useState("");
  const places = usePlaces(center, search.trim() ? 200 : 50, search);
  const pick = (x: { id: string; name: string; location: { lat: number; lng: number } }) =>
    setD((s) => ({ ...s, placeId: x.id, pinName: x.name, pin: { lat: x.location.lat, lng: x.location.lng }, savePlace: false }));
  const useMine = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setD((s) => ({ ...s, pin: { lat: p.coords.latitude, lng: p.coords.longitude }, placeId: null }));
        setLocating(false);
      },
      () => setLocating(false),
      { timeout: 8000 },
    );
  };
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-semibold text-ink">{t("v2.create.where.title")}</h2>
      <div role="radiogroup" aria-label={t("v2.create.where.title")} className="grid gap-3 sm:grid-cols-2">
        <Choice selected={d.placeMode === "custom"} onClick={() => set("placeMode", "custom")} icon={<MapPin size={20} weight="duotone" />} title={t("v2.create.where.pin")} text={t("v2.create.where.pinText")} testId="where-pin" />
        <Choice selected={d.placeMode === "pitch"} onClick={() => set("placeMode", "pitch")} icon={<Storefront size={20} weight="duotone" />} title={t("v2.create.where.pitch")} text={t("v2.create.where.pitchText")} testId="where-pitch" />
      </div>
      {d.placeMode === "custom" ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="relative">
              <MagnifyingGlass aria-hidden size={18} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
              <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("v2.places.searchPlaceholder")} aria-label={t("v2.places.search")} className="ps-10" data-testid="place-search" />
            </div>
            {(places.data?.length ?? 0) > 0 ? (
              <ul className="flex gap-2 overflow-x-auto pb-1" aria-label={t("v2.places.nearby")}>
                {places.data!.slice(0, 12).map((x) => (
                  <li key={x.id} className="shrink-0">
                    <button
                      type="button"
                      aria-pressed={d.placeId === x.id}
                      onClick={() => pick(x)}
                      className={cx("flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm", d.placeId === x.id ? "border-ink bg-surface-2 font-semibold text-ink" : "border-line text-ink hover:border-line-strong")}
                      data-testid="place-choice"
                    >
                      <MapPin aria-hidden size={16} className="text-info" />
                      <span className="max-w-[14rem] truncate">{x.name}</span>
                      <span className="text-xs text-ink-muted">{t(`v2.places.kind.${x.kind}`)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              search.trim() && !places.isLoading && <p className="text-sm text-ink-muted">{t("v2.places.noMatches")}</p>
            )}
          </div>
          <div className="relative h-[300px] overflow-hidden rounded-md border border-line">
            <PlayMap
              center={d.pin ?? center}
              zoom={13}
              pins={[
                ...(places.data ?? []).filter((x) => x.id !== d.placeId).map((x) => ({ id: x.id, kind: "place" as const, lat: x.location.lat, lng: x.location.lng })),
                ...(d.pin ? [{ id: "drop", kind: "drop" as const, lat: d.pin.lat, lng: d.pin.lng }] : []),
              ]}
              onPinClick={(id) => {
                const x = places.data?.find((pl) => pl.id === id);
                if (x) pick(x);
              }}
              onMapClick={(p) => setD((s) => ({ ...s, pin: p, placeId: null }))}
              ariaLabel={t("v2.create.where.mapLabel")}
              className="h-full w-full"
            />
            <p className="pointer-events-none absolute start-3 top-3 rounded-md bg-surface/95 px-2.5 py-1.5 text-sm text-ink">{t("v2.create.where.tapHint")}</p>
          </div>
          <Button variant="ghost" size="sm" className="self-start" iconStart={<Crosshair size={18} />} loading={locating} onClick={useMine}>
            {t("v2.create.where.useLocation")}
          </Button>
          {d.placeId ? (
            <div className="flex min-h-12 items-center gap-3 rounded-md border border-line bg-surface-2 px-3" data-testid="picked-place">
              <MapPin aria-hidden size={20} className="text-info" />
              <span className="min-w-0 flex-1 truncate text-base font-semibold text-ink">{d.pinName}</span>
              <Button variant="ghost" size="sm" iconStart={<X size={16} />} onClick={() => setD((s) => ({ ...s, placeId: null }))}>
                {t("v2.places.clear")}
              </Button>
            </div>
          ) : (
            <>
              <Field label={t("v2.create.where.name")} hint={t("v2.create.where.nameHint")}>
                <Input value={d.pinName} onChange={(e) => set("pinName", e.target.value)} maxLength={80} placeholder={t("v2.create.where.namePlaceholder")} data-testid="place-name" />
              </Field>
              <Toggle checked={d.savePlace} onChange={(v) => set("savePlace", v)} label={t("v2.places.saveAsPlace")} description={t("v2.places.saveAsPlaceHint")} />
              {d.savePlace && (
                <Field label={t("v2.places.kindLabel")}>
                  <Select value={d.placeKind} onChange={(e) => set("placeKind", e.target.value as PlaceKind)}>
                    {PLACE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {t(`v2.places.kind.${k}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </>
          )}
        </div>
      ) : (
        <PitchPicker d={d} setD={setD} center={center} />
      )}
    </div>
  );
}

function PitchPicker({ d, setD, center }: { d: Draft; setD: (fn: (s: Draft) => Draft) => void; center: { lat: number; lng: number } }) {
  const { t } = useTranslation("play");
  const pitches = usePitches(center, 15, d.date);
  const avail = useAvailability(d.pitch?.id ?? null, d.date);
  const listed = (pitches.data ?? []).filter((p) => p.isClaimed);
  const fields = avail.data?.fields ?? [];
  const day = (f: (typeof fields)[number]) => f.days.find((x) => x.date === d.date)?.slots ?? [];
  const pickSlot = (fieldId: string, s: PublicSlot) =>
    setD((x) => ({ ...x, fieldId, time: s.localTime, duration: Math.round((Date.parse(s.endAt) - Date.parse(s.startAt)) / 60000) || x.duration, slotPrice: { minor: s.priceMinor, currency: s.currency } }));
  if (pitches.isLoading) return <Skeleton className="h-40 w-full" />;
  if (!listed.length) return <EmptyState text={t("v2.create.where.noPitches")} />;
  return (
    <div className="flex flex-col gap-4">
      <ul role="radiogroup" aria-label={t("v2.create.where.pitch")} className="flex flex-col gap-2">
        {listed.map((p) => (
          <li key={p.id}>
            <Choice
              selected={d.pitch?.id === p.id}
              onClick={() => setD((x) => ({ ...x, pitch: p, fieldId: null, slotPrice: null }))}
              icon={<Storefront size={20} weight="duotone" />}
              title={p.name}
              text={[p.addressText, t("v2.km", { n: p.distanceKm }), p.minPriceMinor !== null ? t("v2.create.where.from", { price: money(p.minPriceMinor, avail.data?.currency ?? currencyFor(p.location.lat, p.location.lng)) }) : ""].filter(Boolean).join(", ")}
            />
          </li>
        ))}
      </ul>
      {d.pitch && (
        <div className="flex flex-col gap-3" data-testid="slot-grid">
          <h3 className="text-base font-semibold text-ink">{t("v2.create.where.slots")}</h3>
          {avail.isLoading && <Skeleton className="h-24 w-full" />}
          {fields.map((f) => {
            const slots = day(f);
            return (
              <div key={f.field.id} className="flex flex-col gap-2">
                <p className="text-sm text-ink-muted">
                  {f.field.name} <span className="ms-1">{t(`format.${f.field.format}`)}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  {slots.length === 0 && <span className="text-sm text-ink-muted">{t("v2.create.where.noSlots")}</span>}
                  {slots.map((s) => {
                    const free = s.status === "free";
                    const on = d.fieldId === f.field.id && d.time === s.localTime;
                    return (
                      <button
                        key={s.startAt}
                        type="button"
                        disabled={!free}
                        aria-pressed={on}
                        onClick={() => pickSlot(f.field.id, s)}
                        className={cx(
                          "flex min-h-12 min-w-[84px] flex-col items-center justify-center rounded-md border px-2 py-1 transition-colors",
                          on ? "border-ink bg-ink text-bg" : free ? "border-line-strong/50 bg-surface hover:border-ink" : "cursor-not-allowed border-dashed border-line text-ink-muted/60 line-through",
                        )}
                      >
                        <span className="font-score text-lg font-semibold leading-none tabular-nums" dir="ltr">
                          {s.localTime}
                        </span>
                        <span className={cx("text-xs", on ? "text-bg/80" : "text-ink-muted")}>{money(s.priceMinor, s.currency)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <p className="text-sm text-ink-muted">
            {t("v2.create.where.bookHint")}{" "}
            <Link to="/play/pitches/$id" params={{ id: d.pitch.id }} className="font-medium text-brand underline underline-offset-4">
              {t("v2.create.where.openPitch")}
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}

function StepWho({ d, set, organized, center }: StepProps & { organized: { id: string; name: string }[]; center: { lat: number; lng: number } }) {
  const { t } = useTranslation("play");
  const others = useGroupsNearby(d.type === "vs_group" ? center : null, 25);
  const needGroup = d.type !== "open";
  const pickType = (v: GameType) => {
    set("type", v);
    if (v !== "open" && !d.groupId) set("groupId", organized[0]?.id ?? "new");
  };
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-semibold text-ink">{t("v2.create.who.title")}</h2>
      <div role="radiogroup" aria-label={t("v2.create.who.title")} className="flex flex-col gap-2">
        <Choice selected={d.type === "internal"} onClick={() => pickType("internal")} icon={<UsersThree size={20} weight="duotone" />} title={t("v2.type.internal.title")} text={t("v2.type.internal.text")} testId="who-internal" />
        <Choice selected={d.type === "open"} onClick={() => pickType("open")} icon={<MapPin size={20} weight="duotone" />} title={t("v2.type.open.title")} text={t("v2.type.open.text")} testId="who-open" />
        <Choice selected={d.type === "vs_group"} onClick={() => pickType("vs_group")} icon={<UsersThree size={20} weight="fill" />} title={t("v2.type.vs_group.title")} text={t("v2.type.vs_group.text")} testId="who-vs" />
      </div>
      {needGroup && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("v2.create.who.group")}>
            <Select value={d.groupId} onChange={(e) => set("groupId", e.target.value)} data-testid="who-group">
              {organized.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
              <option value="new">{t("v2.create.who.newGroup")}</option>
            </Select>
          </Field>
          {d.groupId === "new" && (
            <Field label={t("v2.group.name")} hint={t("v2.create.who.newGroupHint")}>
              <Input value={d.newGroupName} onChange={(e) => set("newGroupName", e.target.value)} maxLength={40} placeholder={t("v2.group.namePlaceholder")} data-testid="who-new-group" />
            </Field>
          )}
          {d.type === "vs_group" && (
            <Field label={t("v2.create.who.opponent")}>
              <Select value={d.opponentGroupId} onChange={(e) => set("opponentGroupId", e.target.value)}>
                <option value="">{t("v2.create.who.pickOpponent")}</option>
                {(others.data ?? [])
                  .filter((g) => g.id !== d.groupId && !g.myRole)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("v2.create.who.format")}>
          <Select
            value={d.format}
            onChange={(e) => {
              const f = e.target.value as GameFormat;
              set("format", f);
              set("maxPlayers", defaultMaxPlayers(f));
            }}
          >
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {f === "any" ? t("v2.format.any") : t(`format.${f}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink" id="max-label">
            {t("v2.create.who.max")}
          </span>
          <div className="flex items-center gap-2" role="group" aria-labelledby="max-label">
            <Button variant="secondary" aria-label={t("v2.create.who.less")} onClick={() => set("maxPlayers", Math.max(2, d.maxPlayers - 1))} className="!w-11 !px-0">
              <Minus size={18} weight="bold" />
            </Button>
            <output className="min-w-14 text-center font-score text-3xl font-bold tabular-nums text-ink" dir="ltr" aria-live="polite" data-testid="max-players">
              {d.maxPlayers}
            </output>
            <Button variant="secondary" aria-label={t("v2.create.who.more")} onClick={() => set("maxPlayers", Math.min(40, d.maxPlayers + 1))} className="!w-11 !px-0">
              <Plus size={18} weight="bold" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function StepDetails({ d, set, currency }: StepProps & { currency: string }) {
  const { t } = useTranslation("play");
  return (
    <div className="flex flex-col gap-5">
      <h2 className="text-xl font-semibold text-ink">{t("v2.create.details.title")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("v2.create.details.cost")} hint={t("v2.create.details.costHint")} optional={t("v2.optional")}>
          <div className="relative">
            <Input inputMode="decimal" value={d.cost} onChange={(e) => set("cost", e.target.value)} placeholder="0" dir="ltr" className="pe-16" data-testid="cost" />
            <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-sm font-medium text-ink-muted">{currency}</span>
          </div>
        </Field>
        <Field label={t("v2.create.details.gameTitle")} optional={t("v2.optional")}>
          <Input value={d.title} onChange={(e) => set("title", e.target.value)} maxLength={60} placeholder={t("v2.create.details.titlePlaceholder")} data-testid="game-title" />
        </Field>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-ink">{t("v2.create.details.level")}</span>
        <SegmentedControl
          label={t("v2.create.details.level")}
          value={d.level}
          onChange={(v) => set("level", v)}
          options={(["casual", "mixed", "competitive"] as const).map((l) => ({ value: l, label: t(`v2.level.${l}`) }))}
        />
      </div>
      <Field label={t("v2.create.details.note")} hint={t("v2.create.details.noteHint")} optional={t("v2.optional")}>
        <Textarea value={d.note} onChange={(e) => set("note", e.target.value)} maxLength={280} placeholder={t("v2.create.details.notePlaceholder")} />
      </Field>
      {d.slotPrice && <Badge tone="info">{t("v2.create.details.pitchPrice", { price: money(d.slotPrice.minor, d.slotPrice.currency) })}</Badge>}
    </div>
  );
}

function Success({ g, onOpen }: { g: GameDetail; onOpen: () => void }) {
  const { t } = useTranslation("play");
  const url = useMemo(() => `${window.location.origin}/play/games/${g.id}`, [g.id]);
  return (
    <div className="mx-auto w-full max-w-[640px] px-4 pb-24 pt-8 desk:pt-12" data-testid="create-success">
      <m.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}>
        <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{t("v2.create.successTitle")}</h1>
        <p className="mt-2 text-lg text-ink-muted">{t("v2.create.successText")}</p>
        <div className="mt-6 flex overflow-hidden rounded-lg border border-line bg-surface">
          <DateStub date={g.localDate} time={g.localTime} tz={g.timezone} size="lg" className="bg-surface-2" />
          <Perforation />
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 p-5">
            <p className="text-xl font-semibold text-ink">{g.title || g.place.name}</p>
            <p className="text-base text-ink-muted">{g.place.name}</p>
          </div>
        </div>
        <Card className="mt-5 p-5">
          <h2 className="mb-4 text-lg font-semibold text-ink">{t("v2.share.title")}</h2>
          <ShareBlock url={url} title={g.title || g.place.name} qrLabel={t("v2.share.qrGame")} />
        </Card>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button variant="primary" size="lg" onClick={onOpen} data-testid="open-game">
            {t("v2.create.openGame")}
          </Button>
          <Link to="/play" className={buttonClass({ variant: "ghost", size: "lg" })}>
            {t("v2.back.play")}
          </Link>
        </div>
      </m.div>
    </div>
  );
}
