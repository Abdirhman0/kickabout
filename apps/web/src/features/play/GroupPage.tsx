import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CalendarPlus, Check, DotsThreeVertical, X } from "@phosphor-icons/react";
import type { GroupDetail, GroupMemberDTO } from "@pw/contracts";
import { Avatar, Badge, Button, buttonClass, Card, Dialog, EmptyState, ErrorState, Field, GeneratedCrest, Menu, MenuContent, MenuItem, MenuTrigger, SegmentedControl, Skeleton, Textarea } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { AddPlayer } from "./GamePage.tsx";
import { ChatPanel } from "../chat/ChatPanel.tsx";
import { ShareButton, useShareLink } from "./share.tsx";
import { GroupLeague } from "./GroupLeague.tsx";
import { groupApi, useAction, useGroup, useGroupInvite, usePlayLive } from "./games-api.ts";
import { GameCard, PositionTag, Section, ShareBlock, Stagger } from "./ui.tsx";

export function GroupPage() {
  const { id } = useParams({ from: "/play/groups/$id" });
  usePlayLive();
  const { t } = useTranslation(["play", "common"]);
  const q = useGroup(id);
  useDocumentTitle(q.data?.name ?? t("v2.group.title"));
  if (q.isLoading)
    return (
      <div className="mx-auto max-w-[1040px] px-4 pt-8" aria-busy="true">
        <div className="flex items-center gap-4">
          <Skeleton className="size-20" rounded="lg" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        </div>
        <Skeleton className="mt-8 h-64 w-full" rounded="lg" />
      </div>
    );
  if (!q.data || q.data.deleted)
    return (
      <div className="mx-auto max-w-[880px] px-4 pt-8">
        <ErrorState text={t("v2.group.notFound")} retryLabel={t("v2.retry")} onRetry={() => void q.refetch()} />
      </div>
    );
  return <Group g={q.data} />;
}

function Group({ g }: { g: GroupDetail }) {
  const { t } = useTranslation(["play", "common"]);
  const { data: me } = useMe();
  const navigate = useNavigate();
  const org = g.myRole === "organizer" || g.myRole === "co_organizer";
  const owner = g.myRole === "organizer";
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [tab, setTab] = useState<"overview" | "league">("overview");
  const request = useAction(() => groupApi.request(g.id, msg.trim()), { groupId: g.id, ok: t("v2.toast.requestSent"), onSuccess: () => setAsk(false) });
  const cancelReq = useAction(() => groupApi.cancelRequest(g.id), { groupId: g.id, ok: t("v2.toast.requestCancelled") });
  const leave = useAction(() => groupApi.leave(g.id), { groupId: g.id, ok: t("v2.toast.leftGroup"), onSuccess: () => void navigate({ to: "/play" }) });
  const del = useAction(() => groupApi.remove(g.id), { groupId: g.id, ok: t("v2.toast.groupDeleted"), onSuccess: () => void navigate({ to: "/play" }) });
  const setVis = useAction((visibility: "public" | "invite_only") => groupApi.patch(g.id, { visibility }), { groupId: g.id, ok: t("v2.toast.saved") });

  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8" data-testid="group-page">
      <Link to="/play" className="mb-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeft aria-hidden size={16} className="rtl:-scale-x-100" />
        {t("v2.back.play")}
      </Link>
      <header className="flex flex-wrap items-center gap-4 desk:gap-6">
        <GeneratedCrest seed={g.crestSeed} code={g.shortCode} size={88} />
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl" data-testid="group-name">
            {g.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-base text-ink-muted">
            <span>{g.homeLabel}</span>
            <span>{t("v2.group.members", { count: g.memberCount })}</span>
            <Badge>{t(`v2.visibility.${g.visibility}`)}</Badge>
            {g.kind === "club" && <Badge tone="info">{t("v2.group.club")}</Badge>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {me && (g.visibility === "public" || g.myRole) && <ShareButton kind="group" id={g.id} title={g.name} size="md" />}
          {org && (
            <Link to="/play/games/new" className={buttonClass({ variant: "primary" })} data-testid="group-new-game">
              <CalendarPlus aria-hidden size={20} />
              {t("v2.group.newGame")}
            </Link>
          )}
          {!g.myRole && me && !g.myJoinRequest && (
            <Button variant="primary" onClick={() => setAsk(true)} data-testid="group-request">
              {t("v2.group.askToJoin")}
            </Button>
          )}
          {!g.myRole && g.myJoinRequest?.status === "pending" && (
            <Button variant="secondary" loading={cancelReq.isPending} onClick={() => cancelReq.mutate(undefined)} data-testid="group-cancel-request">
              {t("v2.game.cancelRequest")}
            </Button>
          )}
        </div>
      </header>
      {g.description && <p className="mt-4 max-w-[65ch] text-lg text-ink">{g.description}</p>}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="flex min-w-0 flex-col gap-8">
          {(g.myRole || g.visibility === "public") && me && (
            <SegmentedControl
              label={t("gl.tabs")}
              value={tab}
              onChange={setTab}
              options={[
                { value: "overview", label: t("gl.tab.overview"), "data-testid": "group-tab-overview" },
                { value: "league", label: t("gl.tab.league"), "data-testid": "group-tab-league" },
              ]}
            />
          )}
          {tab === "league" ? (
            <GroupLeague groupId={g.id} groupName={g.name} />
          ) : (
          <>
          {g.myRole && <ChatPanel kind="group" id={g.id} />}
          <Section title={t("v2.group.upcoming")} id="g-up" count={g.upcomingGames.length}>
            {g.upcomingGames.length === 0 ? (
              <Card tone="sunk" className="px-5">
                <EmptyState
                  text={org ? t("v2.group.noGamesOrg") : t("v2.group.noGames")}
                  action={
                    org ? (
                      <Link to="/play/games/new" className={buttonClass({ variant: "primary" })}>
                        {t("v2.group.newGame")}
                      </Link>
                    ) : undefined
                  }
                />
              </Card>
            ) : (
              <ul className="flex flex-col gap-3">
                {g.upcomingGames.map((x, i) => (
                  <Stagger key={x.id} i={i}>
                    <GameCard g={x} />
                  </Stagger>
                ))}
              </ul>
            )}
            {g.pastGameCount > 0 && <p className="text-sm text-ink-muted">{t("v2.group.past", { count: g.pastGameCount })}</p>}
          </Section>

          <Section title={t("v2.group.membersTitle")} id="g-mem" count={g.members.length}>
            {g.members.length === 0 ? (
              <p className="text-base text-ink-muted">{t("v2.group.hiddenMembers")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface px-4" data-testid="members">
                {g.members.map((mb) => (
                  <MemberRow key={mb.userId} g={g} mb={mb} meId={me?.id} />
                ))}
              </ul>
            )}
          </Section>
          </>
          )}
        </div>

        <aside className="flex flex-col gap-4">
          {org && (
            <Card className="p-4" data-testid="group-requests">
              <h2 className="mb-1 flex items-center gap-2 text-base font-semibold text-ink">
                {t("v2.org.requests")}
                {g.joinRequests.length > 0 && <Badge tone="action">{g.joinRequests.length}</Badge>}
              </h2>
              {g.joinRequests.length === 0 ? (
                <p className="text-sm text-ink-muted">{t("v2.org.noRequests")}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {g.joinRequests.map((r) => (
                    <GroupRequestRow key={r.id} g={g} r={r} />
                  ))}
                </ul>
              )}
            </Card>
          )}
          {org && (
            <Card className="p-4">
              <h2 className="mb-2 text-base font-semibold text-ink">{t("v2.org.add")}</h2>
              <AddPlayer onPick={(userId) => groupApi.add(g.id, userId)} groupId={g.id} exclude={g.members.map((x) => x.userId)} />
            </Card>
          )}
          {org && (
            <Card className="p-4" data-testid="group-coach">
              <h2 className="text-base font-semibold text-ink">{t("v2.coach.title")}</h2>
              <p className="mb-2 text-sm text-ink-muted">{t("v2.coach.text")}</p>
              <AddPlayer
                onPick={(userId) => groupApi.coach(g.id, userId)}
                groupId={g.id}
                exclude={g.members.filter((x) => x.role !== "player" || x.isCoach).map((x) => x.userId)}
              />
            </Card>
          )}
          {g.myRole && <InviteCard g={g} canRegenerate={org} />}
          {g.myRole && (
            <Card className="flex flex-col gap-3 p-4">
              <h2 className="text-base font-semibold text-ink">{t("v2.group.settings")}</h2>
              {org && (
                <>
                  <SegmentedControl
                    label={t("v2.group.visibility")}
                    value={g.visibility}
                    onChange={(v) => setVis.mutate(v)}
                    block
                    size="sm"
                    options={[
                      { value: "public", label: t("v2.visibility.public") },
                      { value: "invite_only", label: t("v2.visibility.invite_only") },
                    ]}
                  />
                  <p className="text-sm text-ink-muted">{t(`v2.visibility.${g.visibility}Hint`)}</p>
                </>
              )}
              <Button variant="secondary" loading={leave.isPending} onClick={() => leave.mutate(undefined)} data-testid="leave-group">
                {t("v2.group.leave")}
              </Button>
              {owner && (
                <Button variant="danger" onClick={() => setConfirmDel(true)} data-testid="delete-group">
                  {t("v2.group.delete")}
                </Button>
              )}
            </Card>
          )}
        </aside>
      </div>

      <Dialog
        open={ask}
        onOpenChange={setAsk}
        title={t("v2.group.askTitle", { name: g.name })}
        description={t("v2.group.askText")}
        closeLabel={t("common:actions.close")}
        footer={
          <Button variant="primary" loading={request.isPending} onClick={() => request.mutate(undefined)} data-testid="send-group-request">
            {t("v2.game.sendRequest")}
          </Button>
        }
      >
        <Field label={t("v2.game.message")} optional={t("v2.optional")}>
          <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={280} />
        </Field>
      </Dialog>
      <Dialog
        open={confirmDel}
        onOpenChange={setConfirmDel}
        size="sm"
        title={t("v2.group.deleteTitle")}
        description={t("v2.group.deleteText")}
        closeLabel={t("common:actions.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDel(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate(undefined)} data-testid="confirm-delete-group">
              {t("v2.group.delete")}
            </Button>
          </>
        }
      />
    </div>
  );
}

function MemberRow({ g, mb, meId }: { g: GroupDetail; mb: GroupMemberDTO; meId?: string }) {
  const { t } = useTranslation("play");
  const owner = g.myRole === "organizer";
  const co = g.myRole === "co_organizer";
  const self = mb.userId === meId;
  const role = useAction((r: "co_organizer" | "player") => groupApi.role(g.id, mb.userId, r), { groupId: g.id, ok: t("v2.toast.saved") });
  const transfer = useAction(() => groupApi.transfer(g.id, mb.userId), { groupId: g.id, ok: t("v2.toast.transferred", { name: mb.displayName }) });
  const remove = useAction(() => groupApi.removeMember(g.id, mb.userId), { groupId: g.id, ok: t("v2.toast.removed", { name: mb.displayName }) });
  const canRemove = !self && mb.role !== "organizer" && (owner || (co && mb.role === "player"));
  const menu = !self && (owner || canRemove);
  return (
    <li className="flex min-h-16 items-center gap-3 py-2" data-testid="member-row">
      <Avatar name={mb.displayName} size={40} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-medium text-ink">
          <Link to="/play/players/$id" params={{ id: mb.userId }} className="underline-offset-4 hover:text-brand hover:underline">
            {mb.displayName}
          </Link>
        </p>
        <div className="flex flex-wrap gap-1">
          {mb.positions.map((p) => (
            <PositionTag key={p} p={p} />
          ))}
        </div>
      </div>
      {mb.isCoach && <Badge tone="info">{t("v2.role.coach")}</Badge>}
      {mb.role !== "player" && !(mb.isCoach && mb.role === "co_organizer") && <Badge tone={mb.role === "organizer" ? "action" : "brand"}>{t(`v2.role.${mb.role}`)}</Badge>}
      {menu && (
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="sm" aria-label={t("v2.group.manage", { name: mb.displayName })} data-testid="member-menu">
              <DotsThreeVertical aria-hidden size={20} weight="bold" />
            </Button>
          </MenuTrigger>
          <MenuContent>
            {owner && mb.role === "player" && <MenuItem onSelect={() => role.mutate("co_organizer")}>{t("v2.group.promote")}</MenuItem>}
            {owner && mb.role === "co_organizer" && <MenuItem onSelect={() => role.mutate("player")}>{t("v2.group.demote")}</MenuItem>}
            {owner && <MenuItem onSelect={() => transfer.mutate(undefined)}>{t("v2.group.transfer")}</MenuItem>}
            {canRemove && (
              <MenuItem tone="danger" onSelect={() => remove.mutate(undefined)}>
                {t("v2.game.remove")}
              </MenuItem>
            )}
          </MenuContent>
        </Menu>
      )}
    </li>
  );
}

function GroupRequestRow({ g, r }: { g: GroupDetail; r: GroupDetail["joinRequests"][number] }) {
  const { t } = useTranslation("play");
  const answer = useAction((action: "accept" | "decline") => groupApi.answer(g.id, r.id, action), {
    groupId: g.id,
    ok: (_x, a) => t(a === "accept" ? "v2.toast.accepted" : "v2.toast.declined", { name: r.displayName }),
  });
  return (
    <li className="py-3" data-testid="group-request-row">
      <div className="flex items-center gap-3">
        <Avatar name={r.displayName} size={36} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-medium text-ink">{r.displayName}</p>
          {r.message && <p className="line-clamp-2 text-sm text-ink-muted">{r.message}</p>}
        </div>
      </div>
      <div className="mt-2 flex gap-2">
        <Button variant="brand" size="sm" className="flex-1" iconStart={<Check size={16} weight="bold" />} onClick={() => answer.mutate("accept")} data-testid="approve-group-request">
          {t("v2.org.approve")}
        </Button>
        <Button variant="secondary" size="sm" className="flex-1" iconStart={<X size={16} />} onClick={() => answer.mutate("decline")}>
          {t("v2.org.decline")}
        </Button>
      </div>
    </li>
  );
}

function InviteCard({ g, canRegenerate }: { g: GroupDetail; canRegenerate: boolean }) {
  const { t } = useTranslation("play");
  const inv = useGroupInvite(g.id, true);
  const qc = useQueryClient();
  const regen = useAction(() => groupApi.regenerate(g.id), {
    groupId: g.id,
    ok: t("v2.toast.newLink"),
    onSuccess: () => {
      void inv.refetch();
      void qc.invalidateQueries({ queryKey: ["share", "group", g.id] });
    },
  });
  const code = inv.data?.inviteCode ?? g.inviteCode;
  // a member's short link joins the group; regenerating the invite also replaces the short link
  const short = useShareLink("group", g.id);
  const url = short.data?.url ?? (code ? `${window.location.origin}/play/groups/join/${code}` : null);
  return (
    <Card className="p-4">
      <h2 className="mb-3 text-base font-semibold text-ink">{t("v2.org.invite")}</h2>
      {url ? <ShareBlock url={url} title={g.name} qrLabel={t("v2.share.qrGroup", { name: g.name })} stacked /> : <Skeleton className="h-40 w-full" />}
      {canRegenerate && (
        <Button variant="ghost" size="sm" className="mt-2" loading={regen.isPending} onClick={() => regen.mutate(undefined)}>
          {t("v2.group.regenerate")}
        </Button>
      )}
    </Card>
  );
}

/** /play/groups/join/$code — joins by invite code, then opens the group. */
export function JoinGroupPage() {
  const { code } = useParams({ from: "/play/groups/join/$code" });
  const { t } = useTranslation("play");
  const { data: me, isLoading } = useMe();
  const navigate = useNavigate();
  const join = useAction(() => groupApi.joinByCode(code), { ok: t("v2.toast.joinedGroup"), onSuccess: (g) => void navigate({ to: "/play/groups/$id", params: { id: g.id }, replace: true }) });
  useEffect(() => {
    if (me && join.isIdle) join.mutate(undefined);
  }, [me, join]);
  if (isLoading || join.isPending) return <div className="p-8" aria-busy="true" />;
  if (!me)
    return (
      <div className="mx-auto max-w-[560px] px-4 pt-10">
        <EmptyState
          title={t("v2.group.inviteTitle")}
          text={t("v2.group.inviteLogin")}
          action={
            <Link to="/auth/login" search={{ next: `/play/groups/join/${code}` }} className={buttonClass({ variant: "primary" })}>
              {t("v2.home.login")}
            </Link>
          }
        />
      </div>
    );
  return (
    <div className="mx-auto max-w-[560px] px-4 pt-10">
      <EmptyState text={t("v2.group.inviteBad")} action={<Link to="/play" className={buttonClass({ variant: "secondary" })}>{t("v2.back.play")}</Link>} />
    </div>
  );
}
