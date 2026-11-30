import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CalendarCheck, Crown, DiceFive, Plus, Trash, Trophy } from "@phosphor-icons/react";
import { Badge, Button, Card, Chip, cx, Dialog, Field, GeneratedCrest, Input, SegmentedControl, Tabs, toast } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useArea } from "./area.ts";
import {
  computeStandings,
  createCup,
  cupChampion,
  groupFinished,
  loadCups,
  matchWinner,
  nextMatchForTeam,
  saveCups,
  setMatchScore,
  type Cup,
  type CupMatch,
  type CupTeam,
} from "./cups-model.ts";
import { useGroupsNearby } from "./games-api.ts";

function TeamBadge({ team, placeholder, size = 28, highlight }: { team?: CupTeam; placeholder?: string; size?: number; highlight?: boolean }) {
  const { t } = useTranslation("play");
  if (!team) {
    return (
      <span className="inline-flex items-center gap-2 text-sm text-ink-muted">
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong text-[10px] font-semibold">
          {placeholder ?? "?"}
        </span>
        <span className="truncate">{placeholder ?? t("v2.cups.tbd")}</span>
      </span>
    );
  }
  return (
    <span className={cx("inline-flex min-w-0 items-center gap-2", highlight ? "font-semibold text-brand" : "text-ink")}>
      <GeneratedCrest seed={team.seed} code={team.code} size={size} />
      <span className="truncate">{team.name}</span>
    </span>
  );
}

function StandingsTable({ cup, group, focusTeamId }: { cup: Cup; group: "A" | "B"; focusTeamId: string | null }) {
  const { t } = useTranslation("play");
  const rows = useMemo(() => computeStandings(cup, group), [cup, group]);
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between border-b border-line bg-surface-2/60 px-4 py-3">
        <h3 className="text-base font-semibold text-ink">{t("v2.cups.group", { group })}</h3>
        <Badge tone="brand">{t("v2.cups.topAdvance")}</Badge>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-start text-sm">
          <thead>
            <tr className="border-b border-line text-xs uppercase tracking-wide text-ink-muted">
              <th className="w-9 px-3 py-2.5 text-center">#</th>
              <th className="px-2 py-2.5 text-start">{t("v2.cups.cols.team")}</th>
              <th className="w-9 px-2 py-2.5 text-center">{t("v2.cups.cols.played")}</th>
              <th className="w-9 px-2 py-2.5 text-center">{t("v2.cups.cols.won")}</th>
              <th className="w-9 px-2 py-2.5 text-center">{t("v2.cups.cols.drawn")}</th>
              <th className="w-9 px-2 py-2.5 text-center">{t("v2.cups.cols.lost")}</th>
              <th className="w-11 px-2 py-2.5 text-center">{t("v2.cups.cols.gd")}</th>
              <th className="w-12 px-3 py-2.5 text-center font-semibold text-ink">{t("v2.cups.cols.pts")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r, i) => {
              const qualifies = i < 2;
              const focused = focusTeamId === r.team.id;
              return (
                <tr key={r.team.id} className={cx(focused && "bg-brand-soft/40", !focused && qualifies && "bg-brand-soft/15")}>
                  <td className="relative px-3 py-2.5 text-center font-mono text-xs font-semibold text-ink-muted">
                    {qualifies && <span aria-hidden className="absolute inset-y-1 start-0 w-1 rounded-e bg-brand" />}
                    {i + 1}
                  </td>
                  <td className="max-w-[200px] px-2 py-2.5">
                    <TeamBadge team={r.team} size={26} highlight={focused} />
                  </td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.played}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.won}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.drawn}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.lost}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                  <td className="px-3 py-2.5 text-center font-display text-xl font-bold tabular-nums text-ink">{r.pts}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function MatchRow({
  match,
  teamsById,
  focusTeamId,
  onSave,
}: {
  match: CupMatch;
  teamsById: Map<string, CupTeam>;
  focusTeamId: string | null;
  onSave: (matchId: string, h: number, a: number) => void;
}) {
  const { t } = useTranslation("play");
  const home = match.homeId ? teamsById.get(match.homeId) : undefined;
  const away = match.awayId ? teamsById.get(match.awayId) : undefined;
  const [hStr, setHStr] = useState(match.homeGoals === null ? "" : String(match.homeGoals));
  const [aStr, setAStr] = useState(match.awayGoals === null ? "" : String(match.awayGoals));

  const knockout = match.stage !== "group";
  const ready = Boolean(home && away);
  const focused = Boolean(focusTeamId && (match.homeId === focusTeamId || match.awayId === focusTeamId));
  const winnerId = matchWinner(match);

  const commit = (hVal: number, aVal: number) => {
    if (knockout && hVal === aVal) {
      toast.error(t("v2.cups.drawNotAllowed"));
      return;
    }
    onSave(match.id, hVal, aVal);
  };

  const handleSave = () => {
    const h = Number.parseInt(hStr, 10);
    const a = Number.parseInt(aStr, 10);
    if (Number.isNaN(h) || Number.isNaN(a) || h < 0 || a < 0) return;
    commit(h, a);
  };

  const handleSimulate = () => {
    let h = Math.floor(Math.random() * 5);
    const a = Math.floor(Math.random() * 5);
    if (knockout && h === a) h += 1;
    setHStr(String(h));
    setAStr(String(a));
    commit(h, a);
  };

  return (
    <Card className={cx("flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between", focused && "border-brand bg-brand-soft/15")}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {match.group && <Badge tone="neutral">{match.group}</Badge>}
        <div className="grid min-w-0 flex-1 grid-cols-[1fr_auto_1fr] items-center gap-2">
          <div className={cx("min-w-0", winnerId && winnerId !== match.homeId && "opacity-60")}>
            <TeamBadge team={home} placeholder={match.homePlaceholder} highlight={focusTeamId === match.homeId} />
          </div>
          <span className="text-xs font-semibold uppercase text-ink-muted">{t("v2.cups.vs")}</span>
          <div className={cx("min-w-0 justify-self-end", winnerId && winnerId !== match.awayId && "opacity-60")}>
            <TeamBadge team={away} placeholder={match.awayPlaceholder} highlight={focusTeamId === match.awayId} />
          </div>
        </div>
      </div>

      {ready && (
        <div className="flex shrink-0 items-center justify-end gap-1.5" dir="ltr">
          <input
            type="number"
            min={0}
            max={20}
            aria-label={`${home?.name ?? "Home"} score`}
            value={hStr}
            onChange={(e) => setHStr(e.target.value)}
            className="h-9 w-12 rounded-md border border-line-strong bg-surface text-center font-display text-lg font-bold tabular-nums text-ink focus:border-focus focus:outline-none"
          />
          <span className="font-display text-lg font-bold text-ink-muted">–</span>
          <input
            type="number"
            min={0}
            max={20}
            aria-label={`${away?.name ?? "Away"} score`}
            value={aStr}
            onChange={(e) => setAStr(e.target.value)}
            className="h-9 w-12 rounded-md border border-line-strong bg-surface text-center font-display text-lg font-bold tabular-nums text-ink focus:border-focus focus:outline-none"
          />
          <Button size="sm" variant="secondary" onClick={handleSave} disabled={hStr === "" || aStr === ""}>
            {t("v2.cups.save")}
          </Button>
          <Button size="sm" variant="ghost" onClick={handleSimulate} title={t("v2.cups.simulate")} aria-label={t("v2.cups.simulate")}>
            <DiceFive aria-hidden size={18} />
          </Button>
        </div>
      )}
    </Card>
  );
}

function CreateCupDialog({
  open,
  onOpenChange,
  nearbyGroupNames,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  nearbyGroupNames: string[];
  onCreate: (cup: Cup) => void;
}) {
  const { t } = useTranslation(["play", "common"]);
  const [name, setName] = useState("");
  const [size, setSize] = useState<4 | 8>(8);
  const [teams, setTeams] = useState<string[]>([
    "Salmiya United",
    "Hawalli Rovers",
    "Jabriya FC",
    "Marina Beach 5s",
    "Bayan Athletic",
    "Mishref City",
    "Kuwait Old Boys",
    "Shaab Strikers",
  ]);

  const fillFromGroups = () => {
    setTeams((prev) => prev.map((fallback, i) => nearbyGroupNames[i] ?? fallback));
  };

  const submit = () => {
    const cup = createCup(name || t("v2.cups.title"), teams.slice(0, size), size);
    onCreate(cup);
    setName("");
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("v2.cups.createTitle")}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common:actions.cancel")}
          </Button>
          <Button onClick={submit} data-testid="cup-submit">
            {t("v2.cups.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("v2.cups.cupName")}>
          <Input id="cup-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("v2.cups.cupNamePlaceholder")} maxLength={60} />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">{t("v2.cups.format")}</span>
          <SegmentedControl
            label={t("v2.cups.format")}
            value={String(size)}
            onChange={(v) => setSize(v === "4" ? 4 : 8)}
            options={[
              { value: "4", label: t("v2.cups.format4") },
              { value: "8", label: t("v2.cups.format8") },
            ]}
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-ink">{t("v2.cups.teamsLabel")}</span>
            {nearbyGroupNames.length > 0 && (
              <button type="button" onClick={fillFromGroups} className="text-xs font-medium text-brand hover:underline">
                {t("v2.cups.useMyGroups")}
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {Array.from({ length: size }, (_, i) => (
              <Input
                key={i}
                value={teams[i] ?? ""}
                onChange={(e) => setTeams((prev) => prev.map((x, idx) => (idx === i ? e.target.value : x)))}
                placeholder={t("v2.cups.teamPlaceholder", { n: i + 1 })}
                maxLength={40}
              />
            ))}
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function CupsPage() {
  const { t } = useTranslation(["play", "common"]);
  useDocumentTitle(t("v2.cups.title"));
  const { area, loggedIn } = useArea();
  const nearbyGroups = useGroupsNearby(loggedIn ? area : null, 25);
  const nearbyGroupNames = useMemo(() => (nearbyGroups.data ?? []).map((g) => g.name), [nearbyGroups.data]);

  const [cups, setCups] = useState<Cup[]>(() => loadCups());
  const [selectedId, setSelectedId] = useState<string>(() => loadCups()[0]!.id);
  const [focusTeamId, setFocusTeamId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const cup = useMemo(() => cups.find((c) => c.id === selectedId) ?? cups[0]!, [cups, selectedId]);
  const teamsById = useMemo(() => new Map(cup.teams.map((tm) => [tm.id, tm])), [cup.teams]);
  const champion = useMemo(() => cupChampion(cup), [cup]);
  const nextUp = useMemo(() => (focusTeamId ? nextMatchForTeam(cup, focusTeamId) : null), [cup, focusTeamId]);

  const updateCup = (next: Cup) => {
    setCups((prev) => {
      const updated = prev.map((c) => (c.id === next.id ? next : c));
      saveCups(updated);
      return updated;
    });
  };

  const handleCreate = (created: Cup) => {
    setCups((prev) => {
      const updated = [created, ...prev];
      saveCups(updated);
      return updated;
    });
    setSelectedId(created.id);
    setFocusTeamId(null);
  };

  const handleDelete = (id: string) => {
    setCups((prev) => {
      const remaining = prev.filter((c) => c.id !== id);
      const next = remaining.length > 0 ? remaining : loadCups();
      saveCups(next);
      setSelectedId(next[0]!.id);
      return next;
    });
    setFocusTeamId(null);
  };

  const groupMatchesByRound = useMemo(() => {
    const filtered = cup.matches.filter((m) => m.stage === "group" && (!focusTeamId || m.homeId === focusTeamId || m.awayId === focusTeamId));
    return [1, 2, 3].map((r) => ({ round: r, matches: filtered.filter((m) => m.round === r) })).filter((g) => g.matches.length > 0);
  }, [cup.matches, focusTeamId]);

  const semis = useMemo(() => cup.matches.filter((m) => m.stage === "semi"), [cup.matches]);
  const finalMatch = useMemo(() => cup.matches.find((m) => m.stage === "final"), [cup.matches]);
  const groupsComplete = groupFinished(cup, "A") && (cup.size === 4 || groupFinished(cup, "B"));

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-24 pt-5 desk:px-6 desk:pt-8">
      <div className="mb-4">
        <Link to="/play" className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
          <ArrowLeft aria-hidden size={16} className="rtl:rotate-180" />
          {t("v2.cups.backToPlay")}
        </Link>
      </div>

      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Trophy aria-hidden size={30} weight="duotone" className="shrink-0 text-brand" />
            <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{t("v2.cups.title")}</h1>
          </div>
          <p className="mt-1.5 text-lg text-ink-muted">{t("v2.cups.lead")}</p>
        </div>
        <Button size="lg" onClick={() => setCreateOpen(true)} data-testid="new-cup-btn">
          <Plus aria-hidden size={20} weight="bold" />
          {t("v2.cups.newCup")}
        </Button>
      </header>

      {/* Cup switcher */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {cups.map((c) => (
            <Chip
              key={c.id}
              selected={c.id === cup.id}
              onClick={() => {
                setSelectedId(c.id);
                setFocusTeamId(null);
              }}
            >
              {c.name}
            </Chip>
          ))}
        </div>
        {cups.length > 1 && (
          <Button size="sm" variant="ghost" onClick={() => handleDelete(cup.id)}>
            <Trash aria-hidden size={16} />
            {t("v2.cups.deleteCup")}
          </Button>
        )}
      </div>

      {/* Champion banner */}
      {champion && (
        <Card className="mb-5 flex items-center justify-between gap-4 border-brand bg-brand-soft/30 p-5" data-testid="cup-champion">
          <div className="flex items-center gap-3.5">
            <span className="inline-flex size-12 items-center justify-center rounded-full bg-brand text-brand-ink">
              <Crown aria-hidden size={26} weight="fill" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-brand">{t("v2.cups.champion")}</p>
              <div className="mt-1 flex items-center gap-2.5">
                <GeneratedCrest seed={champion.seed} code={champion.code} size={32} />
                <span className="font-display text-3xl font-bold text-ink">{champion.name}</span>
              </div>
            </div>
          </div>
          <Trophy aria-hidden size={40} weight="duotone" className="hidden text-brand sm:block" />
        </Card>
      )}

      {/* Team focus selector & "Next match for your team" spotlight */}
      <Card className="mb-5 flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-ink-muted">{t("v2.cups.yourTeam")}:</span>
          <Chip selected={focusTeamId === null} onClick={() => setFocusTeamId(null)}>
            {t("v2.cups.allTeams")}
          </Chip>
          {cup.teams.map((tm) => (
            <Chip key={tm.id} selected={focusTeamId === tm.id} onClick={() => setFocusTeamId(tm.id)}>
              {tm.name}
            </Chip>
          ))}
        </div>
        {focusTeamId && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-2/60 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-sm font-medium text-brand">
              <CalendarCheck aria-hidden size={18} />
              <span>{t("v2.cups.nextOpponent", { team: teamsById.get(focusTeamId)?.name ?? "" })}</span>
            </div>
            {nextUp ? (
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
                <TeamBadge team={nextUp.homeId ? teamsById.get(nextUp.homeId) : undefined} placeholder={nextUp.homePlaceholder} size={22} />
                <span className="text-xs uppercase text-ink-muted">{t("v2.cups.vs")}</span>
                <TeamBadge team={nextUp.awayId ? teamsById.get(nextUp.awayId) : undefined} placeholder={nextUp.awayPlaceholder} size={22} />
              </div>
            ) : (
              <span className="text-sm text-ink-muted">{t("v2.cups.allPlayed")}</span>
            )}
          </div>
        )}
      </Card>

      {/* Main 3 World Cup tabs */}
      <Tabs
        label={t("v2.cups.title")}
        defaultValue="standings"
        items={[
          {
            value: "standings",
            label: t("v2.cups.tabs.standings"),
            content: (
              <div className={cx("grid gap-5 pt-2", cup.size === 8 ? "desk:grid-cols-2" : "max-w-2xl")}>
                <StandingsTable cup={cup} group="A" focusTeamId={focusTeamId} />
                {cup.size === 8 && <StandingsTable cup={cup} group="B" focusTeamId={focusTeamId} />}
              </div>
            ),
          },
          {
            value: "matches",
            label: t("v2.cups.tabs.matches"),
            content: (
              <div className="flex flex-col gap-5 pt-2">
                {groupMatchesByRound.map((g) => (
                  <section key={g.round} className="flex flex-col gap-2.5">
                    <h3 className="text-base font-semibold text-ink">{t("v2.cups.round", { n: g.round })}</h3>
                    <div className="grid gap-2.5">
                      {g.matches.map((m) => (
                        <MatchRow
                          key={`${m.id}-${m.homeGoals}-${m.awayGoals}`}
                          match={m}
                          teamsById={teamsById}
                          focusTeamId={focusTeamId}
                          onSave={(id, h, a) => updateCup(setMatchScore(cup, id, h, a))}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ),
          },
          {
            value: "bracket",
            label: t("v2.cups.tabs.bracket"),
            content: (
              <div className="flex flex-col gap-5 pt-2">
                {!groupsComplete && (
                  <Card className="border-dashed p-4 text-sm text-ink-muted">{t("v2.cups.waitingGroups")}</Card>
                )}
                {semis.length > 0 && (
                  <section className="flex flex-col gap-2.5">
                    <h3 className="text-base font-semibold text-ink">{t("v2.cups.semis")}</h3>
                    <div className="grid gap-3 desk:grid-cols-2">
                      {semis.map((m) => (
                        <MatchRow
                          key={`${m.id}-${m.homeId}-${m.awayId}-${m.homeGoals}-${m.awayGoals}`}
                          match={m}
                          teamsById={teamsById}
                          focusTeamId={focusTeamId}
                          onSave={(id, h, a) => updateCup(setMatchScore(cup, id, h, a))}
                        />
                      ))}
                    </div>
                  </section>
                )}
                {finalMatch && (
                  <section className="flex flex-col gap-2.5">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
                      <Trophy aria-hidden size={18} weight="duotone" className="text-brand" />
                      {t("v2.cups.final")}
                    </h3>
                    <MatchRow
                      key={`${finalMatch.id}-${finalMatch.homeId}-${finalMatch.awayId}-${finalMatch.homeGoals}-${finalMatch.awayGoals}`}
                      match={finalMatch}
                      teamsById={teamsById}
                      focusTeamId={focusTeamId}
                      onSave={(id, h, a) => updateCup(setMatchScore(cup, id, h, a))}
                    />
                  </section>
                )}
              </div>
            ),
          },
        ]}
      />

      <CreateCupDialog open={createOpen} onOpenChange={setCreateOpen} nearbyGroupNames={nearbyGroupNames} onCreate={handleCreate} />
    </div>
  );
}
