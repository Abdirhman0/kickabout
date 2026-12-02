import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { AnimatePresence, LayoutGroup, m } from "motion/react";
import { ArrowLeft, Check, Crown, MapTrifold as MapIcon, NotePencil, Prohibit, ShuffleAngular, Trash, UserMinus, UserPlus, UsersThree, X } from "@phosphor-icons/react";
import type { GameDetail, GamePlayerDTO, GameSummary, SplitTeamsDTO } from "@pw/contracts";
import { Avatar, Badge, Button, buttonClass, Card, cx, DatePicker, Dialog, EmptyState, ErrorState, Field, Input, ProgressMeter, Skeleton, Textarea, TimePicker, Toggle } from "@pw/ui";
import i18n from "../../lib/i18n.ts";
import { useMe } from "../../lib/auth.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { ExtrasZone } from "./extras-slot.tsx";
import { GameRatings } from "./GameRatings.tsx";
import { GameStats } from "./GameStats.tsx";
import { LiveScore, NeedNotice, NeedOrganizerCard, RsvpCard, RsvpCounts } from "./GameDay.tsx";
import { ShareButton, useShareLink } from "./share.tsx";
import { ClipsSection } from "../social/clips.tsx";
import { ChatPanel } from "../chat/ChatPanel.tsx";
import { FollowTeammatesPrompt } from "../social/components.tsx";
import { gameApi, useAction, useGame, useJoinLeave, usePeopleSearch, usePlayLive } from "./games-api.ts";
import { costText, DateStub, longDay, Perforation, PositionTag, ShareBlock, TypeBadge, vtName } from "./ui.tsx";
import { zonedWallToUtc } from "@pw/contracts";

/** A summary from any cached list, shaped as a detail, so the page header paints at once (and the view transition has a target). */
function usePlaceholder(id: string): GameDetail | undefined {
  const qc = useQueryClient();
  return useMemo(() => {
    for (const [, data] of qc.getQueriesData<GameSummary[]>({ queryKey: ["play", "games"] })) {
      const g = Array.isArray(data) ? data.find((x) => x.id === id) : undefined;
      if (g) return { ...g, note: "", createdAt: g.startsAt, players: [], requests: [], reservation: null, split: { saved: false, seed: null }, seriesId: null, rsvp: null };
    }
    return undefined;
  }, [qc, id]);
}

export function GamePage() {
  const { id } = useParams({ from: "/play/games/$id" });
  usePlayLive();
  const { t } = useTranslation(["play", "common"]);
  const placeholder = usePlaceholder(id);
  const q = useGame(id);
  const g = q.data ?? placeholder;
  useDocumentTitle(g ? g.title || g.place.name : t("v2.game.title"));
  if (!g && q.isLoading) return <GameSkeleton />;
  if (!g) return <div className="mx-auto max-w-[880px] px-4 pt-8"><ErrorState text={t("v2.game.notFound")} retryLabel={t("v2.retry")} onRetry={() => void q.refetch()} /></div>;
  return <Game g={g} loadingDetail={!q.data} />;
}

function GameSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 pt-6 desk:px-6 desk:pt-10" aria-busy="true">
      <Skeleton className="mb-4 h-5 w-24" />
      <div className="flex overflow-hidden rounded-lg border border-line bg-surface">
        <Skeleton className="h-44 w-28 rounded-none" />
        <div className="flex flex-1 flex-col gap-3 p-6">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <Skeleton className="h-72 w-full" rounded="lg" />
        <Skeleton className="h-48 w-full" rounded="lg" />
      </div>
    </div>
  );
}

function Game({ g, loadingDetail }: { g: GameDetail; loadingDetail: boolean }) {
  const { t } = useTranslation(["play", "common"]);
  const { data: me } = useMe();
  const [split, setSplit] = useState<SplitTeamsDTO | null>(null);
  const closed = g.status === "cancelled" || g.status === "done";
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${g.place.location.lat},${g.place.location.lng}`;
  const inPlayers = g.players.filter((p) => p.status === "in");
  const wait = g.players.filter((p) => p.status === "waitlist");
  const hasSides = inPlayers.some((p) => p.side);
  // over: marked done, or past its end and not cancelled (clips and "follow your teammates" open then)
  const finished = g.status === "done" || (g.status !== "cancelled" && Date.parse(g.startsAt) + g.durationMin * 60e3 <= Date.now());
  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8" data-testid="game-page" data-game-id={g.id}>
      <Link to="/play" className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden size={16} className="rtl:-scale-x-100" />
        {t("v2.back.play")}
      </Link>

      {/* the ticket */}
      <article className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface sm:flex-row" style={{ viewTransitionName: vtName(g.id) }}>
        <DateStub date={g.localDate} time={g.localTime} tz={g.timezone} size="lg" className="bg-surface-2 max-sm:w-full max-sm:flex-row max-sm:justify-start max-sm:gap-3 max-sm:px-5 max-sm:py-3" />
        <span className="hidden sm:contents">
          <Perforation />
        </span>
        <span className="sm:hidden">
          <Perforation vertical={false} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-3 p-5 desk:p-6">
          <div className="flex flex-wrap items-center gap-1.5">
            <TypeBadge type={g.type} />
            <Badge>{t(`v2.level.${g.level}`)}</Badge>
            <Badge>{g.format === "any" ? t("v2.format.any") : t(`format.${g.format}`)}</Badge>
            <Badge tone={g.cost ? "neutral" : "success"}>{g.cost ? t("v2.game.costEach", { price: costText(g.cost, "") }) : t("v2.free")}</Badge>
            {g.recurrence && <Badge tone="info">{t("v2.game.weekly")}</Badge>}
            {g.need && <Badge tone="action">{t("gd.need.badge")}</Badge>}
            {g.status === "cancelled" && <Badge tone="danger">{t("v2.status.cancelled")}</Badge>}
          </div>
          <h1 className="text-3xl font-semibold leading-tight tracking-[-0.015em] text-ink desk:text-4xl" data-testid="game-title">
            {g.title || g.place.name}
          </h1>
          <div className="flex flex-col gap-1 text-base text-ink-muted">
            <p>
              <span className="text-ink">{longDay(g.localDate)}</span>
              <span className="ms-2 tabular-nums" dir="ltr">
                {g.localTime}
              </span>
              <span className="ms-2">{t("v2.create.when.minutes", { n: g.durationMin })}</span>
            </p>
            <p className="flex flex-wrap items-center gap-x-3">
              <span className="text-ink">{g.place.name}</span>
              {g.place.pitch && g.place.field && <span>{g.place.field.name}</span>}
            </p>
            {g.group && (
              <p>
                <Link to="/play/groups/$id" params={{ id: g.group.id }} className="font-medium text-brand underline-offset-4 hover:underline">
                  {g.group.name}
                </Link>
                {g.opponentGroup && <span className="ms-2">{t("v2.game.vs", { name: g.opponentGroup.name })}</span>}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={directions} target="_blank" rel="noreferrer noopener" className={buttonClass({ variant: "secondary", size: "sm" })} data-testid="directions">
              <MapIcon aria-hidden size={16} />
              {t("v2.game.directions")}
            </a>
            {me && <ShareButton kind="game" id={g.id} title={g.title || g.place.name} />}
            {g.place.pitch && (
              <Link to="/play/pitches/$id" params={{ id: g.place.pitch.id }} className={buttonClass({ variant: "ghost", size: "sm" })}>
                {t("v2.game.pitchPage")}
              </Link>
            )}
          </div>
        </div>
      </article>

      {g.note && (
        <p className="mt-4 rounded-md border-s-4 border-action bg-surface px-4 py-3 text-base text-ink" data-testid="game-note">
          {g.note}
        </p>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <RsvpCard g={g} />
          <NeedNotice g={g} />
          <Card className="p-5">
            <ProgressMeter value={g.counts.in} max={g.counts.max} unit={t("v2.meter.in")} label={t("v2.meter.label", { n: g.counts.in, max: g.counts.max })} />
            <p className="mt-2 text-sm text-ink-muted" data-testid="counts-line">
              {g.counts.freeSpots > 0 ? t("v2.game.spotsLeft", { count: g.counts.freeSpots }) : t("v2.game.full")}
              {g.counts.waitlist > 0 && <span className="ms-2">{t("v2.game.waitlistCount", { count: g.counts.waitlist })}</span>}
              {g.counts.in < g.counts.min && !closed && <span className="ms-2">{t("v2.game.needMin", { count: g.counts.min - g.counts.in })}</span>}
            </p>
            <RsvpCounts g={g} />
            <div className="mt-4">{me ? <JoinBlock g={g} meId={me.id} /> : <LoginToJoin id={g.id} />}</div>
          </Card>

          {me && !loadingDetail && <LiveScore g={g} />}
          {me && !loadingDetail && (g.myStatus === "in" || g.myStatus === "waitlist" || g.canManage) && <ChatPanel kind="game" id={g.id} />}
          <GameRatings gameId={g.id} />
          {finished && !loadingDetail && (
            <>
              <GameStats gameId={g.id} meId={me?.id ?? null} />
              <FollowTeammatesPrompt players={inPlayers} />
              <ClipsSection gameId={g.id} taggable={inPlayers.map((p) => ({ userId: p.userId, displayName: p.displayName, avatarSeed: p.avatarSeed }))} />
            </>
          )}
          <ExtrasZone surface="gamePage" gameId={g.id} />

          <section aria-labelledby="players-h">
            <div className="mb-3 flex min-h-11 flex-wrap items-center justify-between gap-2">
              <h2 id="players-h" className="text-xl font-semibold text-ink">
                {t("v2.game.players")}
              </h2>
              {g.canManage && !split && g.type !== "vs_group" && !closed && inPlayers.length >= 2 && (
                <SplitButton g={g} onResult={setSplit} />
              )}
            </div>
            {loadingDetail ? (
              <div className="flex flex-col gap-2">
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} className="h-14 w-full" />
                ))}
              </div>
            ) : (
              <LayoutGroup>
                {split ? (
                  <SplitPitch g={g} split={split} onClose={() => setSplit(null)} onReshuffle={setSplit} />
                ) : hasSides || g.type === "vs_group" ? (
                  <Sides g={g} players={inPlayers} />
                ) : (
                  <PlayerList g={g} players={inPlayers} />
                )}
              </LayoutGroup>
            )}
            {wait.length > 0 && (
              <div className="mt-5">
                <h3 className="mb-2 text-base font-semibold text-ink">{t("v2.game.waitlist")}</h3>
                <ol className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface px-4" data-testid="waitlist">
                  {wait.map((p, i) => (
                    <li key={p.userId} className="flex min-h-14 items-center gap-3">
                      <span className="w-6 font-score text-lg font-bold text-ink-muted tabular-nums" dir="ltr">
                        {i + 1}
                      </span>
                      <Avatar name={p.displayName} size={36} />
                      <Link to="/play/players/$id" params={{ id: p.userId }} className="flex-1 truncate text-base text-ink underline-offset-4 hover:text-brand hover:underline">
                        {p.displayName}
                      </Link>
                      {g.canManage && <RemoveButton g={g} p={p} />}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>
        </div>

        {g.canManage && !loadingDetail && <OrganizerPanel g={g} />}
      </div>
    </div>
  );
}

function LoginToJoin({ id }: { id: string }) {
  const { t } = useTranslation("play");
  return (
    <Link to="/auth/login" search={{ next: `/play/games/${id}` }} className={buttonClass({ variant: "primary", size: "lg", block: true })}>
      {t("v2.game.loginToJoin")}
    </Link>
  );
}

/** One primary button that changes with joinMode / myStatus; ask-to-join opens a short message box. */
function JoinBlock({ g, meId }: { g: GameDetail; meId: string }) {
  const { t } = useTranslation(["play", "common"]);
  const jl = useJoinLeave(g);
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState("");
  const s = g.myStatus;
  const waitPos = g.players.filter((p) => p.status === "waitlist").findIndex((p) => p.userId === meId) + 1;
  const closed = g.status === "cancelled" || g.status === "done";
  if (closed) return <p className="text-base text-ink-muted">{g.status === "cancelled" ? t("v2.game.cancelledText") : t("v2.game.doneText")}</p>;
  const leave = (label: string, testId = "leave-game") => (
    <Button variant="secondary" size="lg" block loading={jl.isPending} onClick={() => jl.mutate({ action: "leave" })} data-testid={testId}>
      {label}
    </Button>
  );
  if (s === "in")
    return (
      <div className="flex flex-col gap-3" data-testid="join-state" data-status="in">
        <p className="flex items-center gap-2 text-base font-semibold text-success">
          <Check aria-hidden size={20} weight="bold" />
          {t("v2.game.youreIn")}
        </p>
        {!g.players.find((p) => p.userId === meId)?.isOrganizer && leave(t("v2.game.leave"))}
      </div>
    );
  if (s === "waitlist")
    return (
      <div className="flex flex-col gap-3" data-testid="join-state" data-status="waitlist">
        <p className="text-base font-semibold text-ink">{t("v2.game.onWaitlist", { n: Math.max(1, waitPos) })}</p>
        {leave(t("v2.game.leaveWaitlist"))}
      </div>
    );
  if (s === "requested")
    return (
      <div className="flex flex-col gap-3" data-testid="join-state" data-status="requested">
        <p className="text-base text-ink">{t("v2.game.requestSent")}</p>
        {leave(t("v2.game.cancelRequest"), "cancel-request")}
      </div>
    );
  if (s === "invited")
    return (
      <div className="flex gap-2" data-testid="join-state" data-status="invited">
        <Button variant="primary" size="lg" className="flex-1" loading={jl.isPending} onClick={() => jl.mutate({ action: "join" })} data-testid="join-game">
          {t("v2.game.acceptInvite")}
        </Button>
        <Button variant="ghost" size="lg" onClick={() => jl.mutate({ action: "leave" })}>
          {t("v2.game.decline")}
        </Button>
      </div>
    );
  const mode = g.joinMode;
  if (mode === "closed")
    return (
      <Button variant="secondary" size="lg" block disabled data-testid="join-game">
        {t("v2.game.closed")}
      </Button>
    );
  if (mode === "request")
    return (
      <div className="flex flex-col gap-2" data-testid="join-state" data-status={s ?? "none"}>
        <Button variant="primary" size="lg" block onClick={() => setAsk(true)} data-testid="request-join">
          {t("v2.game.askToJoin")}
        </Button>
        <p className="text-sm text-ink-muted">{t("v2.game.askHint")}</p>
        <Dialog
          open={ask}
          onOpenChange={setAsk}
          title={t("v2.game.askTitle")}
          description={t("v2.game.askText")}
          closeLabel={t("common:actions.close")}
          footer={
            <Button
              variant="primary"
              loading={jl.isPending}
              onClick={() => {
                jl.mutate({ action: "join", message: msg.trim() });
                setAsk(false);
              }}
              data-testid="send-request"
            >
              {t("v2.game.sendRequest")}
            </Button>
          }
        >
          <Field label={t("v2.game.message")} optional={t("v2.optional")}>
            <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={280} placeholder={t("v2.game.messagePlaceholder")} />
          </Field>
        </Dialog>
      </div>
    );
  return (
    <div data-testid="join-state" data-status={s ?? "none"}>
      <Button variant="primary" size="lg" block loading={jl.isPending} onClick={() => jl.mutate({ action: "join" })} data-testid="join-game">
        {mode === "waitlist" ? t("v2.game.joinWaitlist") : t("v2.game.join")}
      </Button>
    </div>
  );
}

function RemoveButton({ g, p }: { g: GameDetail; p: GamePlayerDTO }) {
  const { t } = useTranslation("play");
  const remove = useAction(() => gameApi.remove(g.id, p.userId), { gameId: g.id, ok: t("v2.toast.removed", { name: p.displayName }) });
  if (p.isOrganizer) return null;
  return (
    <Button variant="ghost" size="sm" aria-label={t("v2.game.removeName", { name: p.displayName })} title={t("v2.game.remove")} loading={remove.isPending} onClick={() => remove.mutate(undefined)} data-testid="remove-player" className="text-ink-muted hover:text-danger">
      <UserMinus aria-hidden size={18} />
    </Button>
  );
}

function PlayerRowV2({ g, p }: { g: GameDetail; p: GamePlayerDTO }) {
  const { t } = useTranslation("play");
  return (
    <m.li layout="position" layoutId={`pl-${p.userId}`} className="flex min-h-16 items-center gap-3 py-2" data-testid="player-row" data-user-id={p.userId}>
      <Avatar name={p.displayName} size={40} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 truncate text-base font-medium text-ink">
          <Link to="/play/players/$id" params={{ id: p.userId }} className="truncate underline-offset-4 hover:text-brand hover:underline">
            {p.displayName}
          </Link>
          {p.isOrganizer && (
            <span className="inline-flex items-center text-warning" title={t("v2.game.organizer")}>
              <Crown aria-label={t("v2.game.organizer")} size={16} weight="fill" />
            </span>
          )}
        </p>
        {p.position !== "ANY" && <PositionTag p={p.position} />}
      </div>
      {g.canManage && <RemoveButton g={g} p={p} />}
    </m.li>
  );
}

function PlayerList({ g, players }: { g: GameDetail; players: GamePlayerDTO[] }) {
  const { t } = useTranslation("play");
  if (!players.length) return <EmptyState text={t("v2.game.noPlayers")} />;
  return (
    <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface px-4" data-testid="player-list">
      {players.map((p) => (
        <PlayerRowV2 key={p.userId} g={g} p={p} />
      ))}
    </ul>
  );
}

function Sides({ g, players }: { g: GameDetail; players: GamePlayerDTO[] }) {
  const { t } = useTranslation("play");
  const a = players.filter((p) => p.side === "A");
  const b = players.filter((p) => p.side === "B");
  const none = players.filter((p) => !p.side);
  const nameA = g.type === "vs_group" ? g.group?.name ?? t("v2.split.a") : t("v2.split.a");
  const nameB = g.type === "vs_group" ? g.opponentGroup?.name ?? t("v2.split.b") : t("v2.split.b");
  return (
    <div className="flex flex-col gap-3" data-testid="sides">
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { k: "A", name: nameA, list: a, bib: "bg-white border-line-strong" },
          { k: "B", name: nameB, list: b, bib: "bg-ink border-ink" },
        ].map((s) => (
          <div key={s.k} className="rounded-lg border border-line bg-surface px-4 pt-3" data-testid={`side-${s.k}`}>
            <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
              <span aria-hidden className={cx("size-3.5 rounded-sm border", s.bib)} />
              {s.name}
              <span className="font-score text-lg text-ink-muted tabular-nums" dir="ltr">
                {s.list.length}
              </span>
            </h3>
            <ul className="divide-y divide-line">
              {s.list.map((p) => (
                <PlayerRowV2 key={p.userId} g={g} p={p} />
              ))}
            </ul>
          </div>
        ))}
      </div>
      {none.length > 0 && (
        <div className="rounded-lg border border-dashed border-line px-4 pt-3">
          <h3 className="text-sm font-medium text-ink-muted">{t("v2.split.unassigned")}</h3>
          <ul className="divide-y divide-line">
            {none.map((p) => (
              <PlayerRowV2 key={p.userId} g={g} p={p} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SplitButton({ g, onResult }: { g: GameDetail; onResult: (s: SplitTeamsDTO) => void }) {
  const { t } = useTranslation("play");
  const run = useAction(() => gameApi.split(g.id, { seed: g.split.seed ?? undefined }), { onSuccess: (r) => onResult(r) });
  return (
    <Button variant="brand" iconStart={<UsersThree size={18} weight="bold" />} loading={run.isPending} onClick={() => run.mutate(undefined)} data-testid="split-teams">
      {t("v2.split.button")}
    </Button>
  );
}

/** The split preview on a drawn pitch: light bibs on one half, dark bibs on the other; players glide into place. */
function SplitPitch({ g, split, onClose, onReshuffle }: { g: GameDetail; split: SplitTeamsDTO; onClose: () => void; onReshuffle: (s: SplitTeamsDTO) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const shuffle = useAction(() => gameApi.split(g.id, { seed: (split.seed * 7919 + 13) % 2_147_483_647 }), { onSuccess: (r) => onReshuffle(r) });
  const save = useAction(() => gameApi.split(g.id, { seed: split.seed, save: true }), { gameId: g.id, ok: t("v2.toast.teamsSaved"), onSuccess: () => onClose() });
  const half = (side: "A" | "B") => {
    const list = split.sides[side];
    const light = side === "A";
    return (
      <div className={cx("relative flex flex-1 flex-col gap-2 p-4", light ? "" : "")} data-testid={`split-${side}`}>
        <h3 className="flex items-center gap-2 text-base font-semibold text-pitch-line">
          <span aria-hidden className={cx("size-3.5 rounded-sm border", light ? "border-white bg-white" : "border-pitch-line/70 bg-ink")} />
          {t(light ? "v2.split.a" : "v2.split.b")}
          <span className="font-score text-lg tabular-nums opacity-80" dir="ltr">
            {list.length}
          </span>
        </h3>
        <ul className="flex flex-col gap-1.5">
          {list.map((p, i) => (
            <m.li
              key={p.userId}
              layoutId={`pl-${p.userId}`}
              initial={{ opacity: 0, x: light ? -12 : 12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1], delay: Math.min(i, 10) * 0.035 }}
              className={cx("flex min-h-11 items-center gap-2 rounded-md px-2.5", light ? "bg-white text-[#16181A]" : "bg-[#16181A] text-[#F5F2EA]")}
            >
              <span className="truncate text-sm font-medium">{p.displayName}</span>
              {p.position !== "ANY" && <span className="ms-auto text-xs opacity-75">{t(`v2.pos.${p.position}`)}</span>}
            </m.li>
          ))}
        </ul>
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-3" data-testid="split-preview">
      <div className="relative overflow-hidden rounded-lg border-2 border-pitch-line/40 bg-pitch">
        {/* pitch markings */}
        <span aria-hidden className="pointer-events-none absolute inset-3 rounded-sm border-2 border-pitch-line/35" />
        <span aria-hidden className="pointer-events-none absolute inset-y-3 start-1/2 w-0 border-s-2 border-pitch-line/35" />
        <span aria-hidden className="pointer-events-none absolute start-1/2 top-1/2 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-pitch-line/35 rtl:translate-x-1/2" />
        <div className="relative flex flex-col sm:flex-row">
          {half("A")}
          {half("B")}
        </div>
      </div>
      <p className="text-sm text-ink-muted">{t("v2.split.hint")}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" iconStart={<Check size={18} weight="bold" />} loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="save-split">
          {t("v2.split.save")}
        </Button>
        <Button variant="secondary" iconStart={<ShuffleAngular size={18} />} loading={shuffle.isPending} onClick={() => shuffle.mutate(undefined)} data-testid="reshuffle">
          {t("v2.split.reshuffle")}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t("common:actions.cancel")}
        </Button>
      </div>
    </div>
  );
}

// ── organizer panel ─────────────────────────────────────────────────────────
function OrganizerPanel({ g }: { g: GameDetail }) {
  const { t } = useTranslation(["play", "common"]);
  const navigate = useNavigate();
  const [edit, setEdit] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [mk, setMk] = useState(false);
  const requests = g.requests.filter((r) => r.status === "requested");
  const invited = g.requests.filter((r) => r.status === "invited");
  const closed = g.status === "cancelled" || g.status === "done";
  const short = useShareLink("game", g.id);
  const url = short.data?.url ?? (typeof window !== "undefined" ? `${window.location.origin}/play/games/${g.id}` : "");
  return (
    <aside className="flex flex-col gap-4" aria-labelledby="org-h" data-testid="organizer-panel">
      <h2 id="org-h" className="text-xl font-semibold text-ink">
        {t("v2.org.title")}
      </h2>
      <Card className="p-4" data-testid="requests">
        <h3 className="mb-1 flex items-center gap-2 text-base font-semibold text-ink">
          {t("v2.org.requests")}
          {requests.length > 0 && <Badge tone="action">{requests.length}</Badge>}
        </h3>
        {requests.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("v2.org.noRequests")}</p>
        ) : (
          <ul className="divide-y divide-line">
            <AnimatePresence initial={false}>
              {requests.map((r) => (
                <RequestRow key={r.userId} g={g} r={r} />
              ))}
            </AnimatePresence>
          </ul>
        )}
        {invited.length > 0 && <p className="mt-2 text-sm text-ink-muted">{t("v2.org.invitedCount", { count: invited.length })}</p>}
      </Card>
      <NeedOrganizerCard g={g} />
      {!closed && (
        <Card className="p-4">
          <h3 className="mb-2 text-base font-semibold text-ink">{t("v2.org.add")}</h3>
          <AddPlayer onPick={(userId) => gameApi.add(g.id, userId)} gameId={g.id} />
        </Card>
      )}
      <Card className="p-4">
        <h3 className="mb-3 text-base font-semibold text-ink">{t("v2.org.invite")}</h3>
        <ShareBlock url={url} title={g.title || g.place.name} qrLabel={t("v2.share.qrGame")} stacked />
      </Card>
      {!closed && (
        <Card className="flex flex-col gap-1 p-2">
          <Button variant="ghost" className="justify-start" iconStart={<NotePencil size={18} />} onClick={() => setEdit(true)} data-testid="edit-game">
            {t("v2.org.edit")}
          </Button>
          {!g.group && (
            <Button variant="ghost" className="justify-start" iconStart={<UsersThree size={18} />} onClick={() => setMk(true)} data-testid="make-group">
              {t("v2.org.makeGroup")}
            </Button>
          )}
          <Button variant="ghost" className="justify-start text-danger hover:bg-danger-soft" iconStart={<Prohibit size={18} />} onClick={() => setCancel(true)} data-testid="cancel-game">
            {t("v2.org.cancel")}
          </Button>
        </Card>
      )}
      <EditGameDialog g={g} open={edit} onOpenChange={setEdit} />
      <CancelDialog g={g} open={cancel} onOpenChange={setCancel} />
      <MakeGroupDialog g={g} open={mk} onOpenChange={setMk} onDone={(id) => void navigate({ to: "/play/groups/$id", params: { id } })} />
    </aside>
  );
}

function RequestRow({ g, r }: { g: GameDetail; r: GamePlayerDTO }) {
  const { t } = useTranslation("play");
  const answer = useAction((action: "accept" | "decline") => gameApi.request(g.id, r.userId, action), {
    gameId: g.id,
    ok: (_r, a) => t(a === "accept" ? "v2.toast.accepted" : "v2.toast.declined", { name: r.displayName }),
  });
  return (
    <m.li layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="py-3" data-testid="request-row" data-user-id={r.userId}>
      <div className="flex items-center gap-3">
        <Avatar name={r.displayName} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium text-ink">{r.displayName}</p>
          {r.message && <p className="line-clamp-2 text-sm text-ink-muted">{r.message}</p>}
        </div>
      </div>
      <div className="mt-2 flex gap-2">
        <Button variant="brand" size="sm" className="flex-1" iconStart={<Check size={16} weight="bold" />} loading={answer.isPending && answer.variables === "accept"} onClick={() => answer.mutate("accept")} data-testid="approve-request">
          {t("v2.org.approve")}
        </Button>
        <Button variant="secondary" size="sm" className="flex-1" iconStart={<X size={16} />} loading={answer.isPending && answer.variables === "decline"} onClick={() => answer.mutate("decline")} data-testid="decline-request">
          {t("v2.org.decline")}
        </Button>
      </div>
    </m.li>
  );
}

/** People search → add. Used by games and groups. */
export function AddPlayer({ onPick, gameId, groupId, exclude = [] }: { onPick: (userId: string) => Promise<unknown>; gameId?: string; groupId?: string; exclude?: string[] }) {
  const { t } = useTranslation("play");
  const [q, setQ] = useState("");
  const res = usePeopleSearch(q);
  const add = useAction((p: { userId: string; name: string }) => onPick(p.userId), { gameId, groupId, ok: (_r, p) => t("v2.toast.added", { name: p.name }) });
  const list = (res.data ?? []).filter((p) => !exclude.includes(p.userId));
  return (
    <div className="flex flex-col gap-2">
      <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("v2.org.searchPlaceholder")} aria-label={t("v2.org.search")} data-testid="people-search" />
      {q.trim().length >= 2 && (
        <ul className="flex flex-col divide-y divide-line" aria-live="polite">
          {res.isLoading && <li className="py-2 text-sm text-ink-muted">{t("v2.searching")}</li>}
          {!res.isLoading && list.length === 0 && <li className="py-2 text-sm text-ink-muted">{t("v2.org.noMatches")}</li>}
          {list.map((p) => (
            <li key={p.userId} className="flex min-h-14 items-center gap-3">
              <Avatar name={p.displayName} size={32} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base text-ink">{p.displayName}</span>
                {p.areaLabel && <span className="block text-xs text-ink-muted">{p.areaLabel}</span>}
              </span>
              <Button size="sm" variant="secondary" iconStart={<UserPlus size={16} />} loading={add.isPending && add.variables?.userId === p.userId} onClick={() => add.mutate({ userId: p.userId, name: p.displayName })} data-testid="add-person">
                {t("v2.org.addShort")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EditGameDialog({ g, open, onOpenChange }: { g: GameDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const [date, setDate] = useState(g.localDate);
  const [time, setTime] = useState<string | null>(g.localTime);
  const [max, setMax] = useState(String(g.counts.max));
  const [note, setNote] = useState(g.note);
  const [weekly, setWeekly] = useState(!!g.recurrence);
  const save = useAction(
    () => {
      const [hh, mm] = (time ?? g.localTime).split(":").map(Number) as [number, number];
      const utc = zonedWallToUtc(date, hh * 60 + mm, g.timezone);
      const body: Record<string, unknown> = { note: note.trim(), maxPlayers: Math.max(2, Math.min(40, Number(max) || g.counts.max)) };
      if (utc !== null && new Date(utc).toISOString() !== new Date(g.startsAt).toISOString()) body.startsAt = new Date(utc).toISOString();
      if (weekly !== !!g.recurrence) body.recurrence = weekly ? { weekly: true } : null;
      return gameApi.patch(g.id, body);
    },
    { gameId: g.id, ok: t("v2.toast.saved"), onSuccess: () => onOpenChange(false) },
  );
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("v2.org.edit")}
      closeLabel={t("common:actions.close")}
      footer={
        <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="save-game">
          {t("common:actions.save")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("v2.create.when.date")}>
            <DatePicker value={new Date(`${date}T12:00:00`)} onChange={(d) => setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)} locale={i18n.language} placeholder={t("v2.create.when.pickDate")} />
          </Field>
          <Field label={t("v2.create.when.time")}>
            <TimePicker value={time} onChange={setTime} placeholder={t("v2.create.when.pickTime")} />
          </Field>
        </div>
        <Field label={t("v2.create.who.max")}>
          <Input inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} dir="ltr" />
        </Field>
        <Field label={t("v2.create.details.note")} optional={t("v2.optional")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={280} />
        </Field>
        <Toggle checked={weekly} onChange={setWeekly} label={t("v2.create.when.weekly")} />
      </div>
    </Dialog>
  );
}

function CancelDialog({ g, open, onOpenChange }: { g: GameDetail; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const [reason, setReason] = useState("");
  const cancel = useAction(() => gameApi.cancel(g.id, reason.trim()), { gameId: g.id, ok: t("v2.toast.cancelled"), onSuccess: () => onOpenChange(false) });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t("v2.org.cancelTitle")}
      description={t("v2.org.cancelText", { count: g.counts.in })}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("v2.org.keep")}
          </Button>
          <Button variant="danger" iconStart={<Trash size={18} />} loading={cancel.isPending} onClick={() => cancel.mutate(undefined)} data-testid="confirm-cancel">
            {t("v2.org.cancel")}
          </Button>
        </>
      }
    >
      <Field label={t("v2.org.reason")} optional={t("v2.optional")}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={280} />
      </Field>
    </Dialog>
  );
}

function MakeGroupDialog({ g, open, onOpenChange, onDone }: { g: GameDetail; open: boolean; onOpenChange: (o: boolean) => void; onDone: (id: string) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const [name, setName] = useState(g.title || g.place.name);
  const [wl, setWl] = useState(false);
  const mk = useAction(() => gameApi.makeGroup(g.id, { name: name.trim().slice(0, 40), includeWaitlist: wl }), {
    gameId: g.id,
    ok: t("v2.toast.groupCreated"),
    onSuccess: (r) => {
      onOpenChange(false);
      onDone(r.id);
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("v2.org.makeGroup")}
      description={t("v2.org.makeGroupText", { count: g.counts.in })}
      closeLabel={t("common:actions.close")}
      footer={
        <Button variant="primary" disabled={name.trim().length < 2} loading={mk.isPending} onClick={() => mk.mutate(undefined)} data-testid="confirm-make-group">
          {t("v2.group.create")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("v2.group.name")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} data-testid="make-group-name" />
        </Field>
        {g.counts.waitlist > 0 && <Toggle checked={wl} onChange={setWl} label={t("v2.org.includeWaitlist", { count: g.counts.waitlist })} />}
      </div>
    </Dialog>
  );
}

