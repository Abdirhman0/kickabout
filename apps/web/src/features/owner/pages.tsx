import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CaretLeft, CaretRight, ChartBar, CalendarBlank, Tray, Storefront } from "@phosphor-icons/react";
import {
  addDays, localDateOf, majorToMinor, minorToMajor, weekdayOf, AMENITIES, PAYMENT_METHODS, type CalendarCell, type OwnerPitchDTO,
} from "@pw/contracts";
import { Button, buttonClass, Chip, EmptyState, ErrorState, LoadingState, Panel, cx } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { weekInfo } from "../../lib/i18n.ts";
import { api, clock, dayLabel, money, untilText, usePlayMutation, usePlaySync, weekdayName, whenText } from "../play/api.ts";
import { Field, FieldTabs, Label, Modal, StatusChip, TeamCrest, amount, inputCls } from "../play/components.tsx";
import { PlayMap } from "../play/LazyMap.tsx";
import "../play/play.css";
import {
  GRID_HOURS, gridToRules, rulesToGrid, useAnalytics, useCalendar, useDeals, useOwnerPitch, useOwnerPitches, useRecurring, useRequests,
  useUnclaimed, type Grid,
} from "./api.ts";

const SECTIONS = ["calendar", "requests", "fields", "pricing", "deals", "recurring", "analytics", "profile"] as const;
type SectionKey = (typeof SECTIONS)[number];

function OwnerGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation("owner");
  const { data: me, isLoading } = useMe();
  usePlaySync();
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (!me) return <div className="p-6"><EmptyState text={t("gate.login")} action={<Link to="/auth/login" search={{ next: "/owner" }}><Button variant="primary">{t("common:account.login")}</Button></Link>} /></div>;
  if (me.role !== "owner" && me.role !== "admin") return <div className="p-6"><EmptyState text={t("gate.ownersOnly")} /></div>;
  return <>{children}</>;
}

function Header({ title, sub, action, nav }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; nav?: ReactNode }) {
  return (
    <header className="mx-auto w-full max-w-6xl px-4 pt-5 md:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold text-ink md:text-3xl">{title}</h1>
          {sub && <div className="mt-1 text-sm text-ink-muted">{sub}</div>}
        </div>
        {action}
      </div>
      {nav}
    </header>
  );
}

function Box({ title, action, children, className }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Panel className={cx("rounded-2xl p-4 md:p-5", className)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </Panel>
  );
}

// ── home ────────────────────────────────────────────────────────────────────
export function OwnerHomePage() {
  return (
    <OwnerGate>
      <OwnerHome />
    </OwnerGate>
  );
}
function OwnerHome() {
  const { t } = useTranslation("owner");
  const navigate = useNavigate();
  const { data: list, isLoading, error, refetch } = useOwnerPitches();
  const unclaimed = useUnclaimed();
  const [create, setCreate] = useState(false);
  const claim = usePlayMutation((id: string) => api.post(`/owner/pitches/${id}/claim`), { onSuccess: (_r, id) => void navigate({ to: "/owner/pitches/$id/$section", params: { id, section: "profile" } }) });
  return (
    <div>
      <Header title={t("title")} sub={t("home.sub")} action={<Button variant="primary" onClick={() => setCreate(true)}>{t("home.create")}</Button>} />
      <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-10 md:px-6 xl:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-4">
          {list && list.length > 0 && (
            <div className="grid grid-cols-3 gap-3" data-testid="owner-summary">
              <Kpi label={t("home.kpiPitches")} value={list.length} />
              <Kpi label={t("home.kpiFields")} value={list.reduce((n, p) => n + p.fields.filter((f) => f.active).length, 0)} />
              <Kpi label={t("home.kpiPending")} value={list.reduce((n, p) => n + p.pendingRequests, 0)} />
            </div>
          )}
          {isLoading && <LoadingState label={t("common:state.loading")} />}
          {error && <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void refetch()} />}
          {list?.length === 0 && <EmptyState text={t("home.empty")} action={<Button variant="primary" onClick={() => setCreate(true)}>{t("home.create")}</Button>} />}
          {(list ?? []).map((p) => (
            <Panel key={p.id} className="flex flex-col gap-4 rounded-2xl p-4 md:flex-row md:items-center md:p-5" as="article">
              <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
                <Storefront size={26} weight="duotone" />
              </span>
              <div className="min-w-0 flex-1">
                <Link to="/owner/pitches/$id/$section" params={{ id: p.id, section: "calendar" }} className="text-lg font-semibold text-ink hover:underline">{p.name}</Link>
                <div className="text-sm text-ink-muted">{p.areaLabel} · {t("home.fields", { count: p.fields.filter((f) => f.active).length })} · <span dir="ltr">{p.currency}</span></div>
              </div>
              {p.pendingRequests > 0 ? (
                <Link to="/owner/pitches/$id/$section" params={{ id: p.id, section: "requests" }} className="self-start md:self-center">
                  <Chip tone="warn"><Tray size={14} aria-hidden />{t("home.pending", { count: p.pendingRequests })}</Chip>
                </Link>
              ) : <Chip className="self-start md:self-center">{t("home.noPending")}</Chip>}
              <div className="flex flex-wrap gap-2">
                {([["calendar", CalendarBlank], ["requests", Tray], ["analytics", ChartBar]] as const).map(([sec, Icon]) => (
                  <Link key={sec} to="/owner/pitches/$id/$section" params={{ id: p.id, section: sec }} className={buttonClass({ variant: "secondary", size: "sm" })}>
                    <Icon size={16} aria-hidden />
                    {t(`sections.${sec}`)}
                  </Link>
                ))}
              </div>
            </Panel>
          ))}
        </div>
        <Box title={t("home.unclaimed")}>
          <p className="text-[12px] text-text-lo mb-3">{t("home.unclaimedHint")}</p>
          <ul className="flex flex-col gap-2">
            {(unclaimed.data ?? []).map((u) => (
              <li key={u.id} className="flex items-center gap-2 text-[13px]">
                <div className="flex-1 min-w-0"><div className="truncate">{u.name}</div><div className="text-text-lo truncate">{u.areaLabel}</div></div>
                <Button size="sm" onClick={() => claim.mutate(u.id)} disabled={claim.isPending}>{t("home.claim")}</Button>
              </li>
            ))}
            {unclaimed.data?.length === 0 && <li className="text-[13px] text-text-lo">{t("home.noUnclaimed")}</li>}
          </ul>
        </Box>
      </div>
      <Modal open={create} onOpenChange={setCreate} title={t("home.create")} wide>
        <ProfileForm onDone={(id) => { setCreate(false); void navigate({ to: "/owner/pitches/$id/$section", params: { id, section: "fields" } }); }} />
      </Modal>
    </div>
  );
}

// ── pitch shell ─────────────────────────────────────────────────────────────
export function OwnerPitchPage() {
  return (
    <OwnerGate>
      <OwnerPitch />
    </OwnerGate>
  );
}
function OwnerPitch() {
  const { t } = useTranslation("owner");
  const { id, section } = useParams({ strict: false }) as { id: string; section: string };
  const { data: p, isLoading, error, refetch } = useOwnerPitch(id);
  const s = (SECTIONS as readonly string[]).includes(section) ? (section as SectionKey) : "calendar";
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (error || !p) return <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void refetch()} />;
  const nav = (
    <nav aria-label={t("sections.label")} className="-mx-4 overflow-x-auto border-b border-line px-4 md:-mx-6 md:px-6 [scrollbar-width:none]">
      <ul className="flex min-w-max gap-1">
        {SECTIONS.map((k) => (
          <li key={k}>
            <Link
              to="/owner/pitches/$id/$section"
              params={{ id, section: k }}
              aria-current={k === s ? "page" : undefined}
              className={cx(
                "relative flex min-h-11 items-center gap-1.5 px-3 text-sm font-medium transition-colors",
                k === s ? "text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-brand" : "text-ink-muted hover:text-ink",
              )}
            >
              {t(`sections.${k}`)}
              {k === "requests" && p.pendingRequests > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-warning-fill px-1 text-[11px] font-bold text-warning-fill-ink" dir="ltr">{p.pendingRequests}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
  return (
    <div>
      <div className="mx-auto w-full max-w-6xl px-4 pt-4 md:px-6">
        <Link to="/owner" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
          <ArrowLeft aria-hidden size={16} className="rtl:rotate-180" />
          {t("title")}
        </Link>
      </div>
      <Header title={p.name} sub={`${p.areaLabel} · ${p.timezone} · ${p.currency}`} nav={nav} />
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
        {s === "calendar" && <Calendar p={p} />}
        {s === "requests" && <Requests p={p} />}
        {s === "fields" && <Fields p={p} />}
        {s === "pricing" && <Pricing p={p} />}
        {s === "deals" && <Deals p={p} />}
        {s === "recurring" && <Recurring p={p} />}
        {s === "analytics" && <Analytics p={p} />}
        {s === "profile" && <Panel className="max-w-[900px] rounded-2xl p-4 md:p-5"><ProfileForm pitch={p} /></Panel>}
      </div>
    </div>
  );
}

function useFieldSel(p: OwnerPitchDTO) {
  const active = p.fields.filter((f) => f.active);
  const [fieldId, setFieldId] = useState(active[0]?.id ?? "");
  useEffect(() => {
    if (!active.some((f) => f.id === fieldId) && active[0]) setFieldId(active[0].id);
  }, [active, fieldId]);
  return { active, fieldId, setFieldId };
}

// ── calendar (week view per field, drag to block) ───────────────────────────
const CELL_STYLE: Record<CalendarCell["kind"], string> = {
  free: "border border-line text-text-lo",
  requested: "border border-warn/50 text-warn slot-striped",
  confirmed: "bg-turf-deep border border-turf-deep text-text-hi",
  block: "slot-hatched border border-line text-text-md",
  recurring: "border border-info text-info slot-dotted",
};

function weekStart(today: string): string {
  const { firstDay } = weekInfo();
  const back = (weekdayOf(today) - firstDay + 7) % 7;
  return addDays(today, -back);
}

function Calendar({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const today = localDateOf(Date.now(), p.timezone);
  const [from, setFrom] = useState(() => weekStart(today));
  const { active, fieldId, setFieldId } = useFieldSel(p);
  const cal = useCalendar(p.id, from, 7);
  const [drag, setDrag] = useState<{ date: string; a: number; b: number } | null>(null);
  const [pending, setPending] = useState<{ startAt: string; endAt: string } | null>(null);
  const [reason, setReason] = useState("phone_booking");
  const [note, setNote] = useState("");
  const [blockSel, setBlockSel] = useState<CalendarCell | null>(null);
  const { weekend } = weekInfo();
  const f = cal.data?.fields.find((x) => x.field.id === fieldId);
  const createBlock = usePlayMutation(() => api.post(`/owner/fields/${fieldId}/blocks`, { ...pending!, reason, note: note || null }), { onSuccess: () => { setPending(null); setNote(""); } });
  const removeBlock = usePlayMutation((blockId: string) => api.del(`/owner/fields/${fieldId}/blocks/${blockId}`), { onSuccess: () => setBlockSel(null) });
  const times = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of f?.days ?? []) for (const c of d.cells) {
      const h = Number(c.localTime.slice(0, 2));
      m.set(c.localTime, h * 60 + Number(c.localTime.slice(3)) + (h < 6 ? 1440 : 0));
    }
    return [...m.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  }, [f]);

  const finishDrag = () => {
    if (!drag || !f) return setDrag(null);
    const day = f.days.find((d) => d.date === drag.date);
    const lo = Math.min(drag.a, drag.b);
    const hi = Math.max(drag.a, drag.b);
    const cells = times.slice(lo, hi + 1).map((tm) => day?.cells.find((c) => c.localTime === tm)).filter((c): c is CalendarCell => !!c);
    setDrag(null);
    if (!cells.length || cells.some((c) => c.kind !== "free" || c.past)) return;
    setPending({ startAt: cells[0]!.startAt, endAt: cells.at(-1)!.endAt });
  };

  return (
    <div className="flex flex-col gap-4" onMouseUp={finishDrag} onMouseLeave={() => setDrag(null)}>
      <div className="flex flex-wrap items-center gap-3">
        <FieldTabs fields={active} value={fieldId} onChange={setFieldId} />
        <div className="ms-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" aria-label={t("calendar.prev")} onClick={() => setFrom(addDays(from, -7))}><CaretLeft size={16} strokeWidth={1.5} className="rtl:rotate-180" /></Button>
          <Button size="sm" onClick={() => setFrom(weekStart(today))}>{t("calendar.thisWeek")}</Button>
          <Button size="sm" variant="ghost" aria-label={t("calendar.next")} onClick={() => setFrom(addDays(from, 7))}><CaretRight size={16} strokeWidth={1.5} className="rtl:rotate-180" /></Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-[12px] text-text-md">
        {(["free", "requested", "confirmed", "block", "recurring"] as const).map((k) => (
          <span key={k} className="flex items-center gap-1.5"><span className={cx("inline-block w-5 h-3 rounded-sm", CELL_STYLE[k])} />{t(`calendar.kind.${k}`)}</span>
        ))}
        <span className="text-text-lo">{t("calendar.dragHint")}</span>
      </div>
      {cal.isLoading && <LoadingState label={t("common:state.loading")} />}
      {f && (
        <div className="overflow-x-auto select-none" data-testid="owner-calendar">
          <table className="border-separate border-spacing-1 text-[12px] w-full">
            <thead>
              <tr>
                <th className="w-12" />
                {f.days.map((d) => (
                  <th key={d.date} scope="col" className={cx("font-medium px-1 pb-1 text-center whitespace-nowrap", d.date === today ? "text-turf" : weekend.includes(d.weekday) ? "text-text-hi" : "text-text-md")}>
                    {dayLabel(d.date)}
                    {weekend.includes(d.weekday) && <div className="h-[2px] mt-1 bg-line" aria-hidden />}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {times.map((tm, ti) => (
                <tr key={tm}>
                  <th scope="row" className="font-mono text-text-lo pe-1 text-end" dir="ltr">{tm}</th>
                  {f.days.map((d) => {
                    const c = d.cells.find((x) => x.localTime === tm);
                    if (!c) return <td key={d.date} className={cx(weekend.includes(d.weekday) && "bg-bg-1")} />;
                    const inDrag = drag && drag.date === d.date && ti >= Math.min(drag.a, drag.b) && ti <= Math.max(drag.a, drag.b);
                    return (
                      <td key={d.date} className={cx(weekend.includes(d.weekday) && "bg-bg-1")}>
                        <div
                          role="gridcell"
                          data-kind={c.kind}
                          data-start={c.startAt}
                          data-past={c.past ? "true" : undefined}
                          aria-label={`${dayLabel(d.date)} ${tm} ${t(`calendar.kind.${c.kind}`)}${c.label ? ` · ${c.label}` : ""}`}
                          title={c.label ?? undefined}
                          onMouseDown={(e) => { if (c.kind === "free" && !c.past) { e.preventDefault(); setDrag({ date: d.date, a: ti, b: ti }); } }}
                          onMouseEnter={() => drag && drag.date === d.date && setDrag({ ...drag, b: ti })}
                          onClick={() => c.kind === "block" && setBlockSel(c)}
                          className={cx("h-9 min-w-[92px] rounded-sm px-1.5 flex flex-col justify-center leading-tight overflow-hidden", CELL_STYLE[c.kind], c.past && "opacity-40", inDrag && "!border-turf bg-turf/20", c.kind === "free" && !c.past && "cursor-crosshair hover:border-text-lo", c.kind === "block" && "cursor-pointer")}
                        >
                          {c.kind === "free" ? (
                            <span className="font-mono" dir="ltr">{amount(c.priceMinor, p.currency)}{c.dealPct ? <span className="text-goal"> −{c.dealPct}%</span> : null}</span>
                          ) : (
                            <span className="truncate" dir="auto">{c.label ?? t(`calendar.kind.${c.kind}`)}</span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {times.length === 0 && <EmptyState text={t("calendar.noSchedule")} action={<Link to="/owner/pitches/$id/$section" params={{ id: p.id, section: "pricing" }}><Button size="sm">{t("sections.pricing")}</Button></Link>} />}
        </div>
      )}
      <Modal open={!!pending} onOpenChange={(o) => !o && setPending(null)} title={t("calendar.newBlock")}>
        {pending && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); createBlock.mutate(undefined); }}>
            <p className="text-[13px]">{whenText(pending.startAt, p.timezone)} – <span className="font-mono" dir="ltr">{clock(pending.endAt, p.timezone)}</span></p>
            <Field label={t("calendar.reason")}>
              <select className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)}>
                {["phone_booking", "maintenance", "private_event", "other"].map((r) => <option key={r} value={r}>{t(`calendar.reasons.${r}`)}</option>)}
              </select>
            </Field>
            <Field label={t("calendar.note")}><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
            <Button variant="primary" type="submit" disabled={createBlock.isPending} data-testid="create-block">{t("calendar.createBlock")}</Button>
          </form>
        )}
      </Modal>
      <Modal open={!!blockSel} onOpenChange={(o) => !o && setBlockSel(null)} title={t("calendar.kind.block")}>
        {blockSel && (
          <div className="flex flex-col gap-3">
            <p className="text-[13px]">{whenText(blockSel.startAt, p.timezone)}{blockSel.label ? ` · ${blockSel.label}` : ""}</p>
            <Button variant="danger" onClick={() => blockSel.refId && removeBlock.mutate(blockSel.refId)}>{t("calendar.removeBlock")}</Button>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ── requests inbox ──────────────────────────────────────────────────────────
function Requests({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const [status, setStatus] = useState("requested");
  const { data, isLoading } = useRequests(p.id, status);
  const act = usePlayMutation((v: { id: string; action: string }) => api.patch(`/owner/reservations/${v.id}`, { action: v.action }));
  return (
    <div className="flex flex-col gap-4 max-w-[1000px]">
      <div role="tablist" className="flex gap-1">
        {["requested", "confirmed", "completed", "declined", "expired"].map((s) => (
          <button key={s} type="button" role="tab" aria-selected={status === s} onClick={() => setStatus(s)} className={cx("h-8 px-3 rounded-sm border text-[13px]", status === s ? "border-turf text-text-hi" : "border-line text-text-md")}>
            {t(`play:status.${s}`)}
          </button>
        ))}
      </div>
      {isLoading && <LoadingState label={t("common:state.loading")} />}
      {data?.length === 0 && <EmptyState text={t("requests.empty")} />}
      <ul className="flex flex-col gap-3" data-testid="requests-inbox">
        {(data ?? []).map((r) => {
          const started = Date.parse(r.startAt) <= Date.now();
          return (
            <li key={r.id} className="border border-line rounded-md p-3 flex items-center gap-4" data-testid="request-row">
              {r.team ? <TeamCrest team={r.team} size={36} /> : <span className="size-9" />}
              <div className="flex-1 min-w-0 text-[13px]">
                <div className="text-[14px] text-text-hi truncate">{r.team?.name ?? r.requester?.displayName ?? "—"}</div>
                <div className="text-text-md">{whenText(r.startAt, r.pitch.timezone)} · {r.field.name} · <span className="font-mono" dir="ltr">{r.field.format}</span></div>
                <div className="text-text-md">{t("requests.requester")}: <bdi>{r.requester?.displayName ?? "—"}</bdi>{r.matchId && <> · {t("requests.match")}</>}</div>
                {r.contactNote && <div className="text-text-lo truncate" dir="auto">“{r.contactNote}”</div>}
              </div>
              <div className="text-end text-[13px] shrink-0">
                <div className="text-text-hi">{money(r.priceMinor, r.currency)}</div>
                {r.status === "requested" ? <div className="text-warn">{t("requests.expires", { when: untilText(r.expiresAt) })}</div> : <StatusChip status={r.status} />}
              </div>
              <div className="flex gap-1">
                {r.status === "requested" && (
                  <>
                    <Button size="sm" variant="primary" disabled={act.isPending} onClick={() => act.mutate({ id: r.id, action: "confirm" })} data-testid="confirm-request">{t("requests.confirm")}</Button>
                    <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ id: r.id, action: "decline" })}>{t("requests.decline")}</Button>
                  </>
                )}
                {r.status === "confirmed" && started && (
                  <>
                    <Button size="sm" onClick={() => act.mutate({ id: r.id, action: "complete" })}>{t("requests.complete")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: r.id, action: "no_show" })}>{t("requests.noShow")}</Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ── fields ──────────────────────────────────────────────────────────────────
function Fields({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const [f, setF] = useState({ name: "", format: "F5", surface: "artificial", indoor: false });
  const add = usePlayMutation(() => api.post("/owner/fields", { ...f, pitchId: p.id }), { onSuccess: () => setF({ ...f, name: "" }) });
  const toggle = usePlayMutation((v: { id: string; active: boolean }) => api.patch(`/owner/fields/${v.id}`, { active: v.active }));
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px] max-w-[1000px]">
      <Box title={t("sections.fields")}>
        <ul className="divide-y divide-line">
          {p.fields.map((x) => (
            <li key={x.id} className="flex items-center gap-3 py-2 text-[13px]">
              <span className="flex-1">{x.name}</span>
              <span className="font-mono" dir="ltr">{x.format}</span>
              <span className="text-text-md w-28">{t(`play:surface.${x.surface}`)}</span>
              <span className="text-text-md w-20">{t("fields.rules", { count: x.rules.length })}</span>
              {x.active ? <Chip tone="turf">{t("fields.active")}</Chip> : <Chip>{t("fields.inactive")}</Chip>}
              <Button size="sm" variant="ghost" onClick={() => toggle.mutate({ id: x.id, active: !x.active })}>{x.active ? t("fields.deactivate") : t("fields.activate")}</Button>
            </li>
          ))}
        </ul>
      </Box>
      <Box title={t("fields.add")}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
          <Field label={t("fields.name")}><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={40} /></Field>
          <Field label={t("fields.format")}>
            <select className={inputCls} value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })}>{["F5", "F6", "F7", "F8", "F11"].map((x) => <option key={x} value={x}>{t(`play:format.${x}`)}</option>)}</select>
          </Field>
          <Field label={t("fields.surface")}>
            <select className={inputCls} value={f.surface} onChange={(e) => setF({ ...f, surface: e.target.value, indoor: e.target.value === "indoor_hard" })}>{["artificial", "grass", "indoor_hard"].map((x) => <option key={x} value={x}>{t(`play:surface.${x}`)}</option>)}</select>
          </Field>
          <Button variant="primary" type="submit" disabled={add.isPending}>{t("fields.add")}</Button>
        </form>
      </Box>
    </div>
  );
}

// ── pricing grid (weekday × hour) ───────────────────────────────────────────
function Pricing({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const { active, fieldId, setFieldId } = useFieldSel(p);
  const field = p.fields.find((f) => f.id === fieldId);
  const [grid, setGrid] = useState<Grid>(() => rulesToGrid(field?.rules ?? []));
  const [slotMinutes, setSlotMinutes] = useState(field?.rules[0]?.slotMinutes ?? 60);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [price, setPrice] = useState("");
  const [peak, setPeak] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (dirty) return;
    setGrid(rulesToGrid(field?.rules ?? []));
    setSlotMinutes(field?.rules[0]?.slotMinutes ?? 60);
  }, [field, dirty]);
  const { firstDay, weekend } = weekInfo();
  const days = Array.from({ length: 7 }, (_, i) => (firstDay + i) % 7);
  const save = usePlayMutation(() => api.put(`/owner/fields/${fieldId}/rules`, { rules: gridToRules(grid, slotMinutes) }), { onSuccess: () => setDirty(false) });
  const key = (d: number, h: number) => `${d}:${h}`;
  const apply = (open: boolean) => {
    const minor = majorToMinor(Number(price || "0"), p.currency);
    const g = grid.map((row) => row.map((c) => ({ ...c })));
    for (const k of sel) {
      const [d, h] = k.split(":").map(Number) as [number, number];
      g[d]![h] = open ? { open: true, priceMinor: minor, peak } : { open: false, priceMinor: 0, peak: false };
    }
    setGrid(g);
    setSel(new Set());
    setDirty(true);
  };
  const toggleSel = (d: number, h: number) => setSel((s) => { const n = new Set(s); if (n.has(key(d, h))) n.delete(key(d, h)); else n.add(key(d, h)); return n; });
  return (
    <div className="flex flex-col gap-4" onMouseUp={() => setDragging(false)}>
      <div className="flex flex-wrap items-center gap-3">
        <FieldTabs fields={active} value={fieldId} onChange={(id) => { setFieldId(id); setDirty(false); setSel(new Set()); }} />
        <label className="flex items-center gap-2 text-[13px] text-text-md ms-auto">
          {t("pricing.slotLength")}
          <select className={inputCls} value={slotMinutes} onChange={(e) => { setSlotMinutes(Number(e.target.value)); setDirty(true); }}>
            <option value={60}>{t("pricing.minutes", { n: 60 })}</option>
            <option value={90}>{t("pricing.minutes", { n: 90 })}</option>
          </select>
        </label>
        <Button variant="primary" disabled={!dirty || save.isPending} onClick={() => save.mutate(undefined)} data-testid="save-pricing">{t("pricing.save")}</Button>
      </div>
      <Panel className="p-3 flex flex-wrap items-end gap-3" as="div">
        <span className="text-[13px] text-text-md">{t("pricing.selected", { count: sel.size })}</span>
        <Field label={t("pricing.price", { currency: p.currency })}><input className={cx(inputCls, "w-32 font-mono")} type="number" min={0} step={1 / 10 ** (p.currency === "KWD" ? 3 : 2)} value={price} onChange={(e) => setPrice(e.target.value)} dir="ltr" /></Field>
        <label className="flex items-center gap-2 text-[13px] text-text-md h-9"><input type="checkbox" checked={peak} onChange={(e) => setPeak(e.target.checked)} className="accent-[var(--turf)]" />{t("pricing.peak")}</label>
        <Button size="md" disabled={!sel.size || price === ""} onClick={() => apply(true)}>{t("pricing.applyOpen")}</Button>
        <Button size="md" variant="ghost" disabled={!sel.size} onClick={() => apply(false)}>{t("pricing.close")}</Button>
        <span className="text-[12px] text-text-lo">{t("pricing.hint")}</span>
      </Panel>
      <div className="overflow-x-auto select-none">
        <table className="border-separate border-spacing-[2px] text-[11px]" data-testid="pricing-grid">
          <thead>
            <tr>
              <th />
              {GRID_HOURS.map((h) => <th key={h} scope="col" className="font-mono font-normal text-text-lo w-12" dir="ltr">{String(h % 24).padStart(2, "0")}</th>)}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d}>
                <th scope="row" className={cx("text-start pe-2 font-medium whitespace-nowrap", weekend.includes(d) ? "text-text-hi" : "text-text-md")}>{weekdayName(d)}</th>
                {GRID_HOURS.map((_, hi) => {
                  const c = grid[d]![hi]!;
                  const isSel = sel.has(key(d, hi));
                  return (
                    <td key={hi}>
                      <button
                        type="button"
                        aria-pressed={isSel}
                        aria-label={`${weekdayName(d, "long")} ${String((hi + 6) % 24).padStart(2, "0")}:00 ${c.open ? amount(c.priceMinor, p.currency) : t("pricing.closed")}`}
                        onMouseDown={() => { setDragging(true); toggleSel(d, hi); }}
                        onMouseEnter={() => dragging && !isSel && toggleSel(d, hi)}
                        onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), toggleSel(d, hi))}
                        className={cx(
                          "h-8 w-12 rounded-sm border font-mono leading-none",
                          isSel ? "border-turf bg-turf/25 text-text-hi" : c.open ? (c.peak ? "border-warn/50 text-text-hi bg-bg-2" : "border-line text-text-md bg-bg-2") : "border-line/50 text-text-lo",
                        )}
                        dir="ltr"
                      >
                        {c.open ? Number(minorToMajor(c.priceMinor, p.currency).toFixed(1)) : ""}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-4 text-[12px] text-text-md">
        <span className="flex items-center gap-1.5"><span className="inline-block w-5 h-3 rounded-sm border border-line bg-bg-2" />{t("pricing.offPeak")}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-5 h-3 rounded-sm border border-warn/50 bg-bg-2" />{t("pricing.peak")}</span>
      </div>
    </div>
  );
}

// ── deals ("fill empty slots" in the next 48 h) ─────────────────────────────
function Deals({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const today = localDateOf(Date.now(), p.timezone);
  const cal = useCalendar(p.id, today, 3);
  const deals = useDeals(p.id);
  const [sel, setSel] = useState<Map<string, { fieldId: string; startAt: string; endAt: string }>>(new Map());
  const [pct, setPct] = useState(20);
  const horizon = Date.now() + 48 * 3600e3;
  const create = usePlayMutation(() => api.post("/owner/deals", { discountPct: pct, items: [...sel.values()] }), { onSuccess: () => setSel(new Map()) });
  const remove = usePlayMutation((id: string) => api.del(`/owner/deals/${id}`));
  const fieldName = (id: string) => p.fields.find((f) => f.id === id)?.name ?? "";
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <Box title={t("deals.fill")} action={
        <div className="flex items-center gap-2">
          <label className="text-[13px] text-text-md flex items-center gap-2">{t("deals.discount")}
            <select className={inputCls} value={pct} onChange={(e) => setPct(Number(e.target.value))}>{[10, 15, 20, 25, 30, 40, 50].map((x) => <option key={x} value={x}>{x}%</option>)}</select>
          </label>
          <Button variant="primary" size="sm" disabled={!sel.size || create.isPending} onClick={() => create.mutate(undefined)}>{t("deals.apply", { count: sel.size })}</Button>
        </div>
      }>
        <p className="text-[12px] text-text-lo mb-3">{t("deals.hint")}</p>
        {cal.isLoading && <LoadingState label={t("common:state.loading")} />}
        <div className="flex flex-col gap-4">
          {(cal.data?.fields ?? []).map((f) => {
            const free = f.days.flatMap((d) => d.cells).filter((c) => c.kind === "free" && !c.past && Date.parse(c.startAt) < horizon);
            return (
              <div key={f.field.id}>
                <Label>{f.field.name}</Label>
                {free.length === 0 ? <p className="text-[12px] text-text-lo">{t("deals.noFree")}</p> : (
                  <div className="flex flex-wrap gap-1.5">
                    {free.map((c) => {
                      const k = `${f.field.id}|${c.startAt}`;
                      const on = sel.has(k);
                      return (
                        <button key={k} type="button" aria-pressed={on} onClick={() => setSel((s) => { const n = new Map(s); if (on) n.delete(k); else n.set(k, { fieldId: f.field.id, startAt: c.startAt, endAt: c.endAt }); return n; })}
                          className={cx("h-9 px-2 rounded-sm border text-[12px] text-start leading-tight", on ? "border-turf bg-turf/20 text-text-hi" : "border-line text-text-md hover:border-text-lo")}>
                          <div>{dayLabel(c.localDate, { weekday: "short" })} <span className="font-mono" dir="ltr">{c.localTime}</span></div>
                          <div className="font-mono" dir="ltr">{amount(c.priceMinor, p.currency)}{c.dealPct ? <span className="text-goal"> −{c.dealPct}%</span> : null}</div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Box>
      <Box title={t("deals.active")}>
        {deals.data?.length === 0 && <p className="text-[13px] text-text-lo">{t("deals.none")}</p>}
        <ul className="divide-y divide-line">
          {(deals.data ?? []).map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-2 text-[13px]">
              <Chip tone="goal">−{d.discountPct}%</Chip>
              <span className="flex-1">{fieldName(d.fieldId)} · {whenText(d.startAt, p.timezone)}–<span className="font-mono" dir="ltr">{clock(d.endAt, p.timezone)}</span></span>
              <Button size="sm" variant="ghost" onClick={() => remove.mutate(d.id)}>{t("deals.remove")}</Button>
            </li>
          ))}
        </ul>
      </Box>
    </div>
  );
}

// ── recurring bookings ──────────────────────────────────────────────────────
function Recurring({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const list = useRecurring(p.id);
  const today = localDateOf(Date.now(), p.timezone);
  const [f, setF] = useState({ fieldId: p.fields[0]?.id ?? "", weekday: 2, startTime: "21:00", durationMin: 60, label: "", contactNote: "", fromDate: today });
  const add = usePlayMutation(() => api.post("/owner/recurring", { ...f, contactNote: f.contactNote || null }), { onSuccess: () => setF({ ...f, label: "", contactNote: "" }) });
  const setStatus = usePlayMutation((v: { id: string; status: string }) => api.patch(`/owner/recurring/${v.id}`, { status: v.status }));
  const remove = usePlayMutation((id: string) => api.del(`/owner/recurring/${id}`));
  const fieldName = (id: string) => p.fields.find((x) => x.id === id)?.name ?? "";
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px] max-w-[1100px]">
      <Box title={t("sections.recurring")}>
        {list.data?.length === 0 && <p className="text-[13px] text-text-lo">{t("recurring.none")}</p>}
        <ul className="divide-y divide-line">
          {(list.data ?? []).map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2 text-[13px]">
              <div className="flex-1 min-w-0">
                <div className="truncate" dir="auto">{r.label}</div>
                <div className="text-text-md">{t("recurring.every", { day: weekdayName(r.weekday, "long") })} · <span className="font-mono" dir="ltr">{r.startTime}</span> · {t("pricing.minutes", { n: r.durationMin })} · {fieldName(r.fieldId)}</div>
              </div>
              <StatusChip status={r.status === "active" ? "confirmed" : "closed"} />
              <Button size="sm" variant="ghost" onClick={() => setStatus.mutate({ id: r.id, status: r.status === "active" ? "paused" : "active" })}>{r.status === "active" ? t("recurring.pause") : t("recurring.resume")}</Button>
              <Button size="sm" variant="ghost" onClick={() => remove.mutate(r.id)}>{t("recurring.remove")}</Button>
            </li>
          ))}
        </ul>
      </Box>
      <Box title={t("recurring.add")}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
          <Field label={t("recurring.label")}><input className={inputCls} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} required maxLength={80} placeholder={t("recurring.placeholder")} /></Field>
          <Field label={t("fields.name")}><select className={inputCls} value={f.fieldId} onChange={(e) => setF({ ...f, fieldId: e.target.value })}>{p.fields.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label={t("recurring.weekday")}><select className={inputCls} value={f.weekday} onChange={(e) => setF({ ...f, weekday: Number(e.target.value) })}>{[0, 1, 2, 3, 4, 5, 6].map((d) => <option key={d} value={d}>{weekdayName(d)}</option>)}</select></Field>
            <Field label={t("recurring.start")}><input type="time" className={inputCls} value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} dir="ltr" /></Field>
            <Field label={t("recurring.duration")}><select className={inputCls} value={f.durationMin} onChange={(e) => setF({ ...f, durationMin: Number(e.target.value) })}>{[60, 90, 120].map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
          </div>
          <Field label={t("recurring.contact")}><input className={inputCls} value={f.contactNote} onChange={(e) => setF({ ...f, contactNote: e.target.value })} maxLength={200} /></Field>
          <Field label={t("recurring.from")}><input type="date" className={inputCls} value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value })} dir="ltr" /></Field>
          <Button variant="primary" type="submit" disabled={add.isPending || !f.fieldId}>{t("recurring.add")}</Button>
        </form>
      </Box>
    </div>
  );
}

// ── analytics ───────────────────────────────────────────────────────────────
function Kpi({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <Panel className="rounded-2xl p-4" as="div">
      <div className="text-xs font-medium text-ink-muted">{label}</div>
      <div className="mt-1 font-display text-3xl font-bold tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-muted">{hint}</div>}
    </Panel>
  );
}

function Analytics({ p }: { p: OwnerPitchDTO }) {
  const { t } = useTranslation("owner");
  const { data: a, isLoading } = useAnalytics(p.id);
  const { firstDay, weekend } = weekInfo();
  if (isLoading || !a) return <LoadingState label={t("common:state.loading")} />;
  const hours = [...new Set(a.occupancy.map((c) => c.hour))].sort((x, y) => ((x + 18) % 24) - ((y + 18) % 24));
  const days = Array.from({ length: 7 }, (_, i) => (firstDay + i) % 7);
  const pctFmt = (n: number) => new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(n);
  const maxDay = Math.max(1, ...a.missedDemand.byDay.map((d) => d.count));
  return (
    <div className="flex flex-col gap-6" data-testid="owner-analytics">
      <p className="text-[12px] text-text-lo">{t("analytics.range", { from: dayLabel(a.from), to: dayLabel(a.to) })}</p>
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <Kpi label={t("analytics.occupancy")} value={<span dir="ltr">{pctFmt(a.overallOccupancyPct / 100)}</span>} />
        <Kpi label={t("analytics.revenue")} value={money(a.revenueMinor, a.currency)} hint={t("analytics.revenueHint", { count: a.confirmedCount })} />
        <Kpi label={t("analytics.noShow")} value={<span dir="ltr">{pctFmt(a.noShowRate)}</span>} hint={t("analytics.noShowHint", { count: a.noShowCount })} />
        <Kpi label={t("analytics.missed")} value={<span dir="ltr">{a.missedDemand.total}</span>} hint={t("analytics.missedHint")} />
      </div>
      <Box title={t("analytics.heatmap")}>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-[2px] text-[11px]" data-testid="heatmap">
            <thead><tr><th />{hours.map((h) => <th key={h} scope="col" className="font-mono font-normal text-text-lo w-9" dir="ltr">{String(h).padStart(2, "0")}</th>)}</tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d}>
                  <th scope="row" className={cx("text-start pe-2 font-medium", weekend.includes(d) ? "text-text-hi" : "text-text-md")}>{weekdayName(d)}</th>
                  {hours.map((h) => {
                    const c = a.occupancy.find((x) => x.weekday === d && x.hour === h);
                    return (
                      <td key={h}>
                        <div className="h-7 w-9 rounded-sm border border-line flex items-center justify-center font-mono" title={c ? `${c.used}/${c.available}` : undefined}
                          style={c ? { background: `color-mix(in srgb, var(--turf) ${Math.round(c.pct * 0.85)}%, var(--bg-1))`, color: c.pct > 55 ? "var(--bg-0)" : "var(--text-md)" } : undefined} dir="ltr">
                          {c ? Math.round(c.pct) : ""}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[12px] text-text-lo mt-2">{t("analytics.heatmapHint")}</p>
      </Box>
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr_320px]">
        <Box title={t("analytics.missedMap")}>
          <PlayMap center={p.location} zoom={12} ariaLabel={t("analytics.missedMap")} pins={[{ id: p.id, kind: "pitch", ...p.location }, ...a.missedDemand.points.map((x, i) => ({ id: `d${i}`, kind: "demand" as const, lat: x.lat, lng: x.lng, weight: x.count }))]} className="h-[280px] rounded-md overflow-hidden border border-line" />
        </Box>
        <Box title={t("analytics.missedByDay")}>
          {a.missedDemand.byDay.length === 0 ? <p className="text-[13px] text-text-lo">{t("analytics.noMissed")}</p> : (
            <ul className="flex flex-col gap-1 max-h-[280px] overflow-auto">
              {a.missedDemand.byDay.map((d) => (
                <li key={d.date} className="flex items-center gap-2 text-[12px]">
                  <span className="w-24 text-text-md">{dayLabel(d.date)}</span>
                  <span className="flex-1 h-2 bg-bg-2 rounded-sm overflow-hidden"><span className="block h-full bg-warn" style={{ width: `${(d.count / maxDay) * 100}%` }} /></span>
                  <span className="font-mono w-6 text-end" dir="ltr">{d.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Box>
        <Box title={t("analytics.topTeams")}>
          {a.topTeams.length === 0 ? <p className="text-[13px] text-text-lo">{t("analytics.noTeams")}</p> : (
            <ol className="flex flex-col gap-2">
              {a.topTeams.map((x) => (
                <li key={x.teamId} className="flex items-center gap-2 text-[13px]"><TeamCrest team={x} size={24} /><span className="flex-1 truncate">{x.name}</span><span className="font-mono" dir="ltr">{x.count}</span></li>
              ))}
            </ol>
          )}
        </Box>
      </div>
    </div>
  );
}

// ── profile ─────────────────────────────────────────────────────────────────
const TZ = ["Asia/Kuwait", "Europe/Istanbul", "Europe/London", "Asia/Riyadh", "Asia/Dubai", "Europe/Berlin"];
const CUR = ["KWD", "TRY", "GBP", "EUR", "SAR", "AED", "USD"];

function ProfileForm({ pitch, onDone }: { pitch?: OwnerPitchDTO; onDone?: (id: string) => void }) {
  const { t } = useTranslation("owner");
  const [f, setF] = useState(() => ({
    name: pitch?.name ?? "", description: pitch?.description ?? "", addressText: pitch?.addressText ?? "", areaLabel: pitch?.areaLabel ?? "",
    phone: pitch?.phone ?? "", whatsapp: pitch?.whatsapp ?? "", paymentMethods: pitch?.paymentMethods ?? ["cash"], amenities: pitch?.amenities ?? [],
    timezone: pitch?.timezone ?? "Asia/Kuwait", currency: pitch?.currency ?? "KWD", location: pitch?.location ?? { lat: 29.335, lng: 48.076 },
  }));
  const body = { ...f, phone: f.phone || null, whatsapp: f.whatsapp || null };
  const save = usePlayMutation(
    () => (pitch ? api.patch<{ id: string }>(`/owner/pitches/${pitch.id}`, body) : api.post<{ id: string }>("/owner/pitches", body)),
    { onSuccess: (r) => onDone?.(r.id) },
  );
  const toggleIn = (k: "paymentMethods" | "amenities", v: string) => setF({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] });
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(undefined); };
  return (
    <form className="grid gap-4 md:grid-cols-2" onSubmit={submit}>
      <div className="flex flex-col gap-3">
        <Field label={t("profile.name")}><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={80} /></Field>
        <Field label={t("profile.description")}><textarea className={cx(inputCls, "h-auto py-2")} rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={1000} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("profile.area")}><input className={inputCls} value={f.areaLabel} onChange={(e) => setF({ ...f, areaLabel: e.target.value })} maxLength={80} /></Field>
          <Field label={t("profile.address")}><input className={inputCls} value={f.addressText} onChange={(e) => setF({ ...f, addressText: e.target.value })} maxLength={200} /></Field>
          <Field label={t("profile.phone")}><input className={inputCls} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} maxLength={40} dir="ltr" /></Field>
          <Field label={t("profile.whatsapp")}><input className={inputCls} value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} maxLength={40} dir="ltr" /></Field>
          <Field label={t("profile.timezone")}><select className={inputCls} value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{TZ.map((z) => <option key={z}>{z}</option>)}</select></Field>
          <Field label={t("profile.currency")}><select className={inputCls} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CUR.map((c) => <option key={c}>{c}</option>)}</select></Field>
        </div>
        <div>
          <Label>{t("profile.payment")}</Label>
          <div className="flex flex-wrap gap-2">{PAYMENT_METHODS.map((m) => <label key={m} className="flex items-center gap-1.5 text-[13px] text-text-md"><input type="checkbox" checked={f.paymentMethods.includes(m)} onChange={() => toggleIn("paymentMethods", m)} className="accent-[var(--turf)]" />{t(`play:payment.${m}`)}</label>)}</div>
        </div>
        <div>
          <Label>{t("profile.amenities")}</Label>
          <div className="flex flex-wrap gap-2">{AMENITIES.map((m) => <label key={m} className="flex items-center gap-1.5 text-[13px] text-text-md"><input type="checkbox" checked={f.amenities.includes(m)} onChange={() => toggleIn("amenities", m)} className="accent-[var(--turf)]" />{t(`play:amenity.${m}`)}</label>)}</div>
        </div>
        <p className="text-[12px] text-text-lo">{t("profile.paymentNote")}</p>
        <Button variant="primary" type="submit" disabled={save.isPending}>{pitch ? t("profile.save") : t("home.create")}</Button>
      </div>
      <div className="flex flex-col gap-2">
        <Label>{t("profile.pin")}</Label>
        <PlayMap center={f.location} zoom={14} ariaLabel={t("profile.pin")} pins={[{ id: "pin", kind: "pitch", ...f.location }]} onMapClick={(l) => setF({ ...f, location: { lat: Math.round(l.lat * 1e5) / 1e5, lng: Math.round(l.lng * 1e5) / 1e5 } })} className="h-[360px] rounded-md overflow-hidden border border-line" />
        <span className="font-mono text-[12px] text-text-lo" dir="ltr">{f.location.lat.toFixed(5)}, {f.location.lng.toFixed(5)}</span>
      </div>
    </form>
  );
}
