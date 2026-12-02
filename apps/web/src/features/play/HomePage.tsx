import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AnimatePresence, m } from "motion/react";
import { CalendarPlus, CaretDown, MapPinPlus, MapTrifold, Plus, Ranking, SoccerBall, Storefront, Sword, Trophy, UsersThree } from "@phosphor-icons/react";
import type { GameFormat, GameLevel } from "@pw/contracts";
import { Button, buttonClass, Card, Chip, cx, Dialog, EmptyState, ErrorState, Field, Input, Select, SegmentedControl, useIsMobile } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { usePitches } from "./api.ts";
import { useArea, useQuickAreas } from "./area.ts";
import { ExtrasZone } from "./extras-slot.tsx";
import { groupApi, useAction, useGamesNearby, useGroupsNearby, useMyGames, usePlayLive, type GameFilters } from "./games-api.ts";
import { PlayMap, type MapPin } from "./LazyMap.tsx";
import { AddPlaceDialog, PlaceSheet, usePlaces } from "./places.tsx";
import { PlayersNeededStrip } from "./GameDay.tsx";
import { GameCard, GameCardSkeleton, GroupCard, GroupCardSkeleton, Section, Stagger } from "./ui.tsx";

const FORMATS: GameFormat[] = ["F5", "F6", "F7", "F8", "F11"];
const LEVELS: GameLevel[] = ["casual", "mixed", "competitive"];

function AreaPicker({ onPick, compact }: { onPick: (a: { lat: number; lng: number; label: string }) => void; compact?: boolean }) {
  const { t } = useTranslation("play");
  const areas = useQuickAreas();
  return (
    <div className="flex flex-col gap-3" data-testid="area-picker">
      {!compact && <p className="text-base text-ink-muted">{t("v2.home.pickArea")}</p>}
      <div className="flex flex-wrap gap-2">
        {areas.map((a) => (
          <Chip key={a.key} onClick={() => onPick({ lat: a.lat, lng: a.lng, label: a.label })}>
            {a.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function NewGroupDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [vis, setVis] = useState<"public" | "invite_only">("public");
  const create = useAction((b: { name: string; visibility: "public" | "invite_only" }) => groupApi.create(b), {
    ok: t("v2.toast.groupCreated"),
    onSuccess: (g) => {
      onOpenChange(false);
      void navigate({ to: "/play/groups/$id", params: { id: g.id } });
    },
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("v2.group.newTitle")}
      description={t("v2.group.newText")}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button variant="primary" loading={create.isPending} disabled={name.trim().length < 2} onClick={() => create.mutate({ name: name.trim(), visibility: vis })} data-testid="create-group">
            {t("v2.group.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("v2.group.name")} hint={t("v2.group.nameHint")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={t("v2.group.namePlaceholder")} data-testid="group-name" />
        </Field>
        <SegmentedControl
          label={t("v2.group.visibility")}
          value={vis}
          onChange={setVis}
          block
          options={[
            { value: "public", label: t("v2.visibility.public") },
            { value: "invite_only", label: t("v2.visibility.invite_only") },
          ]}
        />
        <p className="text-sm text-ink-muted">{t(`v2.visibility.${vis}Hint`)}</p>
      </div>
    </Dialog>
  );
}

export function PlayHomePage() {
  const { t } = useTranslation(["play", "common"]);
  usePlayLive();
  useDocumentTitle(t("v2.home.title"));
  const mobile = useIsMobile();
  const navigate = useNavigate();
  const { area, loggedIn, loading, setArea } = useArea();
  const [filters, setFilters] = useState<GameFilters>({ days: 7, radiusKm: 15 });
  const [mapOpen, setMapOpen] = useState(false);
  const [changeArea, setChangeArea] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const on = loggedIn ? area : null;
  const games = useGamesNearby(on, filters);
  const groups = useGroupsNearby(on, filters.radiusKm);
  const mine = useMyGames(loggedIn);
  const pitches = usePitches(on, Math.min(filters.radiusKm, 15));
  const places = usePlaces(on, Math.max(filters.radiusKm, 25));
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [addPlace, setAddPlace] = useState(false);
  const openPlace = (places.data ?? []).find((p) => p.id === placeId) ?? null;

  const next = useMemo(() => (mine.data ?? []).filter((g) => g.myStatus === "in" && g.status !== "cancelled" && Date.parse(g.endsAt) > Date.now()).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0], [mine.data]);
  const nearbyGames = (games.data ?? []).filter((g) => g.id !== next?.id);

  const pins: MapPin[] = useMemo(() => {
    const out: MapPin[] = [];
    for (const g of games.data ?? []) out.push({ id: `g:${g.id}`, kind: "game", lat: g.place.location.lat, lng: g.place.location.lng, label: g.counts.freeSpots > 0 ? String(g.counts.freeSpots) : "", muted: g.counts.freeSpots <= 0 });
    for (const g of groups.data ?? []) out.push({ id: `c:${g.id}`, kind: "group", lat: g.areaPoint.lat, lng: g.areaPoint.lng, crestSeed: g.crestSeed, code: g.shortCode });
    for (const p of pitches.data ?? []) out.push({ id: `p:${p.id}`, kind: "pitch", lat: p.location.lat, lng: p.location.lng });
    for (const p of places.data ?? []) out.push({ id: `l:${p.id}`, kind: "place", lat: p.location.lat, lng: p.location.lng });
    if (area) out.push({ id: "home", kind: "home", lat: area.lat, lng: area.lng });
    return out;
  }, [games.data, groups.data, pitches.data, places.data, area]);

  const onPin = (id: string) => {
    const [k, v] = [id.slice(0, 1), id.slice(2)];
    if (k === "g") void navigate({ to: "/play/games/$id", params: { id: v } });
    else if (k === "c") void navigate({ to: "/play/groups/$id", params: { id: v } });
    else if (k === "p") void navigate({ to: "/play/pitches/$id", params: { id: v } });
    else if (k === "l") setPlaceId(v);
  };

  const map = area ? (
    <PlayMap center={area} zoom={12} pins={pins} onPinClick={onPin} ariaLabel={t("v2.home.mapLabel", { area: area.label })} className="h-full w-full" />
  ) : null;

  const setF = <K extends keyof GameFilters>(k: K, v: GameFilters[K]) => setFilters((f) => ({ ...f, [k]: v }));
  const anyGames = (games.data?.length ?? 0) > 0;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8">
      {/* header: where am I, one primary action */}
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{area ? t("v2.home.titleIn", { area: area.label || t("v2.home.yourArea") }) : t("v2.home.title")}</h1>
          <p className="mt-1.5 text-lg text-ink-muted">{t("v2.home.lead")}</p>
          {area && (
            <button type="button" onClick={() => setChangeArea((v) => !v)} aria-expanded={changeArea} className="mt-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-brand hover:underline underline-offset-4" data-testid="change-area">
              {t("v2.home.changeArea")}
              <CaretDown aria-hidden size={14} className={cx("transition-transform", changeArea && "rotate-180")} />
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5 desk:flex desk:flex-wrap desk:items-center">
          <Link to="/play/league" className={buttonClass({ variant: "secondary", size: "lg" })} data-testid="open-league">
            <Ranking aria-hidden size={22} />
            {t("league:open")}
          </Link>
          <Link to="/play/cups" className={buttonClass({ variant: "secondary", size: "lg" })} data-testid="open-cups">
            <Trophy aria-hidden size={22} />
            {t("v2.home.cups")}
          </Link>
          {loggedIn && (
            <Link to="/play/games/new" className={cx(buttonClass({ variant: "primary", size: "lg" }), "order-first col-span-2 desk:order-last")} data-testid="start-game">
              <CalendarPlus aria-hidden size={22} />
              {t("v2.home.startGame")}
            </Link>
          )}
        </div>
      </header>
      {changeArea && (
        <Card className="mb-5 p-4">
          <AreaPicker
            compact
            onPick={(a) => {
              setArea(a);
              setChangeArea(false);
            }}
          />
        </Card>
      )}

      {!area && !loading ? (
        <Card className="p-6">
          <h2 className="mb-3 text-xl font-semibold text-ink">{t("v2.home.whereTitle")}</h2>
          <AreaPicker onPick={setArea} />
        </Card>
      ) : (
        <>
          {/* map: top band on desktop, collapsible panel on phones */}
          {mobile ? (
            <div className="mb-4">
              <Button variant="secondary" block iconStart={<MapTrifold size={20} />} onClick={() => setMapOpen((o) => !o)} aria-expanded={mapOpen} aria-controls="play-map-panel" data-testid="toggle-map">
                {mapOpen ? t("v2.home.hideMap") : t("v2.home.showMap")}
              </Button>
              <AnimatePresence initial={false}>
                {mapOpen && (
                  <m.div
                    id="play-map-panel"
                    key="map"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 320, opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ type: "spring", stiffness: 320, damping: 34 }}
                    className="mt-3 overflow-hidden rounded-lg border border-line"
                  >
                    {map}
                  </m.div>
                )}
              </AnimatePresence>
              {loggedIn && mapOpen && (
                <Button variant="ghost" size="sm" className="mt-2" iconStart={<MapPinPlus size={18} />} onClick={() => setAddPlace(true)} data-testid="add-place">
                  {t("v2.places.add")}
                </Button>
              )}
            </div>
          ) : (
            <div className="relative mb-5 h-[340px] overflow-hidden rounded-lg border border-line bg-surface-2">
              {map}
              <MapLegend />
              {loggedIn && (
                <Button variant="secondary" size="sm" className="absolute end-3 top-3 z-10 me-10" iconStart={<MapPinPlus size={18} />} onClick={() => setAddPlace(true)} data-testid="add-place">
                  {t("v2.places.add")}
                </Button>
              )}
            </div>
          )}

          {!loggedIn ? (
            <Card className="p-6" data-testid="login-prompt">
              <EmptyState
                className="py-0"
                icon={<SoccerBall size={24} weight="duotone" />}
                title={t("v2.home.loginTitle", { area: area?.label ?? "" })}
                text={t("v2.home.loginText")}
                action={
                  <Link to="/auth/login" search={{ next: "/play" }} className={buttonClass({ variant: "primary" })}>
                    {t("v2.home.login")}
                  </Link>
                }
              />
            </Card>
          ) : (
            <div className="flex flex-col gap-8">
              {/* filters */}
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("v2.filters.label")} data-testid="filters">
                <SegmentedControl
                  label={t("v2.filters.date")}
                  value={String(filters.days) as "1" | "3" | "7" | "14"}
                  onChange={(v) => setF("days", Number(v) as GameFilters["days"])}
                  size="sm"
                  className="[&_button]:whitespace-nowrap"
                  options={[
                    { value: "1", label: t("v2.filters.today") },
                    { value: "3", label: t("v2.filters.days3") },
                    { value: "7", label: t("v2.filters.week") },
                    { value: "14", label: t("v2.filters.weeks2") },
                  ]}
                />
                <Select aria-label={t("v2.filters.distance")} value={filters.radiusKm} onChange={(e) => setF("radiusKm", Number(e.target.value))} className="!w-auto min-w-28" data-testid="filter-distance">
                  {[3, 5, 10, 15, 25, 50].map((r) => (
                    <option key={r} value={r}>
                      {t("v2.filters.within", { n: r })}
                    </option>
                  ))}
                </Select>
                <Select aria-label={t("v2.filters.format")} value={filters.format ?? ""} onChange={(e) => setF("format", (e.target.value || undefined) as GameFormat | undefined)} className="!w-auto min-w-32">
                  <option value="">{t("v2.filters.anyFormat")}</option>
                  {FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {t(`format.${f}`)}
                    </option>
                  ))}
                </Select>
                <Select aria-label={t("v2.filters.level")} value={filters.level ?? ""} onChange={(e) => setF("level", (e.target.value || undefined) as GameLevel | undefined)} className="!w-auto min-w-32">
                  <option value="">{t("v2.filters.anyLevel")}</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {t(`v2.level.${l}`)}
                    </option>
                  ))}
                </Select>
                <Chip selected={!!filters.freeSpots} onClick={() => setF("freeSpots", !filters.freeSpots)}>
                  {t("v2.filters.freeSpots")}
                </Chip>
              </div>

              <PlayersNeededStrip />

              {next && (
                <Section title={t("v2.home.next")} id="sec-next">
                  <div data-testid="next-game">
                    <GameCard g={next} highlight />
                  </div>
                </Section>
              )}

              <Section title={t("v2.home.gamesNear")} id="sec-games" count={nearbyGames.length}>
                {games.isLoading ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {[0, 1, 2, 3].map((i) => (
                      <GameCardSkeleton key={i} />
                    ))}
                  </div>
                ) : games.isError ? (
                  <ErrorState text={t("errors.generic")} retryLabel={t("v2.retry")} onRetry={() => void games.refetch()} />
                ) : nearbyGames.length === 0 ? (
                  <Card tone="sunk" className="px-5">
                    <EmptyState
                      icon={<CalendarPlus size={24} weight="duotone" />}
                      text={anyGames ? t("v2.home.onlyYours") : t("v2.home.noGames", { area: area?.label ?? "" })}
                      action={
                        <Link to="/play/games/new" className={buttonClass({ variant: "primary" })}>
                          {t("v2.home.startGame")}
                        </Link>
                      }
                    />
                  </Card>
                ) : (
                  <ul className="grid gap-3 md:grid-cols-2" data-testid="games-list">
                    {nearbyGames.map((g, i) => (
                      <Stagger key={g.id} i={i}>
                        <GameCard g={g} />
                      </Stagger>
                    ))}
                  </ul>
                )}
              </Section>

              <ExtrasZone surface="playHome" />

              <Section
                title={t("v2.home.groupsNear")}
                id="sec-groups"
                count={groups.data?.length}
                action={
                  <Button variant="ghost" size="sm" iconStart={<Plus size={16} weight="bold" />} onClick={() => setNewGroup(true)} data-testid="new-group">
                    {t("v2.group.start")}
                  </Button>
                }
              >
                {groups.isLoading ? (
                  <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                    {[0, 1, 2].map((i) => (
                      <GroupCardSkeleton key={i} />
                    ))}
                  </div>
                ) : (groups.data?.length ?? 0) === 0 ? (
                  <Card tone="sunk" className="px-5">
                    <EmptyState
                      icon={<UsersThree size={24} weight="duotone" />}
                      text={t("v2.home.noGroups")}
                      action={
                        <Button variant="secondary" onClick={() => setNewGroup(true)}>
                          {t("v2.group.start")}
                        </Button>
                      }
                    />
                  </Card>
                ) : (
                  <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" data-testid="groups-list">
                    {groups.data!.map((g, i) => (
                      <Stagger key={g.id} i={i}>
                        <GroupCard g={g} />
                      </Stagger>
                    ))}
                  </ul>
                )}
              </Section>

              <nav aria-label={t("v2.home.more")} className="grid gap-3 sm:grid-cols-3">
                <MoreLink to="/play/people" icon={<UsersThree size={24} weight="duotone" />} title={t("v2.home.people")} text={t("v2.home.peopleText")} testId="link-people" />
                <MoreLink to="/play/pitches" icon={<Storefront size={24} weight="duotone" />} title={t("v2.home.book")} text={t("v2.home.bookText")} testId="link-pitches" />
                <MoreLink to="/play/club" icon={<Sword size={24} weight="duotone" />} title={t("v2.home.club")} text={t("v2.home.clubText")} testId="link-club" />
              </nav>
            </div>
          )}
        </>
      )}
      <NewGroupDialog open={newGroup} onOpenChange={setNewGroup} />
      {area && <AddPlaceDialog open={addPlace} onOpenChange={setAddPlace} center={area} />}
      <PlaceSheet place={openPlace} onOpenChange={(o) => !o && setPlaceId(null)} />
    </div>
  );
}

function MoreLink({ to, icon, title, text, testId }: { to: "/play/people" | "/play/pitches" | "/play/club"; icon: ReactNode; title: string; text: string; testId: string }) {
  return (
    <Link to={to} data-testid={testId} className="flex min-h-20 items-start gap-3 rounded-lg border border-line bg-surface p-4 outline-none transition-colors hover:border-line-strong/60 focus-visible:outline-2 focus-visible:outline-focus">
      <span aria-hidden className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-base font-semibold text-ink">{title}</span>
        <span className="block text-sm text-ink-muted">{text}</span>
      </span>
    </Link>
  );
}

function MapLegend() {
  const { t } = useTranslation("play");
  return (
    <div aria-hidden className="pointer-events-none absolute bottom-9 start-3 flex flex-wrap gap-3 rounded-md border border-line bg-surface/95 px-3 py-2 text-xs text-ink">
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-full border-2 border-surface bg-action ring-1 ring-line" />
        {t("v2.legend.game")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-ink" />
        {t("v2.legend.group")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-full bg-brand" />
        {t("v2.legend.pitch")}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="size-3 rounded-full border-2 border-surface bg-info ring-1 ring-info" />
        {t("v2.legend.place")}
      </span>
    </div>
  );
}
