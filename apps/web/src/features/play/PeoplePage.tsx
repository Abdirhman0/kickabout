import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { EnvelopeSimple, Lock, UsersThree } from "@phosphor-icons/react";
import type { PersonNearbyDTO, PositionHint } from "@pw/contracts";
import { Avatar, Button, buttonClass, Card, Chip, Dialog, EmptyState, Select, Skeleton, Toggle } from "@pw/ui";
import { useAuthActions, useMe } from "../../lib/auth.ts";
import { Page } from "../../shell/Page.tsx";
import { useArea } from "./area.ts";
import { gameApi, peopleApi, useAction, useMyGames, usePeopleNearby, usePlayLive, usePlayProfile } from "./games-api.ts";
import { POSITIONS, PositionTag, Stagger } from "./ui.tsx";

export function PeoplePage() {
  const { t } = useTranslation(["play", "common"]);
  usePlayLive();
  const { data: me, isLoading } = useMe();
  const { area } = useArea();
  const [radius, setRadius] = useState(10);
  const [pos, setPos] = useState<PositionHint | "">("");
  const [invite, setInvite] = useState<PersonNearbyDTO | null>(null);
  const people = usePeopleNearby(area, radius, pos || undefined, !!me);
  if (isLoading) return <div className="p-6" aria-busy="true" />;
  if (!me)
    return (
      <Page title={t("v2.people.title")} width="sm">
        <EmptyState
          text={t("v2.people.login")}
          action={
            <Link to="/auth/login" search={{ next: "/play/people" }} className={buttonClass({ variant: "primary" })}>
              {t("v2.home.login")}
            </Link>
          }
        />
      </Page>
    );
  const list = (people.data ?? []).filter((p) => p.userId !== me.id);
  return (
    <Page title={t("v2.people.title")} lead={t("v2.people.lead", { area: area?.label ?? "" })} width="lg" back={{ to: "/play", label: t("v2.back.play") }}>
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <section aria-labelledby="ppl-h" className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="ppl-h" className="text-xl font-semibold text-ink">
              {t("v2.people.available")}
            </h2>
            <div className="flex gap-2">
              <Select aria-label={t("v2.filters.distance")} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="!w-auto">
                {[3, 5, 10, 25].map((r) => (
                  <option key={r} value={r}>
                    {t("v2.filters.within", { n: r })}
                  </option>
                ))}
              </Select>
              <Select aria-label={t("v2.people.position")} value={pos} onChange={(e) => setPos(e.target.value as PositionHint | "")} className="!w-auto">
                <option value="">{t("v2.people.anyPosition")}</option>
                {POSITIONS.map((p) => (
                  <option key={p} value={p}>
                    {t(`v2.pos.${p}`)}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          {!area ? (
            <EmptyState text={t("v2.people.noArea")} action={<Link to="/play" className={buttonClass({ variant: "secondary" })}>{t("v2.back.play")}</Link>} />
          ) : people.isLoading ? (
            [0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)
          ) : list.length === 0 ? (
            <Card tone="sunk" className="px-5">
              <EmptyState icon={<UsersThree size={24} weight="duotone" />} text={t("v2.people.empty")} />
            </Card>
          ) : (
            <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface px-4" data-testid="people-list">
              {list.map((p, i) => (
                <Stagger key={p.userId} i={i} className="flex min-h-16 flex-wrap items-center gap-3 py-2.5 sm:flex-nowrap sm:py-2">
                  <Avatar name={p.displayName} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-medium text-ink">
                      <Link to="/play/players/$id" params={{ id: p.userId }} className="underline-offset-4 hover:text-brand hover:underline">
                        {p.displayName}
                      </Link>
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
                      {p.areaLabel && <span>{p.areaLabel}</span>}
                      <span className="tabular-nums">
                        {t("v2.km", { n: p.distanceKm })}
                      </span>
                      {p.preferredPositions.map((x) => (
                        <PositionTag key={x} p={x} />
                      ))}
                    </p>
                  </div>
                  <div className="flex basis-full items-center justify-end gap-1.5 sm:basis-auto sm:shrink-0">
                    <Link to="/play/players/$id" params={{ id: p.userId }} className={buttonClass({ variant: "ghost", size: "sm" })} data-testid={`view-player-card-${p.userId}`}>
                      {t("v2.card.viewCard")}
                    </Link>
                    <Button size="sm" variant="secondary" iconStart={<EnvelopeSimple size={16} />} onClick={() => setInvite(p)} data-testid="invite-person">
                      {t("v2.people.invite")}
                    </Button>
                  </div>
                </Stagger>
              ))}
            </ul>
          )}
        </section>
        <MyAvailability />
      </div>
      <InviteDialog person={invite} onClose={() => setInvite(null)} />
    </Page>
  );
}

function MyAvailability() {
  const { t } = useTranslation("play");
  const { data: me } = useMe();
  const { update } = useAuthActions();
  const prof = usePlayProfile(true);
  const [positions, setPositions] = useState<PositionHint[]>([]);
  const [level, setLevel] = useState<number | null>(null);
  useEffect(() => {
    if (prof.data) {
      setPositions(prof.data.preferredPositions);
      setLevel(prof.data.selfLevel);
    }
  }, [prof.data]);
  const save = useAction(() => peopleApi.saveProfile({ preferredPositions: positions, selfLevel: level }), { ok: t("v2.toast.saved"), onSuccess: () => void prof.refetch() });
  const toggle = (p: PositionHint) => setPositions((s) => (s.includes(p) ? s.filter((x) => x !== p) : s.length < 4 ? [...s, p] : s));
  return (
    <Card className="flex flex-col gap-4 self-start p-5" data-testid="my-availability">
      <h2 className="text-lg font-semibold text-ink">{t("v2.people.me")}</h2>
      <Toggle
        checked={!!me?.availableAsGuest}
        onChange={(v) => update.mutate({ availableAsGuest: v })}
        label={t("v2.people.availableToggle")}
        description={t("v2.people.availableHint")}
      />
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-ink">{t("v2.people.myPositions")}</span>
        <div className="flex flex-wrap gap-2">
          {POSITIONS.map((p) => (
            <Chip key={p} selected={positions.includes(p)} onClick={() => toggle(p)}>
              {t(`v2.pos.${p}`)}
            </Chip>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium text-ink">
          {t("v2.people.myLevel")}
          <Lock aria-hidden size={14} />
        </span>
        <div className="flex gap-1.5" role="radiogroup" aria-label={t("v2.people.myLevel")}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={level === n}
              onClick={() => setLevel(level === n ? null : n)}
              className={`size-11 rounded-full border font-score text-lg font-bold tabular-nums ${level === n ? "border-ink bg-ink text-bg" : "border-line-strong/60 text-ink hover:border-ink"}`}
            >
              {n}
            </button>
          ))}
        </div>
        <p className="text-sm text-ink-muted">{t("v2.people.levelPrivate")}</p>
      </div>
      <Button variant="brand" loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="save-profile">
        {t("v2.people.save")}
      </Button>
    </Card>
  );
}

function InviteDialog({ person, onClose }: { person: PersonNearbyDTO | null; onClose: () => void }) {
  const { t } = useTranslation(["play", "common"]);
  const mine = useMyGames(!!person);
  const games = (mine.data ?? []).filter((g) => g.canManage && g.status !== "cancelled" && Date.parse(g.startsAt) > Date.now());
  const inv = useAction((gameId: string) => gameApi.invite(gameId, [person!.userId]), { ok: t("v2.toast.invited", { name: person?.displayName ?? "" }), onSuccess: onClose });
  return (
    <Dialog open={!!person} onOpenChange={(o) => !o && onClose()} title={t("v2.people.inviteTitle", { name: person?.displayName ?? "" })} closeLabel={t("common:actions.close")}>
      {games.length === 0 ? (
        <EmptyState className="py-2" text={t("v2.people.noOwnGames")} action={<Link to="/play/games/new" className={buttonClass({ variant: "primary" })}>{t("v2.home.startGame")}</Link>} />
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {games.map((g) => (
            <li key={g.id} className="flex min-h-14 items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium text-ink">{g.title || g.place.name}</span>
                <span className="block text-sm text-ink-muted tabular-nums" dir="ltr">
                  {g.localDate} {g.localTime}
                </span>
              </span>
              <Button size="sm" variant="primary" loading={inv.isPending && inv.variables === g.id} onClick={() => inv.mutate(g.id)}>
                {t("v2.people.inviteShort")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
