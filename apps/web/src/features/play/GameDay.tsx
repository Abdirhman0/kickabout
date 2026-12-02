// Game-day tools: "Players needed" (home strip, game-page notice, organizer post/close), live score (manager keeps
// the score, everyone else follows it live) and the weekly RSVP ("Are you in this week?").
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowCounterClockwise, Broadcast, Flag, Megaphone, SoccerBall, X } from "@phosphor-icons/react";
import type { GameDetail, GameLiveDTO, GameSide, NeededGameDTO, PositionHint } from "@pw/contracts";
import { Avatar, Badge, Button, Card, Chip, Dialog, Field, Input, Select } from "@pw/ui";
import { del, get, post } from "../../lib/api.ts";
import { gk, useAction } from "./games-api.ts";
import { longDay, PositionTag, Section } from "./ui.tsx";

const POSITIONS: PositionHint[] = ["GK", "DF", "MF", "FW"];
const liveKey = (id: string) => [...gk.game(id), "live"] as const;
export const neededKey = ["play", "games", "needed"] as const;

// ── need a player ───────────────────────────────────────────────────────────
function NeedLine({ need }: { need: NonNullable<GameDetail["need"]> }) {
  const { t } = useTranslation("play");
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-sm text-ink">
      {t("gd.need.needed", { n: need.count })}
      {need.positions.map((p) => (
        <PositionTag key={p} p={p} />
      ))}
    </span>
  );
}

/** Play home: open posts near me / I was alerted about, with one-tap join. */
export function PlayersNeededStrip() {
  const { t } = useTranslation("play");
  const q = useQuery({ queryKey: neededKey, queryFn: () => get<NeededGameDTO[]>("/games/needed"), staleTime: 15_000, refetchInterval: 60_000 });
  const join = useAction((id: string) => post<{ status: string; game: GameDetail }>(`/games/${id}/join`, {}), {
    ok: (r) => t(`v2.toast.join.${r.status}`, { defaultValue: t("v2.toast.saved") }),
  });
  const list = q.data ?? [];
  if (!list.length) return null;
  return (
    <Section title={t("gd.need.strip")} id="sec-needed" count={list.length}>
      <ul className="flex flex-col gap-2" data-testid="players-needed">
        {list.map((g) => (
          <li key={g.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-3">
            <Megaphone aria-hidden size={22} className="shrink-0 text-action" />
            <div className="min-w-0 flex-1">
              <Link to="/play/games/$id" params={{ id: g.id }} className="block truncate text-base font-semibold text-ink hover:underline underline-offset-4">
                {g.title || g.place.name}
              </Link>
              <p className="text-sm text-ink-muted">
                {longDay(g.localDate)}{" "}
                <span dir="ltr" className="tabular-nums">
                  {g.localTime}
                </span>
                {g.distanceKm !== null && <span className="ms-2">{t("v2.km", { n: g.distanceKm })}</span>}
              </p>
              <NeedLine need={g.need} />
              {g.need.note && <p className="mt-1 text-sm text-ink-muted">{g.need.note}</p>}
            </div>
            <Button variant="secondary" loading={join.isPending && join.variables === g.id} onClick={() => join.mutate(g.id)} data-testid="needed-join">
              {t("gd.need.imIn")}
            </Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Game page notice for players: what the organizer is looking for (joining = the normal join button). */
export function NeedNotice({ g }: { g: GameDetail }) {
  const { t } = useTranslation("play");
  if (!g.need || g.canManage || g.myStatus === "in" || g.counts.freeSpots <= 0) return null;
  return (
    <div className="rounded-lg border border-line bg-surface p-4" data-testid="need-notice">
      <p className="mb-1 flex items-center gap-2 text-base font-semibold text-ink">
        <Megaphone aria-hidden size={20} className="text-action" />
        {t("gd.need.strip")}
      </p>
      <NeedLine need={g.need} />
      {g.need.note && <p className="mt-1 text-sm text-ink-muted">{g.need.note}</p>}
    </div>
  );
}

/** Organizer panel card: post a need (dialog) or see / close the open one. */
export function NeedOrganizerCard({ g }: { g: GameDetail }) {
  const { t } = useTranslation(["play", "common"]);
  const [open, setOpen] = useState(false);
  const [positions, setPositions] = useState<PositionHint[]>([]);
  const [count, setCount] = useState(1);
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const send = useAction(() => post<GameDetail>(`/games/${g.id}/need`, { positions, count, note: note.trim() }), {
    gameId: g.id,
    ok: (r) => t("gd.need.posted", { n: r.need?.notified ?? 0 }),
    onSuccess: () => (setOpen(false), void qc.invalidateQueries({ queryKey: neededKey })),
  });
  const close = useAction(() => del<GameDetail>(`/games/${g.id}/need`), { gameId: g.id, ok: t("gd.need.closed") });
  const upcoming = Date.parse(g.startsAt) > Date.now() && g.status !== "cancelled" && g.status !== "done";
  if (!upcoming || (!g.need && g.counts.freeSpots <= 0)) return null;
  return (
    <Card className="p-4" data-testid="need-organizer">
      <h3 className="mb-2 flex items-center gap-2 text-base font-semibold text-ink">
        <Megaphone aria-hidden size={18} />
        {t("gd.need.strip")}
      </h3>
      {g.need ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-ink-muted">{t("gd.need.open", { n: g.need.count, alerted: g.need.notified })}</p>
          <Button variant="ghost" className="justify-start" iconStart={<X size={18} />} loading={close.isPending} onClick={() => close.mutate(undefined)} data-testid="need-close">
            {t("gd.need.close")}
          </Button>
        </div>
      ) : (
        <Button variant="secondary" block iconStart={<Megaphone size={18} />} onClick={() => setOpen(true)} data-testid="need-open">
          {t("gd.need.post")}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={setOpen}
        size="sm"
        title={t("gd.need.postTitle")}
        description={t("gd.need.postHint")}
        closeLabel={t("common:actions.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t("gd.live.cancel")}
            </Button>
            <Button variant="brand" loading={send.isPending} onClick={() => send.mutate(undefined)} data-testid="need-send">
              {t("gd.need.send")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t("gd.need.positions")}>
            <div className="flex flex-wrap gap-2">
              {POSITIONS.map((p) => (
                <Chip key={p} selected={positions.includes(p)} onClick={() => setPositions((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]))}>
                  {t(`v2.pos.${p}`)}
                </Chip>
              ))}
            </div>
          </Field>
          <Field label={t("gd.need.count")}>
            <Select value={count} onChange={(e) => setCount(Number(e.target.value))} className="!w-auto min-w-24">
              {Array.from({ length: Math.max(1, Math.min(10, g.counts.freeSpots)) }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("gd.need.note")} optional={t("v2.optional")}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={t("gd.need.notePlaceholder")} />
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

// ── live score ──────────────────────────────────────────────────────────────
export function LiveScore({ g }: { g: GameDetail }) {
  const { t } = useTranslation(["play", "common"]);
  const qc = useQueryClient();
  const started = Date.parse(g.startsAt) <= Date.now() && g.status !== "cancelled";
  const q = useQuery({
    queryKey: liveKey(g.id),
    queryFn: () => get<GameLiveDTO>(`/games/${g.id}/live`),
    enabled: started,
    // realtime refreshes it on every goal; polling is the fallback while the game is live
    refetchInterval: (query) => (query.state.data?.status === "live" ? 5_000 : false),
  });
  const set = (r: GameLiveDTO) => qc.setQueryData(liveKey(g.id), r);
  const [goalSide, setGoalSide] = useState<GameSide | null>(null);
  const [scorer, setScorer] = useState("");
  const [assist, setAssist] = useState("");
  const start = useAction(() => post<GameLiveDTO>(`/games/${g.id}/live/start`), { gameId: g.id, onSuccess: set });
  const goal = useAction(
    () => post<GameLiveDTO>(`/games/${g.id}/live/goals`, { side: goalSide, scorerUserId: scorer || null, assistUserId: assist || null }),
    { gameId: g.id, onSuccess: (r) => (set(r), setGoalSide(null)) },
  );
  const undo = useAction(() => del<GameLiveDTO>(`/games/${g.id}/live/goals/last`), { gameId: g.id, onSuccess: set });
  const finish = useAction(() => post<GameLiveDTO>(`/games/${g.id}/live/finish`), { gameId: g.id, ok: t("gd.live.saved"), onSuccess: set });

  const s = q.data;
  if (!s || (s.status === "idle" && !(s.canManage && s.window))) return null;
  const label = (side: GameSide) => (g.type === "vs_group" ? (side === "A" ? g.group?.name : g.opponentGroup?.name) : null) ?? t(side === "A" ? "gd.live.sideA" : "gd.live.sideB");
  const pickers = goalSide ? s.players.filter((p) => !p.side || p.side === goalSide) : [];
  const openGoal = (side: GameSide) => {
    setScorer("");
    setAssist("");
    setGoalSide(side);
  };

  if (s.status === "idle")
    return (
      <Card className="p-5" data-testid="live-score">
        <h2 className="mb-1 flex items-center gap-2 text-xl font-semibold text-ink">
          <Broadcast aria-hidden size={22} />
          {t("gd.live.title")}
        </h2>
        <p className="mb-3 text-sm text-ink-muted">{t("gd.live.startHint")}</p>
        <Button variant="secondary" iconStart={<Broadcast size={18} />} loading={start.isPending} onClick={() => start.mutate(undefined)} data-testid="live-start">
          {t("gd.live.start")}
        </Button>
      </Card>
    );

  const live = s.status === "live";
  const manage = live && s.canManage;
  return (
    <Card className="p-5" data-testid="live-score" data-status={s.status}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold text-ink">
          <Broadcast aria-hidden size={22} />
          {live ? t("gd.live.title") : t("gd.live.finalScore")}
        </h2>
        {live && <Badge tone="live">{t("gd.live.live")}</Badge>}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3" aria-live="polite">
        <p className="truncate text-end text-base font-medium text-ink">{label("A")}</p>
        <p className="font-score text-4xl font-bold tabular-nums text-ink" dir="ltr" data-testid="live-scoreline">
          {s.score.A} – {s.score.B}
        </p>
        <p className="truncate text-base font-medium text-ink">{label("B")}</p>
      </div>
      {manage && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {(["A", "B"] as const).map((side) => (
            <Button key={side} variant="secondary" size="lg" iconStart={<SoccerBall size={20} />} onClick={() => openGoal(side)} data-testid={`live-goal-${side}`}>
              {t("gd.live.goalFor", { side: label(side) })}
            </Button>
          ))}
        </div>
      )}
      {s.events.length === 0 ? (
        <p className="mt-3 text-sm text-ink-muted">{t("gd.live.noGoals")}</p>
      ) : (
        <ol className="mt-3 flex flex-col divide-y divide-line" data-testid="live-events">
          {s.events.map((e) => (
            <li key={e.id} className="flex min-h-11 items-center gap-2 text-sm">
              <SoccerBall aria-hidden size={16} className="shrink-0 text-ink-muted" />
              <span className="w-20 shrink-0 truncate text-ink-muted">{label(e.side)}</span>
              {e.scorer ? (
                <>
                  <Avatar name={e.scorer.displayName} size={24} />
                  <span className="truncate font-medium text-ink">{e.scorer.displayName}</span>
                </>
              ) : (
                <span className="text-ink">{t("gd.live.ownGoal")}</span>
              )}
              {e.assist && <span className="truncate text-ink-muted">{t("gd.live.assistBy", { name: e.assist.displayName })}</span>}
            </li>
          ))}
        </ol>
      )}
      {manage && (
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" iconStart={<ArrowCounterClockwise size={18} />} disabled={!s.events.length} loading={undo.isPending} onClick={() => undo.mutate(undefined)} data-testid="live-undo">
            {t("gd.live.undo")}
          </Button>
          <Button variant="secondary" iconStart={<Flag size={18} />} loading={finish.isPending} onClick={() => finish.mutate(undefined)} data-testid="live-finish">
            {t("gd.live.finish")}
          </Button>
        </div>
      )}
      <Dialog
        open={!!goalSide}
        onOpenChange={(o) => !o && setGoalSide(null)}
        size="sm"
        title={goalSide ? t("gd.live.goalFor", { side: label(goalSide) }) : ""}
        closeLabel={t("common:actions.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setGoalSide(null)}>
              {t("gd.live.cancel")}
            </Button>
            <Button variant="brand" loading={goal.isPending} onClick={() => goal.mutate(undefined)} data-testid="live-goal-save">
              {t("gd.live.add")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t("gd.live.scorer")}>
            <Select value={scorer} onChange={(e) => setScorer(e.target.value)} data-testid="live-scorer">
              <option value="">{t("gd.live.unknown")}</option>
              {pickers.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.displayName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("gd.live.assist")}>
            <Select value={assist} onChange={(e) => setAssist(e.target.value)}>
              <option value="">{t("gd.live.none")}</option>
              {pickers
                .filter((p) => p.userId !== scorer)
                .map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.displayName}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

// ── weekly RSVP ─────────────────────────────────────────────────────────────
export function RsvpCard({ g }: { g: GameDetail }) {
  const { t } = useTranslation("play");
  const [changing, setChanging] = useState(false);
  const answer = useAction((a: "in" | "out") => post<GameDetail>(`/games/${g.id}/rsvp`, { answer: a }), {
    gameId: g.id,
    ok: (_r, a) => (a === "in" ? t("gd.rsvp.saidIn") : t("gd.rsvp.saidOut")),
    onSuccess: () => setChanging(false),
  });
  const mine = g.rsvp?.mine;
  const upcoming = Date.parse(g.startsAt) > Date.now() && g.status !== "cancelled" && g.status !== "done";
  if (!mine || !upcoming) return null;
  const buttons = (
    <div className="flex gap-2">
      <Button variant="secondary" className="flex-1" loading={answer.isPending && answer.variables === "in"} onClick={() => answer.mutate("in")} data-testid="rsvp-in">
        {t("gd.rsvp.in")}
      </Button>
      <Button variant="ghost" className="flex-1" loading={answer.isPending && answer.variables === "out"} onClick={() => answer.mutate("out")} data-testid="rsvp-out">
        {t("gd.rsvp.out")}
      </Button>
    </div>
  );
  if (mine === "pending" || changing)
    return (
      <Card className="p-5" data-testid="rsvp-card">
        <h2 className="mb-1 text-xl font-semibold text-ink">{t("gd.rsvp.title")}</h2>
        <p className="mb-3 text-sm text-ink-muted">{t("gd.rsvp.body")}</p>
        {buttons}
      </Card>
    );
  if (mine === "in") return null; // the join block already says "You're in"
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted" data-testid="rsvp-card">
      {t("gd.rsvp.saidOut")}
      <button type="button" className="inline-flex min-h-11 items-center font-medium text-brand underline-offset-4 hover:underline" onClick={() => setChanging(true)}>
        {t("gd.rsvp.change")}
      </button>
    </p>
  );
}

/** Organizer view of this week's replies. */
export function RsvpCounts({ g }: { g: GameDetail }) {
  const { t } = useTranslation("play");
  const c = g.rsvp?.counts;
  if (!c) return null;
  return (
    <p className="mt-1 text-sm text-ink-muted" data-testid="rsvp-counts">
      <span className="font-medium text-ink">{t("gd.rsvp.countsTitle")}: </span>
      {t("gd.rsvp.counts", { in: c.in, out: c.out, none: c.noReply })}
    </p>
  );
}
