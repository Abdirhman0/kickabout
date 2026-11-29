import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Copy, Flag, MapPin, MessageCircle, Phone, ShieldBan, Users } from "lucide-react";
import { addDays, localDateOf, type AmTeamSummary, type MatchDTO, type PublicSlot } from "@pw/contracts";
import { Button, Chip, EmptyState, ErrorState, LoadingState, Monogram, Panel, cx } from "@pw/ui";
import { useAuthActions, useMe } from "../../lib/auth.ts";
import { useToasts } from "../../lib/stores.ts";
import {
  api, clock, dayLabel, km, money, untilText, useAvailability, useMatch, useMyPlay, useNearbyTeams, useOpenSlots, usePitch, usePitches,
  usePlayMutation, usePlaySync, useTeam, whenText, type ChallengeDTO,
} from "./api.ts";
import { ChallengeComposer } from "./ChallengeComposer.tsx";
import {
  Amenities, AvailabilityMeter, Field, FieldTabs, Label, Modal, PaymentChips, PlayHeader, SlotGrid, StatusChip, TeamCrest, inputCls,
} from "./components.tsx";
import { PlayMap, type MapPin as Pin } from "./LazyMap.tsx";
import "./play.css";

// ── shared bits ─────────────────────────────────────────────────────────────
const AREAS = [
  { label: "Salmiya", lat: 29.335, lng: 48.076 },
  { label: "Hawalli", lat: 29.341, lng: 48.028 },
  { label: "Jabriya", lat: 29.319, lng: 48.02 },
  { label: "Sincan", lat: 39.965, lng: 32.58 },
  { label: "Çankaya", lat: 39.9, lng: 32.86 },
  { label: "Hackney", lat: 51.545, lng: -0.055 },
  { label: "Brixton", lat: 51.461, lng: -0.116 },
];
const defaultCenter = (lng: string) => (lng === "ar" ? AREAS[0]! : lng === "tr" ? AREAS[4]! : AREAS[5]!);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function useLoggedIn() {
  const { data: me, isLoading } = useMe();
  usePlaySync();
  return { me, isLoading };
}

function Gate({ children }: { children: ReactNode }) {
  const { t } = useTranslation("play");
  const { me, isLoading } = useLoggedIn();
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (!me)
    return (
      <div className="p-6">
        <EmptyState
          text={t("auth.required")}
          action={
            <Link to="/auth/login" search={{ next: typeof location !== "undefined" ? location.pathname : "/play" }}>
              <Button variant="primary">{t("common:account.login")}</Button>
            </Link>
          }
        />
      </div>
    );
  return <>{children}</>;
}

function Section({ title, action, children, className }: { title: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Panel className={cx("p-4", className)}>
      <div className="flex items-center justify-between border-b border-line pb-2 mb-3">
        <h2 className="font-display uppercase tracking-[0.04em] text-[16px]">{title}</h2>
        {action}
      </div>
      {children}
    </Panel>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-text-md cursor-pointer">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx("relative w-9 h-5 rounded-sm border transition-colors duration-[120ms]", checked ? "bg-turf-deep border-turf" : "bg-bg-2 border-line")}
      >
        <span className={cx("absolute top-[2px] size-3.5 rounded-sm bg-text-hi transition-[inset-inline-start] duration-[120ms]", checked ? "start-[18px]" : "start-[2px]")} />
      </button>
      {label}
    </label>
  );
}

// ── match card ──────────────────────────────────────────────────────────────
export function MatchCard({ m, compact }: { m: MatchDTO; compact?: boolean }) {
  const { t } = useTranslation("play");
  const setAvail = usePlayMutation((status: "going" | "not_going") => api.put(`/am/matches/${m.id}/availability`, { status }));
  const active = m.status === "awaiting_pitch" || m.status === "confirmed";
  const canAnswer = active && m.myTeamId && !m.locked;
  const open = m.openSlots.filter((s) => s.status === "open");
  return (
    <article className="border border-line rounded-md p-3 flex flex-col gap-3" data-testid="match-card" data-status={m.status}>
      <div className="flex items-center gap-3">
        <TeamCrest team={m.home} size={28} />
        <Link to="/play/matches/$id" params={{ id: m.id }} className="flex-1 min-w-0 hover:underline">
          <div className="truncate text-text-hi">
            {m.home.name} <span className="font-display uppercase text-text-lo px-1">{t("match.vs")}</span> {m.away.name}
          </div>
          <div className="text-[12px] text-text-md truncate">
            {whenText(m.slotStart, m.pitch.timezone)} · {m.pitch.name} · {m.field.name} <span className="font-mono" dir="ltr">{m.format}</span>
          </div>
        </Link>
        <TeamCrest team={m.away} size={28} />
        <StatusChip status={m.status} />
      </div>
      {!compact && (
        <div className="flex flex-wrap items-end gap-6">
          <AvailabilityMeter side={m.availability.home} label={m.home.shortCode} />
          <AvailabilityMeter side={m.availability.away} label={m.away.shortCode} />
          <div className="ms-auto flex items-center gap-2">
            {m.myRole === "guest" && <Chip tone="info">{t("match.youAreGuest")}</Chip>}
            {m.myTeamId && active && (
              <div className="flex gap-1" role="group" aria-label={t("availability.label")}>
                <Button size="sm" variant={m.myStatus === "going" ? "primary" : "secondary"} disabled={!canAnswer || setAvail.isPending} onClick={() => setAvail.mutate("going")} data-testid="im-in">
                  {t("availability.going")}
                </Button>
                <Button size="sm" variant={m.myStatus === "not_going" ? "secondary" : "ghost"} disabled={!canAnswer || setAvail.isPending} onClick={() => setAvail.mutate("not_going")} data-testid="not-going">
                  {t("availability.notGoing")}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {!compact && (m.locked && active ? <p className="text-[12px] text-text-lo">{t("availability.locked")}</p> : m.myTeamId && active && m.myStatus === null ? <p className="text-[12px] text-text-lo">{t("availability.noAnswer")}</p> : null)}
      {!compact && open.length > 0 && (
        <p className="text-[12px] text-warn">{open.map((s) => t("openSlots.summary", { needed: s.needed - s.accepted, hint: t(`position.${s.positionHint}`) })).join(" · ")}</p>
      )}
    </article>
  );
}

// ── onboarding: home area ───────────────────────────────────────────────────
function Onboarding() {
  const { t, i18n } = useTranslation("play");
  const { data: me } = useMe();
  const { update } = useAuthActions();
  const [home, setHome] = useState<{ lat: number; lng: number } | null>(me?.home ?? null);
  const [label, setLabel] = useState(me?.homeLabel ?? "");
  const [guest, setGuest] = useState(me?.availableAsGuest ?? false);
  const center = home ?? defaultCenter(i18n.language);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!home || label.trim().length < 2) return;
    update.mutate({ home, homeLabel: label.trim(), availableAsGuest: guest });
  };
  return (
    <div className="p-6 grid gap-6 lg:grid-cols-[360px_1fr]">
      <form onSubmit={save} className="flex flex-col gap-4">
        <p className="text-[14px] text-text-md">{t("onboarding.intro")}</p>
        <div className="flex flex-wrap gap-1.5">
          {AREAS.map((a) => (
            <button key={a.label} type="button" onClick={() => { setHome({ lat: a.lat, lng: a.lng }); setLabel(a.label); }} className={cx("h-7 px-2 rounded-sm border text-[12px]", label === a.label ? "border-turf text-text-hi" : "border-line text-text-md hover:text-text-hi")}>
              {a.label}
            </button>
          ))}
        </div>
        <Field label={t("onboarding.areaLabel")} hint={t("onboarding.privacy")}>
          <input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} required minLength={2} maxLength={80} data-testid="home-label" />
        </Field>
        <div className="text-[12px] text-text-lo font-mono" dir="ltr">{home ? `${home.lat.toFixed(3)}, ${home.lng.toFixed(3)}` : t("onboarding.clickMap")}</div>
        <Toggle checked={guest} onChange={setGuest} label={t("onboarding.guest")} />
        <Button variant="primary" type="submit" disabled={!home || label.trim().length < 2 || update.isPending} data-testid="save-home">
          {t("onboarding.save")}
        </Button>
      </form>
      <PlayMap
        center={center}
        zoom={12}
        ariaLabel={t("onboarding.mapLabel")}
        pins={home ? [{ id: "home", kind: "home", ...home }] : []}
        onMapClick={(p) => setHome({ lat: r3(p.lat), lng: r3(p.lng) })}
        className="h-[480px] rounded-md border border-line overflow-hidden"
      />
    </div>
  );
}

// ── no team yet ─────────────────────────────────────────────────────────────
function NoTeam() {
  const { t } = useTranslation("play");
  const { data: me } = useMe();
  const [f, setF] = useState({ name: "", shortCode: "", preferredFormat: "F5", bio: "" });
  const [code, setCode] = useState("");
  const create = usePlayMutation(() => api.post("/am/teams", f));
  const join = usePlayMutation(() => api.post("/am/teams/join", { inviteCode: code }));
  return (
    <div className="p-6 grid gap-6 lg:grid-cols-2 max-w-[1100px]">
      <Section title={t("team.create")}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
          <Field label={t("team.name")}>
            <input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} maxLength={40} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("team.shortCode")} hint={t("team.shortCodeHint")}>
              <input className={cx(inputCls, "uppercase font-mono")} value={f.shortCode} onChange={(e) => setF({ ...f, shortCode: e.target.value.toUpperCase() })} required pattern="[A-Za-z0-9]{2,4}" maxLength={4} dir="ltr" />
            </Field>
            <Field label={t("team.format")}>
              <select className={inputCls} value={f.preferredFormat} onChange={(e) => setF({ ...f, preferredFormat: e.target.value })}>
                {["F5", "F6", "F7", "F8", "F11"].map((x) => <option key={x} value={x}>{t(`format.${x}`)}</option>)}
              </select>
            </Field>
          </div>
          <Field label={t("team.bio")}>
            <input className={inputCls} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} maxLength={280} />
          </Field>
          <p className="text-[12px] text-text-lo">{t("team.homeFromProfile", { area: me?.homeLabel ?? "" })}</p>
          <Button variant="primary" type="submit" disabled={create.isPending}>{t("team.createCta")}</Button>
        </form>
      </Section>
      <div className="flex flex-col gap-6">
        <Section title={t("team.joinByCode")}>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); join.mutate(undefined); }}>
            <input className={cx(inputCls, "flex-1 uppercase font-mono tracking-[0.2em]")} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} minLength={8} required placeholder="ABCD2345" dir="ltr" aria-label={t("team.inviteCode")} />
            <Button type="submit" disabled={join.isPending}>{t("team.join")}</Button>
          </form>
        </Section>
        <Section title={t("nav.nearby")}>
          <p className="text-[13px] text-text-md mb-3">{t("team.browseHint")}</p>
          <Link to="/play/teams/nearby"><Button>{t("team.browse")}</Button></Link>
        </Section>
      </div>
    </div>
  );
}

// ── dashboard ───────────────────────────────────────────────────────────────
function ChallengeRow({ c, incoming }: { c: ChallengeDTO; incoming: boolean }) {
  const { t } = useTranslation("play");
  const act = usePlayMutation((action: "accept" | "decline" | "cancel") => api.patch(`/am/challenges/${c.id}`, { action }));
  const other = incoming ? c.from : c.to;
  return (
    <li className="flex items-center gap-3 py-2" data-testid={incoming ? "incoming-challenge" : "outgoing-challenge"}>
      <TeamCrest team={other} size={28} />
      <div className="flex-1 min-w-0">
        <div className="truncate">{other.name}</div>
        <div className="text-[12px] text-text-md truncate">
          {whenText(c.slotStart, c.pitch.timezone)} · {c.pitch.name} · <span className="font-mono" dir="ltr">{c.format}</span>
        </div>
        {c.message && <div className="text-[12px] text-text-lo truncate" dir="auto">“{c.message}”</div>}
        <div className="text-[12px] text-text-lo">{t("challenge.expires", { when: untilText(c.expiresAt) })}</div>
      </div>
      {incoming ? (
        <div className="flex gap-1">
          <Button size="sm" variant="primary" disabled={act.isPending} onClick={() => act.mutate("accept")} data-testid="accept-challenge">{t("actions.accept")}</Button>
          <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate("decline")}>{t("actions.decline")}</Button>
        </div>
      ) : (
        <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate("cancel")}>{t("actions.withdraw")}</Button>
      )}
    </li>
  );
}

function Dashboard() {
  const { t } = useTranslation("play");
  const { data, isLoading, error, refetch } = useMyPlay();
  const push = useToasts((s) => s.push);
  const [transferTo, setTransferTo] = useState("");
  const [composer, setComposer] = useState(false);
  const team = data?.team;
  const leave = usePlayMutation(() => api.post(`/am/teams/${team!.id}/leave`));
  const transfer = usePlayMutation(() => api.post(`/am/teams/${team!.id}/transfer-leadership`, { userId: transferTo }));
  const answer = usePlayMutation((v: { id: string; action: "accept" | "decline" }) => api.patch(`/am/join-requests/${v.id}`, { action: v.action }));
  const cancelRes = usePlayMutation((id: string) => api.patch(`/reservations/${id}`, { action: "cancel" }));
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (error || !data) return <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void refetch()} />;
  if (!team) return <NoTeam />;
  const leader = team.myRole === "leader";
  const upcoming = data.matches.filter((m) => m.status !== "cancelled" && Date.parse(m.slotEnd) > Date.now());
  const past = data.matches.filter((m) => !upcoming.includes(m));
  return (
    <div className="p-6 grid gap-6 xl:grid-cols-[380px_1fr]">
      <div className="flex flex-col gap-6">
        <Panel className="p-4">
          <div className="flex items-center gap-4">
            <TeamCrest team={team} size={56} />
            <div className="min-w-0">
              <Link to="/play/teams/$id" params={{ id: team.id }} className="font-display uppercase tracking-[0.04em] text-[20px] hover:underline truncate block">{team.name}</Link>
              <div className="text-[13px] text-text-md flex items-center gap-2">
                <span className="font-mono" dir="ltr">{team.preferredFormat}</span>· <MapPin size={12} strokeWidth={1.5} aria-hidden /> {team.homeLabel}
              </div>
            </div>
          </div>
          {team.bio && <p className="text-[13px] text-text-md mt-3" dir="auto">{team.bio}</p>}
          <div className="mt-4 flex items-center gap-2">
            <span className="text-[12px] text-text-lo">{t("team.inviteCode")}</span>
            <code className="font-mono tracking-[0.2em] text-text-hi border border-line rounded-sm px-2 h-7 inline-flex items-center" dir="ltr" data-testid="invite-code">{team.inviteCode}</code>
            <button type="button" className="text-text-lo hover:text-text-hi" aria-label={t("team.copyCode")} onClick={() => { void navigator.clipboard?.writeText(team.inviteCode ?? "").catch(() => undefined); push({ tone: "info", title: t("team.copied") }); }}>
              <Copy size={16} strokeWidth={1.5} />
            </button>
          </div>
        </Panel>

        <Section title={<span className="flex items-center gap-2"><Users size={16} strokeWidth={1.5} aria-hidden />{t("team.members", { count: team.memberCount })}</span>}>
          <ul className="flex flex-col gap-2">
            {team.members.map((m) => (
              <li key={m.userId} className="flex items-center gap-2 text-[14px]">
                <Monogram name={m.displayName} size={24} />
                <span className="flex-1 truncate [unicode-bidi:isolate]">{m.displayName}</span>
                {m.role === "leader" && <Chip tone="turf">{t("team.leader")}</Chip>}
              </li>
            ))}
          </ul>
          {leader && team.joinRequests.length > 0 && (
            <div className="mt-4">
              <Label>{t("team.joinRequests")}</Label>
              <ul className="flex flex-col gap-2">
                {team.joinRequests.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 text-[13px]">
                    <Monogram name={r.displayName} size={22} />
                    <span className="flex-1 truncate [unicode-bidi:isolate]">{r.displayName}</span>
                    <Button size="sm" variant="primary" onClick={() => answer.mutate({ id: r.id, action: "accept" })}>{t("actions.accept")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => answer.mutate({ id: r.id, action: "decline" })}>{t("actions.decline")}</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {leader && team.members.length > 1 && (
            <div className="mt-4 flex gap-2 items-end">
              <Field label={t("team.transfer")}>
                <select className={inputCls} value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
                  <option value="">—</option>
                  {team.members.filter((m) => m.role !== "leader").map((m) => <option key={m.userId} value={m.userId}>{m.displayName}</option>)}
                </select>
              </Field>
              <Button size="md" disabled={!transferTo || transfer.isPending} onClick={() => transfer.mutate(undefined)}>{t("team.transferCta")}</Button>
            </div>
          )}
          <div className="mt-4 pt-3 border-t border-line">
            <Button
              variant="danger"
              size="sm"
              disabled={leave.isPending}
              onClick={() => {
                if (leader && team.memberCount > 1) push({ tone: "warn", title: t("errors.LEADER_MUST_TRANSFER") });
                else if (window.confirm(t(leader ? "team.leaveDeleteConfirm" : "team.leaveConfirm"))) leave.mutate(undefined);
              }}
            >
              {t("team.leave")}
            </Button>
          </div>
        </Section>
      </div>

      <div className="flex flex-col gap-6 min-w-0">
        <Section
          title={t("dashboard.upcoming")}
          action={leader ? <Button size="sm" variant="primary" onClick={() => setComposer(true)} data-testid="new-challenge">{t("challenge.new")}</Button> : undefined}
        >
          {upcoming.length === 0 ? (
            <EmptyState text={t("dashboard.noMatches")} action={<Link to="/play/teams/nearby"><Button size="sm">{t("team.browse")}</Button></Link>} />
          ) : (
            <div className="flex flex-col gap-3">{upcoming.map((m) => <MatchCard key={m.id} m={m} />)}</div>
          )}
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t("dashboard.incoming")}>
            {data.incoming.length === 0 ? <p className="text-[13px] text-text-lo">{t("dashboard.noIncoming")}</p> : (
              <ul className="divide-y divide-line">{data.incoming.map((c) => leader ? <ChallengeRow key={c.id} c={c} incoming /> : <li key={c.id} className="py-2 text-[13px]">{c.from.name} · {whenText(c.slotStart, c.pitch.timezone)}</li>)}</ul>
            )}
          </Section>
          <Section title={t("dashboard.outgoing")}>
            {data.outgoing.length === 0 ? <p className="text-[13px] text-text-lo">{t("dashboard.noOutgoing")}</p> : (
              <ul className="divide-y divide-line">{data.outgoing.map((c) => leader ? <ChallengeRow key={c.id} c={c} incoming={false} /> : <li key={c.id} className="py-2 text-[13px]">{c.to.name} · {whenText(c.slotStart, c.pitch.timezone)}</li>)}</ul>
            )}
          </Section>
        </div>

        {data.reservations.length > 0 && (
          <Section title={t("dashboard.myRequests")}>
            <ul className="divide-y divide-line">
              {data.reservations.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2 text-[13px]">
                  <div className="flex-1 min-w-0">
                    <div className="truncate">{r.pitch.name} · {r.field.name}</div>
                    <div className="text-text-md">{whenText(r.startAt, r.pitch.timezone)} · {money(r.priceMinor, r.currency)}</div>
                  </div>
                  <StatusChip status={r.status} />
                  {(r.status === "requested" || r.status === "confirmed") && !r.matchId && (
                    <Button size="sm" variant="ghost" onClick={() => cancelRes.mutate(r.id)}>{t("actions.cancel")}</Button>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {past.length > 0 && (
          <Section title={t("dashboard.recent")}>
            <div className="flex flex-col gap-2">{past.map((m) => <MatchCard key={m.id} m={m} compact />)}</div>
          </Section>
        )}
      </div>
      <ChallengeComposer open={composer} onOpenChange={setComposer} />
    </div>
  );
}

export function PlayHomePage() {
  const { t } = useTranslation("play");
  return (
    <Gate>
      <PlayHome t={t} />
    </Gate>
  );
}
function PlayHome({ t }: { t: (k: string) => string }) {
  const { data: me } = useMe();
  return (
    <div>
      <PlayHeader title={t("pages.PlayHomePage")} sub={me?.homeLabel ? <span className="flex items-center gap-1"><MapPin size={12} strokeWidth={1.5} aria-hidden />{me.homeLabel}</span> : undefined} />
      {me?.home ? <Dashboard /> : <Onboarding />}
    </div>
  );
}

// ── nearby teams (split view) ───────────────────────────────────────────────
export function NearbyTeamsPage() {
  return (
    <Gate>
      <NearbyTeams />
    </Gate>
  );
}
function NearbyTeams() {
  const { t } = useTranslation("play");
  const { data: me } = useMe();
  const { data: mine } = useMyPlay();
  const origin = mine?.team?.areaPoint ?? me?.home ?? null;
  const [radius, setRadius] = useState(15);
  const [format, setFormat] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<AmTeamSummary | null>(null);
  const teams = useNearbyTeams(origin, radius, format || undefined);
  const leader = mine?.team?.myRole === "leader";
  const pins: Pin[] = (teams.data ?? []).filter((x) => x.areaPoint).map((x) => ({ id: x.id, kind: "team", lat: x.areaPoint!.lat, lng: x.areaPoint!.lng, crestSeed: x.crestSeed, code: x.shortCode }));
  if (origin) pins.push({ id: "home", kind: "home", ...origin });
  return (
    <div className="flex flex-col h-full">
      <PlayHeader
        title={t("pages.NearbyTeamsPage")}
        action={
          <div className="flex gap-2">
            <select className={inputCls} value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label={t("filters.radius")}>
              {[5, 10, 15, 25, 50].map((r) => <option key={r} value={r}>{t("units.km", { n: km(r) })}</option>)}
            </select>
            <select className={inputCls} value={format} onChange={(e) => setFormat(e.target.value)} aria-label={t("filters.format")}>
              <option value="">{t("filters.anyFormat")}</option>
              {["F5", "F6", "F7", "F8", "F11"].map((x) => <option key={x} value={x}>{t(`format.${x}`)}</option>)}
            </select>
          </div>
        }
      />
      {!origin ? (
        <div className="p-6"><EmptyState text={t("onboarding.needHome")} action={<Link to="/play"><Button variant="primary">{t("onboarding.save")}</Button></Link>} /></div>
      ) : (
        <div className="flex-1 min-h-[560px] grid lg:grid-cols-[400px_1fr]">
          <div className="overflow-auto border-e border-line">
            {teams.isLoading && <LoadingState label={t("common:state.loading")} />}
            {teams.data?.length === 0 && <div className="p-4"><EmptyState text={t("nearby.empty")} /></div>}
            <ul className="divide-y divide-line" data-testid="nearby-list">
              {(teams.data ?? []).map((x) => (
                <li key={x.id} className={cx("flex items-center gap-3 px-4 py-3 cursor-pointer", selected === x.id ? "bg-bg-2" : "hover:bg-bg-1")} onClick={() => setSelected(x.id)}>
                  <TeamCrest team={x} size={36} />
                  <div className="flex-1 min-w-0">
                    <Link to="/play/teams/$id" params={{ id: x.id }} className="block truncate text-text-hi hover:underline">{x.name}</Link>
                    <div className="text-[12px] text-text-md flex gap-2">
                      <span className="font-mono" dir="ltr">{x.preferredFormat}</span>
                      <span>{t("team.members", { count: x.memberCount })}</span>
                      <span>{x.homeLabel}</span>
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="text-[13px] text-text-md">{x.isMine ? <Chip tone="turf">{t("nearby.yours")}</Chip> : t("units.km", { n: km(x.distanceKm ?? 0) })}</div>
                    {leader && !x.isMine && (
                      <Button size="sm" variant="primary" className="mt-1" onClick={(e) => { e.stopPropagation(); setChallenge(x); }} data-testid="challenge-button">
                        {t("nearby.challenge")}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          <PlayMap center={origin} zoom={12} pins={pins} selectedId={selected} onPinClick={(id) => id !== "home" && setSelected(id)} ariaLabel={t("nearby.mapLabel")} className="min-h-[480px] h-full" />
        </div>
      )}
      <ChallengeComposer open={!!challenge} onOpenChange={(o) => !o && setChallenge(null)} opponent={challenge} />
    </div>
  );
}

// ── team page ───────────────────────────────────────────────────────────────
export function AmTeamPage() {
  return (
    <Gate>
      <AmTeam />
    </Gate>
  );
}
function AmTeam() {
  const { t } = useTranslation("play");
  const { id } = useParams({ strict: false }) as { id: string };
  const { data: team, isLoading, error, refetch } = useTeam(id);
  const { data: mine } = useMyPlay();
  const push = useToasts((s) => s.push);
  const [composer, setComposer] = useState(false);
  const [report, setReport] = useState(false);
  const [reason, setReason] = useState("");
  const request = usePlayMutation(() => api.post(`/am/teams/${id}/join-requests`), { onSuccess: () => push({ tone: "turf", title: t("team.requestSent") }) });
  const myTeamId = mine?.team?.id;
  const block = usePlayMutation((on: boolean) => (on ? api.post(`/am/teams/${myTeamId}/block`, { teamId: id }) : api.del(`/am/teams/${myTeamId}/block/${id}`)));
  const sendReport = usePlayMutation(() => api.post("/reports", { targetType: "team", targetId: id, reason }), { onSuccess: () => { setReport(false); push({ tone: "info", title: t("report.thanks") }); } });
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (error || !team) return <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void refetch()} />;
  const leaderOfOther = mine?.team?.myRole === "leader" && !team.isMine;
  return (
    <div>
      <PlayHeader title={team.name} sub={<span className="font-mono" dir="ltr">{team.shortCode}</span>} />
      <div className="p-6 grid gap-6 lg:grid-cols-[1fr_320px] max-w-[1100px]">
        <Panel className="p-5 flex gap-5">
          <TeamCrest team={team} size={88} />
          <div className="flex flex-col gap-2 min-w-0">
            {team.deleted && <Chip>{t("team.deleted")}</Chip>}
            <div className="text-[14px] text-text-md flex flex-wrap gap-x-4 gap-y-1">
              <span><span className="text-text-lo">{t("team.format")}</span> <span className="font-mono" dir="ltr">{team.preferredFormat}</span></span>
              <span><span className="text-text-lo">{t("team.area")}</span> {team.homeLabel}</span>
              {team.distanceKm !== null && <span><span className="text-text-lo">{t("team.distance")}</span> {t("units.km", { n: km(team.distanceKm) })}</span>}
              <span>{t("team.members", { count: team.memberCount })}</span>
            </div>
            {team.bio && <p className="text-[14px]" dir="auto">{team.bio}</p>}
            {team.members.length > 0 && (
              <ul className="flex flex-wrap gap-3 mt-2">
                {team.members.map((m) => (
                  <li key={m.userId} className="flex items-center gap-1.5 text-[13px]"><Monogram name={m.displayName} size={22} /><bdi>{m.displayName}</bdi></li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
        <div className="flex flex-col gap-2">
          {leaderOfOther && !team.deleted && !team.blockedByMe && <Button variant="primary" onClick={() => setComposer(true)}>{t("nearby.challenge")}</Button>}
          {!mine?.team && !team.deleted && (
            team.myJoinRequest ? <Chip tone="warn">{t("team.requestPending")}</Chip> : <Button onClick={() => request.mutate(undefined)} disabled={request.isPending}>{t("team.requestJoin")}</Button>
          )}
          {leaderOfOther && (
            <Button variant="ghost" onClick={() => block.mutate(!team.blockedByMe)}>
              <ShieldBan size={16} strokeWidth={1.5} aria-hidden /> {team.blockedByMe ? t("team.unblock") : t("team.block")}
            </Button>
          )}
          {!team.isMine && (
            <Button variant="ghost" onClick={() => setReport(true)}><Flag size={16} strokeWidth={1.5} aria-hidden /> {t("report.cta")}</Button>
          )}
        </div>
      </div>
      <ChallengeComposer open={composer} onOpenChange={setComposer} opponent={team} />
      <Modal open={report} onOpenChange={setReport} title={t("report.title")}>
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); sendReport.mutate(undefined); }}>
          <textarea className={cx(inputCls, "h-auto py-2")} rows={4} value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={500} required aria-label={t("report.reason")} />
          <Button variant="primary" type="submit" disabled={sendReport.isPending}>{t("report.send")}</Button>
        </form>
      </Modal>
    </div>
  );
}

// ── match page ──────────────────────────────────────────────────────────────
export function AmMatchPage() {
  return (
    <Gate>
      <AmMatch />
    </Gate>
  );
}
function AmMatch() {
  const { t } = useTranslation("play");
  const { id } = useParams({ strict: false }) as { id: string };
  const { data: m, isLoading, error, refetch } = useMatch(id);
  const [needed, setNeeded] = useState(1);
  const [hint, setHint] = useState("ANY");
  const openSlot = usePlayMutation(() => api.post(`/am/matches/${id}/open-slots`, { needed, positionHint: hint }));
  const closeSlot = usePlayMutation((slotId: string) => api.del(`/am/open-slots/${slotId}`));
  const decide = usePlayMutation((v: { id: string; action: "accept" | "decline" }) => api.patch(`/am/slot-applications/${v.id}`, { action: v.action }));
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (error || !m) return <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void refetch()} />;
  const leader = m.myRole === "leader";
  const active = m.status === "awaiting_pitch" || m.status === "confirmed";
  const mySlot = m.openSlots.find((s) => s.teamId === m.myTeamId && s.status !== "closed");
  const sides = [{ team: m.home, side: m.availability.home }, { team: m.away, side: m.availability.away }];
  return (
    <div>
      <PlayHeader title={`${m.home.name} ${t("match.vs")} ${m.away.name}`} sub={whenText(m.slotStart, m.pitch.timezone)} action={<StatusChip status={m.status} />} />
      <div className="p-6 grid gap-6 xl:grid-cols-[1fr_360px] max-w-[1200px]">
        <div className="flex flex-col gap-6">
          <Panel className="p-5" as="div">
            <div className="flex items-center justify-center gap-6" data-testid="match-status" data-status={m.status}>
              <div className="flex flex-col items-center gap-2 w-40 text-center"><TeamCrest team={m.home} size={64} /><span className="truncate w-full">{m.home.name}</span></div>
              <div className="flex flex-col items-center">
                <span className="font-mono text-[32px] leading-none" dir="ltr">{clock(m.slotStart, m.pitch.timezone)}</span>
                <span className="text-[12px] text-text-md mt-1">{dayLabel(localDateOf(Date.parse(m.slotStart), m.pitch.timezone), { weekday: "long", day: "numeric", month: "long" })}</span>
                <span className="font-mono text-[12px] text-text-lo mt-1" dir="ltr">{m.format}</span>
              </div>
              <div className="flex flex-col items-center gap-2 w-40 text-center"><TeamCrest team={m.away} size={64} /><span className="truncate w-full">{m.away.name}</span></div>
            </div>
            <div className="chalk-divider my-5" aria-hidden />
            <p className="text-center text-[13px] text-text-md">
              {m.status === "awaiting_pitch" && t("match.awaitingNote", { when: m.reservation ? untilText(m.reservation.expiresAt) : "" })}
              {m.status === "confirmed" && t("match.confirmedNote")}
              {m.status === "cancelled" && t("match.cancelledNote")}
              {m.status === "completed" && t("match.completedNote")}
            </p>
          </Panel>
          <MatchCard m={m} />
          {m.roster.length > 0 && (
            <Section title={t("match.roster")}>
              <div className="grid gap-6 md:grid-cols-2">
                {sides.map(({ team, side }) => (
                  <div key={team.id}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="flex items-center gap-2"><TeamCrest team={team} size={20} /><span className="text-[13px]">{team.name}</span></span>
                      <span className="font-mono text-[13px]" dir="ltr">{side.going}/{side.needed}</span>
                    </div>
                    <ul className="flex flex-col gap-1.5">
                      {m.roster.filter((r) => r.teamId === team.id).map((r) => (
                        <li key={r.userId} className="flex items-center gap-2 text-[13px]">
                          <Monogram name={r.displayName} size={20} />
                          <span className="flex-1 truncate [unicode-bidi:isolate]">{r.displayName}</span>
                          {r.guest && <Chip tone="info">{t("match.guest")}</Chip>}
                          <span className={r.status === "going" ? "text-turf" : "text-text-lo"}>{t(r.status === "going" ? "availability.going" : r.status === "not_going" ? "availability.notGoing" : "availability.noReply")}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>
        <div className="flex flex-col gap-6">
          <Section title={t("match.pitch")}>
            <Link to="/play/pitches/$id" params={{ id: m.pitch.id }} className="text-text-hi hover:underline">{m.pitch.name}</Link>
            <div className="text-[13px] text-text-md">{m.pitch.areaLabel} · {m.field.name}</div>
            {m.reservation && (
              <div className="mt-3 flex items-center justify-between text-[13px]">
                <span>{money(m.reservation.priceMinor, m.reservation.currency)}</span>
                <StatusChip status={m.reservation.status} />
              </div>
            )}
            <p className="text-[12px] text-text-lo mt-2">{t("pitch.payAtVenue")}</p>
          </Section>
          {leader && active && (
            <Section title={t("openSlots.title")}>
              {mySlot ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between text-[13px]">
                    <span>{t("openSlots.summary", { needed: mySlot.needed - mySlot.accepted, hint: t(`position.${mySlot.positionHint}`) })}</span>
                    <StatusChip status={mySlot.status} />
                  </div>
                  {mySlot.applications.length === 0 ? <p className="text-[12px] text-text-lo">{t("openSlots.noApplicants")}</p> : (
                    <ul className="flex flex-col gap-2">
                      {mySlot.applications.map((a) => (
                        <li key={a.id} className="flex items-center gap-2 text-[13px]">
                          <Monogram name={a.displayName} size={22} />
                          <span className="flex-1 truncate [unicode-bidi:isolate]">{a.displayName}</span>
                          {a.status === "pending" ? (
                            <>
                              <Button size="sm" variant="primary" onClick={() => decide.mutate({ id: a.id, action: "accept" })}>{t("actions.accept")}</Button>
                              <Button size="sm" variant="ghost" onClick={() => decide.mutate({ id: a.id, action: "decline" })}>{t("actions.decline")}</Button>
                            </>
                          ) : <StatusChip status={a.status} />}
                        </li>
                      ))}
                    </ul>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => closeSlot.mutate(mySlot.id)}>{t("openSlots.close")}</Button>
                </div>
              ) : (
                <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); openSlot.mutate(undefined); }}>
                  <p className="text-[12px] text-text-lo">{t("openSlots.hint")}</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={t("openSlots.needed")}>
                      <input type="number" min={1} max={11} className={inputCls} value={needed} onChange={(e) => setNeeded(Number(e.target.value))} dir="ltr" />
                    </Field>
                    <Field label={t("openSlots.position")}>
                      <select className={inputCls} value={hint} onChange={(e) => setHint(e.target.value)}>
                        {["ANY", "GK", "DF", "MF", "FW"].map((p) => <option key={p} value={p}>{t(`position.${p}`)}</option>)}
                      </select>
                    </Field>
                  </div>
                  <Button variant="primary" type="submit" disabled={openSlot.isPending}>{t("openSlots.open")}</Button>
                </form>
              )}
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

// ── open slots (need players) ───────────────────────────────────────────────
export function OpenSlotsPage() {
  return (
    <Gate>
      <OpenSlots />
    </Gate>
  );
}
function OpenSlots() {
  const { t } = useTranslation("play");
  const { data: me } = useMe();
  const { update } = useAuthActions();
  const { data, isLoading } = useOpenSlots();
  const apply = usePlayMutation((id: string) => api.post(`/am/open-slots/${id}/apply`));
  const withdraw = usePlayMutation((id: string) => api.patch(`/am/slot-applications/${id}`, { action: "withdraw" }));
  return (
    <div>
      <PlayHeader title={t("pages.OpenSlotsPage")} sub={t("openSlots.sub")} />
      <div className="p-6 flex flex-col gap-6 max-w-[1000px]">
        <Panel className="p-4 flex flex-wrap items-center gap-6">
          <Toggle checked={!!me?.availableAsGuest} onChange={(v) => update.mutate({ availableAsGuest: v })} label={t("onboarding.guest")} />
          <label className="flex items-center gap-2 text-[13px] text-text-md">
            {t("openSlots.radius")}
            <select className={inputCls} value={me?.guestRadiusKm ?? 10} onChange={(e) => update.mutate({ guestRadiusKm: Number(e.target.value) })}>
              {[3, 5, 10, 15, 25].map((r) => <option key={r} value={r}>{t("units.km", { n: km(r) })}</option>)}
            </select>
          </label>
          {!me?.home && <Link to="/play" className="text-info text-[13px]">{t("onboarding.needHome")}</Link>}
        </Panel>
        {isLoading && <LoadingState label={t("common:state.loading")} />}
        {data && !data.availableAsGuest && <EmptyState text={t("openSlots.turnOn")} />}
        {data?.availableAsGuest && data.slots.length === 0 && <EmptyState text={t("openSlots.empty")} />}
        <ul className="flex flex-col gap-3" data-testid="open-slots">
          {(data?.slots ?? []).map((s) => (
            <li key={s.id} className="border border-line rounded-md p-3 flex items-center gap-4">
              <TeamCrest team={s.team} size={36} />
              <div className="flex-1 min-w-0">
                <div className="truncate">{s.team.name} <span className="text-text-lo font-display uppercase px-1">{t("match.vs")}</span> {s.opponent.name}</div>
                <div className="text-[12px] text-text-md">{whenText(s.match.slotStart, s.pitch.timezone)} · {s.pitch.name} · {t("units.km", { n: km(s.distanceKm) })} · <span className="font-mono" dir="ltr">{s.match.format}</span></div>
                <div className="text-[12px] text-warn">{t("openSlots.summary", { needed: s.needed - s.accepted, hint: t(`position.${s.positionHint}`) })}</div>
              </div>
              {s.myApplication && s.myApplication.status !== "withdrawn" ? (
                <div className="flex items-center gap-2">
                  <StatusChip status={s.myApplication.status} />
                  {(s.myApplication.status === "pending" || s.myApplication.status === "accepted") && <Button size="sm" variant="ghost" onClick={() => withdraw.mutate(s.myApplication!.id)}>{t("actions.withdraw")}</Button>}
                </div>
              ) : (
                <Button size="sm" variant="primary" onClick={() => apply.mutate(s.id)} disabled={apply.isPending}>{t("openSlots.apply")}</Button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ── pitches: map + list ─────────────────────────────────────────────────────
export function PitchesPage() {
  return (
    <Gate>
      <Pitches />
    </Gate>
  );
}
function Pitches() {
  const { t, i18n } = useTranslation("play");
  const { data: me } = useMe();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { lat?: number; lng?: number; date?: string; format?: string };
  const origin = search.lat !== undefined && search.lng !== undefined ? { lat: search.lat, lng: search.lng } : me?.home ?? defaultCenter(i18n.language);
  const today = localDateOf(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [date, setDate] = useState(search.date ?? today);
  const [format, setFormat] = useState(search.format ?? "");
  const [radius, setRadius] = useState(10);
  const [selected, setSelected] = useState<string | null>(null);
  const list = usePitches(origin, radius, date, format || undefined);
  const pins: Pin[] = (list.data ?? []).map((p) => ({ id: p.id, kind: "pitch", lat: p.location.lat, lng: p.location.lng, muted: !p.isClaimed }));
  pins.push({ id: "home", kind: "home", ...origin });
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  return (
    <div className="flex flex-col h-full">
      <PlayHeader
        title={t("pages.PitchesPage")}
        action={
          <div className="flex gap-2">
            <select className={inputCls} value={radius} onChange={(e) => setRadius(Number(e.target.value))} aria-label={t("filters.radius")}>
              {[3, 5, 10, 25].map((r) => <option key={r} value={r}>{t("units.km", { n: km(r) })}</option>)}
            </select>
            <select className={inputCls} value={format} onChange={(e) => setFormat(e.target.value)} aria-label={t("filters.format")}>
              <option value="">{t("filters.anyFormat")}</option>
              {["F5", "F6", "F7", "F8", "F11"].map((x) => <option key={x} value={x}>{t(`format.${x}`)}</option>)}
            </select>
          </div>
        }
      />
      <div className="px-6 py-3 flex gap-1 overflow-x-auto" role="tablist" aria-label={t("filters.date")}>
        {days.map((d) => (
          <button key={d} type="button" role="tab" aria-selected={date === d} onClick={() => setDate(d)} className={cx("h-8 px-3 rounded-sm border text-[13px] whitespace-nowrap", date === d ? "border-turf text-text-hi" : "border-line text-text-md hover:text-text-hi")}>
            {d === today ? t("filters.today") : dayLabel(d)}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-[520px] grid lg:grid-cols-[420px_1fr] border-t border-line">
        <div className="overflow-auto border-e border-line">
          {list.isLoading && <LoadingState label={t("common:state.loading")} />}
          {list.data?.length === 0 && <div className="p-4"><EmptyState text={t("pitch.empty")} /></div>}
          <ul className="divide-y divide-line" data-testid="pitch-list">
            {(list.data ?? []).map((p) => (
              <li key={p.id} onMouseEnter={() => setSelected(p.id)} className={cx(selected === p.id && "bg-bg-1")}>
                <Link to="/play/pitches/$id" params={{ id: p.id }} className="flex items-start gap-3 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2"><span className="truncate text-text-hi">{p.name}</span>{!p.isClaimed && <Chip>{t("pitch.unclaimed")}</Chip>}{p.hasDeal && <Chip tone="goal">{t("pitch.deal")}</Chip>}</div>
                    <div className="text-[12px] text-text-md">{p.areaLabel} · {t("units.km", { n: km(p.distanceKm) })} · <span className="font-mono" dir="ltr">{p.formats.join(" ")}</span></div>
                  </div>
                  <div className="text-end text-[12px] shrink-0">
                    {p.freeSlotCount === null ? <span className="text-text-lo">{t("pitch.phoneOnly")}</span> : (
                      <>
                        <div className={p.freeSlotCount > 0 ? "text-turf" : "text-text-lo"}>{t("pitch.freeSlots", { count: p.freeSlotCount })}</div>
                        {p.minPriceMinor !== null && <div className="text-text-md">{t("pitch.from", { price: money(p.minPriceMinor, p.currency) })}</div>}
                      </>
                    )}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <PlayMap center={origin} zoom={12} pins={pins} selectedId={selected} onPinClick={(id) => id !== "home" && void navigate({ to: "/play/pitches/$id", params: { id } })} ariaLabel={t("pitch.mapLabel")} className="min-h-[480px] h-full" />
      </div>
    </div>
  );
}

// ── pitch sheet ─────────────────────────────────────────────────────────────
function PitchPattern() {
  // photo placeholder: chalk pitch markings (no imagery)
  return (
    <svg viewBox="0 0 210 136" className="w-full h-auto block" role="img" aria-hidden>
      <rect width="210" height="136" fill="var(--bg-1)" />
      {Array.from({ length: 7 }, (_, i) => <rect key={i} x={i * 30} width="15" height="136" fill="var(--bg-2)" />)}
      <g fill="none" stroke="var(--line)" strokeWidth="1">
        <rect x="5" y="5" width="200" height="126" />
        <line x1="105" y1="5" x2="105" y2="131" />
        <circle cx="105" cy="68" r="18" />
        <rect x="5" y="38" width="30" height="60" />
        <rect x="175" y="38" width="30" height="60" />
      </g>
    </svg>
  );
}

export function PitchPage() {
  return (
    <Gate>
      <PitchSheet />
    </Gate>
  );
}
function PitchSheet() {
  const { t } = useTranslation("play");
  const { id } = useParams({ strict: false }) as { id: string };
  const { data: p, isLoading, error, refetch } = usePitch(id);
  const avail = useAvailability(p?.isClaimed ? id : null);
  const { data: mine } = useMyPlay();
  const push = useToasts((s) => s.push);
  const [fieldId, setFieldId] = useState("");
  const [slot, setSlot] = useState<PublicSlot | null>(null);
  const [note, setNote] = useState("");
  const [asTeam, setAsTeam] = useState(true);
  useEffect(() => {
    const first = avail.data?.fields[0]?.field.id;
    if (first && !avail.data?.fields.some((f) => f.field.id === fieldId)) setFieldId(first);
  }, [avail.data, fieldId]);
  const request = usePlayMutation(
    () => api.post(`/pitches/${id}/reservations`, { fieldId, startAt: slot!.startAt, contactNote: note, ...(asTeam && mine?.team ? { amTeamId: mine.team.id } : {}) }),
    { onSuccess: () => { setSlot(null); setNote(""); push({ tone: "turf", title: t("pitch.requested") }); } },
  );
  const wa = useMemo(() => (p?.whatsapp ? `https://wa.me/${p.whatsapp.replace(/[^0-9]/g, "")}` : null), [p?.whatsapp]);
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (error || !p) return <ErrorState text={t("common:state.error")} retryLabel={t("common:state.retry")} onRetry={() => void refetch()} />;
  const field = avail.data?.fields.find((f) => f.field.id === fieldId)?.field;
  return (
    <div>
      <PlayHeader title={p.name} sub={<span className="flex items-center gap-1"><MapPin size={12} strokeWidth={1.5} aria-hidden />{p.areaLabel} · {p.addressText}</span>} action={!p.isClaimed ? <Chip>{t("pitch.unclaimed")}</Chip> : undefined} />
      <div className="p-6 grid gap-6 xl:grid-cols-[340px_1fr]">
        <div className="flex flex-col gap-6">
          <Panel className="overflow-hidden" as="div"><PitchPattern /></Panel>
          {p.description && <p className="text-[14px] text-text-md" dir="auto">{p.description}</p>}
          <Section title={t("pitch.fields")}>
            <ul className="flex flex-col gap-1.5 text-[13px]">
              {p.fields.map((f) => (
                <li key={f.id} className="flex justify-between"><span>{f.name}</span><span className="text-text-md"><span className="font-mono" dir="ltr">{f.format}</span> · {t(`surface.${f.surface}`)}</span></li>
              ))}
            </ul>
          </Section>
          <Section title={t("pitch.amenities")}><Amenities items={p.amenities} /></Section>
          <Section title={t("pitch.payment")}>
            <PaymentChips items={p.paymentMethods} />
            <p className="text-[12px] text-text-lo mt-3">{t("pitch.payAtVenue")}</p>
          </Section>
          <Section title={t("pitch.contact")}>
            <div className="flex flex-wrap gap-2">
              {p.phone && <a href={`tel:${p.phone.replace(/\s/g, "")}`}><Button size="sm"><Phone size={14} strokeWidth={1.5} aria-hidden /><span dir="ltr">{p.phone}</span></Button></a>}
              {wa && <a href={wa} target="_blank" rel="noreferrer noopener"><Button size="sm"><MessageCircle size={14} strokeWidth={1.5} aria-hidden />WhatsApp</Button></a>}
            </div>
          </Section>
        </div>
        <div className="flex flex-col gap-6 min-w-0">
          {!p.isClaimed ? (
            <Section title={t("pitch.booking")}>
              <p className="text-[14px] text-text-md mb-3">{t("pitch.unclaimedNote")}</p>
              <div className="flex gap-2">
                {p.phone && <a href={`tel:${p.phone.replace(/\s/g, "")}`}><Button variant="primary"><Phone size={16} strokeWidth={1.5} aria-hidden />{t("pitch.call")}</Button></a>}
                {wa && <a href={wa} target="_blank" rel="noreferrer noopener"><Button><MessageCircle size={16} strokeWidth={1.5} aria-hidden />WhatsApp</Button></a>}
              </div>
            </Section>
          ) : (
            <Section title={t("pitch.freeSlotsTitle")}>
              {avail.isLoading && <LoadingState label={t("common:state.loading")} />}
              {avail.data && (
                <>
                  <FieldTabs fields={avail.data.fields.map((f) => f.field)} value={fieldId} onChange={(v) => { setFieldId(v); setSlot(null); }} />
                  <SlotGrid data={avail.data} fieldId={fieldId} selected={slot?.startAt} onSelect={setSlot} />
                  <div className="flex gap-4 mt-3 text-[12px] text-text-md" aria-hidden>
                    <span className="flex items-center gap-1.5"><span className="inline-block size-3 border border-line rounded-sm" />{t("slots.free")}</span>
                    <span className="flex items-center gap-1.5"><span className="inline-block size-3 border border-warn/40 rounded-sm slot-striped" />{t("slots.pending")}</span>
                    <span className="flex items-center gap-1.5"><span className="inline-block size-3 bg-bg-2 rounded-sm" />{t("slots.booked")}</span>
                  </div>
                </>
              )}
            </Section>
          )}
          {slot && field && (
            <Section title={t("pitch.requestTitle")}>
              <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px] mb-3">
                <span className="text-text-lo">{t("challenge.when")}</span><span>{whenText(slot.startAt, p.timezone)} – <span dir="ltr" className="font-mono">{clock(slot.endAt, p.timezone)}</span></span>
                <span className="text-text-lo">{t("challenge.pitch")}</span><span>{field.name} · <span className="font-mono" dir="ltr">{field.format}</span></span>
                <span className="text-text-lo">{t("challenge.price")}</span><span data-testid="quoted-price">{money(slot.priceMinor, slot.currency)}{slot.dealPct ? <span className="text-goal"> · {t("slots.deal", { pct: slot.dealPct })}</span> : null}</span>
              </div>
              <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); request.mutate(undefined); }}>
                {mine?.team && <Toggle checked={asTeam} onChange={setAsTeam} label={t("pitch.asTeam", { team: mine.team.name })} />}
                <Field label={t("pitch.note")}>
                  <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} maxLength={280} />
                </Field>
                <p className="text-[12px] text-text-lo">{t("pitch.requestNote")}</p>
                <Button variant="primary" type="submit" disabled={request.isPending} data-testid="request-reservation">{t("pitch.request")}</Button>
              </form>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
