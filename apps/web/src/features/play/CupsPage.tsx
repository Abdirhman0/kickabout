import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, CalendarCheck, Check, Crown, DiceFive, Lock, LockOpen, Medal, Plus, Trash, Trophy } from "@phosphor-icons/react";
import { Badge, Button, Card, Chip, cx, Dialog, EmptyState, Field, GeneratedCrest, Input, LoadingState, Tabs, toast } from "@pw/ui";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { useArea } from "./area.ts";
import {
  computeStandings,
  createCup,
  cupChampion,
  cupStage,
  groupFinished,
  clearLocalCups,
  loadLocalCups,
  matchWinner,
  nextMatchForTeam,
  type Cup,
  type CupMatch,
  type CupSize,
  type CupTeam,
  type MatchForm,
} from "./cups-model.ts";
import { useGroupsNearby, usePlayLive } from "./games-api.ts";
import { canEnterScore, useCupDetail, useCupsList, useCupWrites } from "./cups-api.ts";
import { CupMembersPanel, CupReportsPanel } from "./CupPanels.tsx";
import { useMe } from "../../lib/auth.ts";

function TeamBadge({ team, placeholder, size = 28, highlight }: { team?: CupTeam; placeholder?: string; size?: number; highlight?: boolean }) {
  const { t } = useTranslation("play");
  if (!team) {
    return (
      <span className="inline-flex min-w-0 items-center gap-2 text-sm text-ink-muted">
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

function StageStepper({ cup }: { cup: Cup }) {
  const { t } = useTranslation("play");
  const info = useMemo(() => cupStage(cup), [cup]);

  const steps = useMemo(() => {
    const groupStep = {
      key: "groups" as const,
      label: t("v2.cups.stageGroups", { done: info.groupDone, total: info.groupTotal }),
    };
    const finalsStep = {
      key: "finals" as const,
      label: cup.size === 4 ? t("v2.cups.final") : t("v2.cups.stageFinals"),
    };
    const completeStep = {
      key: "complete" as const,
      label: t("v2.cups.stageComplete"),
    };
    if (cup.size === 4) return [groupStep, finalsStep, completeStep];
    return [groupStep, { key: "semis" as const, label: t("v2.cups.stageSemis") }, finalsStep, completeStep];
  }, [cup.size, info.groupDone, info.groupTotal, t]);

  const currentIdx = steps.findIndex((s) => s.key === info.current);

  return (
    <Card className="mb-5 p-3.5 sm:p-4" data-testid="cup-stage-stepper">
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        {steps.map((step, idx) => {
          const isComplete = info.current === "complete" || idx < currentIdx;
          const isActive = info.current !== "complete" && idx === currentIdx;
          return (
            <div key={step.key} className="flex items-center gap-2 sm:gap-3">
              <div
                aria-current={isActive ? "step" : undefined}
                className={cx(
                  "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                  isComplete && "border-brand/30 bg-brand-soft text-brand",
                  isActive && "border-brand bg-brand text-brand-ink shadow-xs",
                  !isComplete && !isActive && "border-line bg-surface-2/70 text-ink-muted",
                )}
              >
                <span
                  className={cx(
                    "inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                    isComplete && "bg-brand text-brand-ink",
                    isActive && "bg-brand-ink/20 text-brand-ink",
                    !isComplete && !isActive && "bg-surface text-ink-muted",
                  )}
                >
                  {isComplete ? (
                    step.key === "complete" ? (
                      <Crown aria-hidden size={12} weight="fill" />
                    ) : (
                      <Check aria-hidden size={12} weight="bold" />
                    )
                  ) : (
                    idx + 1
                  )}
                </span>
                <span className="whitespace-nowrap">{step.label}</span>
              </div>
              {idx < steps.length - 1 && <ArrowRight aria-hidden size={14} className="shrink-0 text-ink-muted rtl:rotate-180" />}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

const formDotCls: Record<MatchForm, string> = {
  W: "bg-success",
  D: "bg-line-strong",
  L: "bg-danger",
};

function FormDots({ form }: { form: MatchForm[] }) {
  if (form.length === 0) {
    return <span className="text-xs text-ink-muted">–</span>;
  }
  return (
    <span className="inline-flex items-center justify-center gap-1">
      {form.map((f, idx) => (
        <span
          key={idx}
          role="img"
          title={f}
          aria-label={f}
          className={cx("inline-block size-2.5 rounded-full", formDotCls[f])}
        />
      ))}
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
              <th className="w-12 px-2 py-2.5 text-center font-semibold text-ink">{t("v2.cups.cols.pts")}</th>
              <th className="w-16 px-3 py-2.5 text-center">{t("v2.cups.cols.form")}</th>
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
                    <div className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <TeamBadge team={r.team} size={26} highlight={focused} />
                      </div>
                      {r.status === "Q" && (
                        <Badge tone="success" className="h-5 px-1.5 text-[10px] font-bold">
                          {t("v2.cups.qualifiedShort")}
                        </Badge>
                      )}
                      {r.status === "E" && (
                        <Badge tone="danger" className="h-5 px-1.5 text-[10px] font-bold">
                          {t("v2.cups.eliminatedShort")}
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.played}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.won}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.drawn}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.lost}</td>
                  <td className="px-2 py-2.5 text-center tabular-nums text-ink-muted">{r.gd > 0 ? `+${r.gd}` : r.gd}</td>
                  <td className="px-2 py-2.5 text-center font-display text-xl font-bold tabular-nums text-ink">{r.pts}</td>
                  <td className="px-3 py-2.5 text-center">
                    <FormDots form={r.form} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

type SaveScoreFn = (matchId: string, h: number, a: number, hp?: number | null, ap?: number | null) => void;

function parseBoundedInt(raw: string, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 && n <= max ? n : null;
}

function useMatchScoreEditor(match: CupMatch, onSave: SaveScoreFn, locked = false) {
  const { t } = useTranslation("play");
  const [hStr, setHStr] = useState(match.homeGoals === null ? "" : String(match.homeGoals));
  const [aStr, setAStr] = useState(match.awayGoals === null ? "" : String(match.awayGoals));
  const [hpStr, setHpStr] = useState(match.homePens == null ? "" : String(match.homePens));
  const [apStr, setApStr] = useState(match.awayPens == null ? "" : String(match.awayPens));

  useEffect(() => {
    setHStr(match.homeGoals === null ? "" : String(match.homeGoals));
    setAStr(match.awayGoals === null ? "" : String(match.awayGoals));
    setHpStr(match.homePens == null ? "" : String(match.homePens));
    setApStr(match.awayPens == null ? "" : String(match.awayPens));
  }, [match.id, match.homeId, match.awayId, match.homeGoals, match.awayGoals, match.homePens, match.awayPens, locked]);

  const knockout = match.stage !== "group";
  const hNum = parseBoundedInt(hStr, 20);
  const aNum = parseBoundedInt(aStr, 20);
  const goalsValid = hNum !== null && aNum !== null;
  const needsPenalties = knockout && goalsValid && hNum === aNum;

  const hpNum = parseBoundedInt(hpStr, 30);
  const apNum = parseBoundedInt(apStr, 30);
  const pensFilled = hpNum !== null && apNum !== null;
  const pensValid = !needsPenalties || (pensFilled && hpNum !== apNum);
  const canSave = goalsValid && pensValid;

  const handleSave = () => {
    if (hNum === null || aNum === null) return;
    if (needsPenalties) {
      if (hpNum === null || apNum === null) {
        toast.error(t("v2.cups.penaltiesHint"));
        return;
      }
      if (hpNum === apNum) {
        toast.error(t("v2.cups.penaltiesTie"));
        return;
      }
      onSave(match.id, hNum, aNum, hpNum, apNum);
      return;
    }
    onSave(match.id, hNum, aNum, null, null);
  };

  const handleSimulate = () => {
    const h = Math.floor(Math.random() * 4);
    const a = Math.floor(Math.random() * 4);
    setHStr(String(h));
    setAStr(String(a));
    if (knockout && h === a) {
      const hp = 3 + Math.floor(Math.random() * 3);
      let ap = 3 + Math.floor(Math.random() * 3);
      if (hp === ap) ap = hp + 1;
      setHpStr(String(hp));
      setApStr(String(ap));
      onSave(match.id, h, a, hp, ap);
      return;
    }
    setHpStr("");
    setApStr("");
    onSave(match.id, h, a, null, null);
  };

  return {
    hStr,
    setHStr,
    aStr,
    setAStr,
    hpStr,
    setHpStr,
    apStr,
    setApStr,
    goalsValid,
    needsPenalties,
    canSave,
    handleSave,
    handleSimulate,
  };
}

function MatchRow({
  match,
  teamsById,
  focusTeamId,
  locked = false,
  onSave,
}: {
  match: CupMatch;
  teamsById: Map<string, CupTeam>;
  focusTeamId: string | null;
  locked?: boolean;
  onSave: SaveScoreFn;
}) {
  const { t } = useTranslation("play");
  const home = match.homeId ? teamsById.get(match.homeId) : undefined;
  const away = match.awayId ? teamsById.get(match.awayId) : undefined;
  const editor = useMatchScoreEditor(match, onSave, locked);

  const ready = Boolean(home && away);
  const focused = Boolean(focusTeamId && (match.homeId === focusTeamId || match.awayId === focusTeamId));
  const winnerId = matchWinner(match);

  return (
    <Card className={cx("flex flex-col gap-3 p-3.5", focused && "border-brand bg-brand-soft/15")}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {match.group && <Badge tone="neutral">{match.group}</Badge>}
          <div className="min-w-0 flex-1">
            <div className="grid min-w-0 grid-cols-[1fr_auto_1fr] items-center gap-2">
              <div className={cx("min-w-0", winnerId && winnerId !== match.homeId && "opacity-60")}>
                <TeamBadge team={home} placeholder={match.homePlaceholder} highlight={focusTeamId === match.homeId} />
              </div>
              <span className="text-xs font-semibold uppercase text-ink-muted">{t("v2.cups.vs")}</span>
              <div className={cx("min-w-0 justify-self-end", winnerId && winnerId !== match.awayId && "opacity-60")}>
                <TeamBadge team={away} placeholder={match.awayPlaceholder} highlight={focusTeamId === match.awayId} />
              </div>
            </div>
            {match.kickoffLabel && <p className="mt-1 text-xs text-ink-muted">{match.kickoffLabel}</p>}
          </div>
        </div>

        {ready && (
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={20}
              disabled={locked}
              aria-label={`${home?.name ?? "Home"} score`}
              value={editor.hStr}
              onChange={(e) => editor.setHStr(e.target.value)}
              className="h-9 w-12 rounded-md border border-line-strong bg-surface text-center font-display text-lg font-bold tabular-nums text-ink focus:border-focus focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-60"
            />
            <span className="font-display text-lg font-bold text-ink-muted">–</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={20}
              disabled={locked}
              aria-label={`${away?.name ?? "Away"} score`}
              value={editor.aStr}
              onChange={(e) => editor.setAStr(e.target.value)}
              className="h-9 w-12 rounded-md border border-line-strong bg-surface text-center font-display text-lg font-bold tabular-nums text-ink focus:border-focus focus:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-60"
            />
            <Button size="sm" variant="secondary" onClick={editor.handleSave} disabled={locked || !editor.canSave}>
              {t("v2.cups.save")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={editor.handleSimulate}
              disabled={locked}
              title={t("v2.cups.simulate")}
              aria-label={t("v2.cups.simulate")}
            >
              <DiceFive aria-hidden size={18} />
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function BracketMatchCard({
  match,
  title,
  teamsById,
  focusTeamId,
  highlightCrown,
  locked = false,
  onSave,
}: {
  match: CupMatch;
  title: string;
  teamsById: Map<string, CupTeam>;
  focusTeamId: string | null;
  highlightCrown?: boolean;
  locked?: boolean;
  onSave: SaveScoreFn;
}) {
  const { t } = useTranslation("play");
  const home = match.homeId ? teamsById.get(match.homeId) : undefined;
  const away = match.awayId ? teamsById.get(match.awayId) : undefined;
  const editor = useMatchScoreEditor(match, onSave, locked);

  const ready = Boolean(home && away);
  const focused = Boolean(focusTeamId && (match.homeId === focusTeamId || match.awayId === focusTeamId));
  const winnerId = matchWinner(match);
  const hasSavedPens = match.homeGoals !== null && match.homeGoals === match.awayGoals && match.homePens != null && match.awayPens != null;

  return (
    <Card
      className={cx(
        "flex flex-col gap-2.5 p-3.5",
        highlightCrown && "border-brand/50 bg-brand-soft/10",
        focused && "border-brand bg-brand-soft/20",
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
        <div className="flex items-center gap-1.5">
          {highlightCrown && <Trophy aria-hidden size={15} weight="duotone" className="text-brand" />}
          {match.stage === "third" && <Medal aria-hidden size={15} weight="duotone" className="text-ink-muted" />}
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</span>
        </div>
        <div className="flex items-center gap-2">
          {hasSavedPens && (
            <Badge tone="brand" className="h-5 px-2 text-[11px] font-semibold">
              {t("v2.cups.penalties")}: <span dir="ltr">({match.homePens}–{match.awayPens})</span>
            </Badge>
          )}
          {match.kickoffLabel && <span className="text-xs text-ink-muted">{match.kickoffLabel}</span>}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {/* Home row */}
        <div className="flex items-center justify-between gap-3">
          <div className={cx("min-w-0 flex-1", winnerId && winnerId !== match.homeId && "opacity-60")}>
            <TeamBadge team={home} placeholder={match.homePlaceholder} size={26} highlight={winnerId === match.homeId || focusTeamId === match.homeId} />
          </div>
          {ready && (
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={20}
              dir="ltr"
              aria-label={`${home?.name ?? "Home"} score`}
              value={editor.hStr}
              onChange={(e) => editor.setHStr(e.target.value)}
              className="h-9 w-12 shrink-0 rounded-md border border-line-strong bg-surface text-center font-display text-lg font-bold tabular-nums text-ink focus:border-focus focus:outline-none"
            />
          )}
        </div>

        {/* Away row */}
        <div className="flex items-center justify-between gap-3">
          <div className={cx("min-w-0 flex-1", winnerId && winnerId !== match.awayId && "opacity-60")}>
            <TeamBadge team={away} placeholder={match.awayPlaceholder} size={26} highlight={winnerId === match.awayId || focusTeamId === match.awayId} />
          </div>
          {ready && (
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={20}
              dir="ltr"
              aria-label={`${away?.name ?? "Away"} score`}
              value={editor.aStr}
              onChange={(e) => editor.setAStr(e.target.value)}
              className="h-9 w-12 shrink-0 rounded-md border border-line-strong bg-surface text-center font-display text-lg font-bold tabular-nums text-ink focus:border-focus focus:outline-none"
            />
          )}
        </div>
      </div>

      {ready && editor.needsPenalties && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface-2/70 px-2.5 py-2">
          <div className="flex flex-col">
            <span className="text-xs font-semibold text-ink">{t("v2.cups.penalties")}</span>
            <span className="text-[11px] text-ink-muted">{t("v2.cups.penaltiesHint")}</span>
          </div>
          <div className="flex items-center gap-1.5" dir="ltr">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={30}
              aria-label={`${home?.name ?? "Home"} penalties`}
              value={editor.hpStr}
              onChange={(e) => editor.setHpStr(e.target.value)}
              className="h-8 w-11 rounded-md border border-line-strong bg-surface text-center font-mono text-sm font-bold tabular-nums text-ink focus:border-focus focus:outline-none"
            />
            <span className="font-mono text-sm font-bold text-ink-muted">–</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={30}
              aria-label={`${away?.name ?? "Away"} penalties`}
              value={editor.apStr}
              onChange={(e) => editor.setApStr(e.target.value)}
              className="h-8 w-11 rounded-md border border-line-strong bg-surface text-center font-mono text-sm font-bold tabular-nums text-ink focus:border-focus focus:outline-none"
            />
          </div>
        </div>
      )}

      {ready && (
        <div className="flex items-center justify-end gap-1.5 pt-1">
          <Button size="sm" variant="ghost" onClick={editor.handleSimulate} title={t("v2.cups.simulate")} aria-label={t("v2.cups.simulate")}>
            <DiceFive aria-hidden size={18} />
          </Button>
          <Button size="sm" variant="secondary" onClick={editor.handleSave} disabled={!editor.canSave}>
            {t("v2.cups.save")}
          </Button>
        </div>
      )}
    </Card>
  );
}

const DEFAULT_TEAMS = [
  "Salmiya United",
  "Hawalli Rovers",
  "Jabriya FC",
  "Marina Beach 5s",
  "Bayan Athletic",
  "Mishref City",
  "Kuwait Old Boys",
  "Shaab Strikers",
];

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
  const [size, setSize] = useState<CupSize>(8);
  const [teams, setTeams] = useState<string[]>(DEFAULT_TEAMS);

  useEffect(() => {
    if (open) {
      setName("");
      setSize(8);
      setTeams(DEFAULT_TEAMS);
    }
  }, [open]);

  const fillFromGroups = () => {
    setTeams((prev) => prev.map((fallback, i) => nearbyGroupNames[i] ?? fallback));
  };

  const submit = () => {
    const cup = createCup(name.trim() || t("v2.cups.title"), teams.slice(0, size), size);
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
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("v2.cups.cupNamePlaceholder")} maxLength={60} />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-ink">{t("v2.cups.format")}</span>
          <div role="radiogroup" aria-label={t("v2.cups.format")} className="grid grid-cols-3 gap-2" data-testid="cup-format">
            {([4, 6, 8] as const).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={size === n}
                onClick={() => setSize(n)}
                className={cx(
                  "flex min-h-24 flex-col items-center justify-center gap-1 rounded-xl border px-2 py-3 text-center transition-colors",
                  size === n ? "border-brand bg-brand-soft text-ink" : "border-line bg-surface hover:border-line-strong",
                )}
              >
                <span className="font-display text-3xl font-bold leading-none tabular-nums">{n}</span>
                <span className="text-xs leading-snug text-ink-muted">{t(`v2.cups.format${n}`)}</span>
              </button>
            ))}
          </div>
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
                aria-label={t("v2.cups.teamPlaceholder", { n: i + 1 })}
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

  usePlayLive(); // cup changes from other people refresh this page live
  const { data: me } = useMe();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { cup?: string };
  const list = useCupsList();
  const selectedId = search.cup ?? list.data?.[0]?.id ?? null;
  const detail = useCupDetail(selectedId);
  const [focusTeamId, setFocusTeamId] = useState<string | null>(null);
  const [selectedRound, setSelectedRound] = useState<number | "all">("all");
  const [groupsUnlocked, setGroupsUnlocked] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [localCups, setLocalCups] = useState<Cup[]>(() => loadLocalCups());
  const writes = useCupWrites(selectedId, {
    saved: t("v2.cups.toast.saved"),
    reported: t("v2.cups.toast.reported"),
    created: t("v2.cups.toast.created"),
    deleted: t("v2.cups.toast.deleted"),
    members: t("v2.cups.toast.members"),
    decided: t("v2.cups.toast.decided"),
  });

  const select = (id: string | null) => {
    void navigate({ to: "/play/cups", search: id ? { cup: id } : {}, replace: true });
    setFocusTeamId(null);
    setSelectedRound("all");
    setGroupsUnlocked(false);
  };

  const importLocal = async () => {
    for (const c of localCups) await writes.create.mutateAsync(c);
    clearLocalCups();
    setLocalCups([]);
  };

  const handleCreate = (created: Cup) => {
    writes.create.mutate(created, { onSuccess: (d) => select(d.id) });
  };

  const handleDelete = () => {
    if (!window.confirm(t("v2.cups.deleteConfirm"))) return;
    writes.remove.mutate(undefined, { onSuccess: () => select(null) });
  };

  if (list.isPending || (selectedId && detail.isPending)) {
    return <div className="mx-auto w-full max-w-[1200px] px-4 pt-8"><LoadingState label={t("common:state.loading")} /></div>;
  }
  if (!detail.data) {
    return (
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-4 pb-24 pt-8">
        <h1 className="flex items-center gap-2.5 text-3xl font-semibold text-ink"><Trophy aria-hidden size={30} weight="duotone" className="text-brand" />{t("v2.cups.title")}</h1>
        <EmptyState
          text={me ? t("v2.cups.empty") : t("v2.cups.emptyLoggedOut")}
          action={
            me ? (
              <Button size="lg" onClick={() => setCreateOpen(true)} data-testid="new-cup-btn"><Plus aria-hidden size={20} weight="bold" />{t("v2.cups.newCup")}</Button>
            ) : (
              <Link to="/auth/login" search={{ next: "/play/cups" }} className="text-info underline">{t("common:account.login")}</Link>
            )
          }
        />
        {me && localCups.length > 0 && (
          <Button variant="secondary" className="self-start" onClick={() => void importLocal()} data-testid="import-local-cups">{t("v2.cups.importLocal", { count: localCups.length })}</Button>
        )}
        <CreateCupDialog open={createOpen} onOpenChange={setCreateOpen} nearbyGroupNames={nearbyGroupNames} onCreate={handleCreate} />
      </div>
    );
  }
  const { cup, permissions, version } = detail.data;
  const teamsById = new Map(cup.teams.map((tm) => [tm.id, tm]));
  const champion = cupChampion(cup);
  const stageInfo = cupStage(cup);
  const nextUp = focusTeamId ? nextMatchForTeam(cup, focusTeamId) : null;
  const handleSaveMatch: SaveScoreFn = (id, h, a, hp = null, ap = null) => {
    writes.score.mutate({ matchId: id, homeGoals: h, awayGoals: a, homePens: hp ?? null, awayPens: ap ?? null, version });
  };
  const lockedFor = (m: CupMatch, extra = false) => extra || !canEnterScore(permissions, m);

  const groupMatchesByRound = (() => {
    const filtered = cup.matches.filter(
      (m) =>
        m.stage === "group" &&
        (selectedRound === "all" || m.round === selectedRound) &&
        (!focusTeamId || m.homeId === focusTeamId || m.awayId === focusTeamId),
    );
    return [1, 2, 3].map((r) => ({ round: r, matches: filtered.filter((m) => m.round === r) })).filter((g) => g.matches.length > 0);
  })();

  const semis = cup.matches.filter((m) => m.stage === "semi");
  const thirdMatch = cup.matches.find((m) => m.stage === "third");
  const finalMatch = cup.matches.find((m) => m.stage === "final");
  const groupsComplete = groupFinished(cup, "A") && (cup.size === 4 || groupFinished(cup, "B"));
  const groupLocked = stageInfo.knockoutStarted && !groupsUnlocked;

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
        {me && (
          <div className="flex flex-wrap gap-2">
            {localCups.length > 0 && (
              <Button size="lg" variant="secondary" onClick={() => void importLocal()} data-testid="import-local-cups">
                {t("v2.cups.importLocal", { count: localCups.length })}
              </Button>
            )}
            <Button size="lg" onClick={() => setCreateOpen(true)} data-testid="new-cup-btn">
              <Plus aria-hidden size={20} weight="bold" />
              {t("v2.cups.newCup")}
            </Button>
          </div>
        )}
      </header>

      {/* Cup switcher */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(list.data ?? []).map((c) => (
            <Chip key={c.id} selected={c.id === cup.id} onClick={() => select(c.id)}>
              {c.name}
            </Chip>
          ))}
        </div>
        {permissions.canEdit && (
          <Button size="sm" variant="ghost" onClick={handleDelete} data-testid="delete-cup">
            <Trash aria-hidden size={16} />
            {t("v2.cups.deleteCup")}
          </Button>
        )}
      </div>

      {/* Stage Stepper */}
      <StageStepper cup={cup} />

      {!permissions.canScore && (
        <p className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-muted" data-testid="cup-role-hint">
          {permissions.captainOf ? t("v2.cups.hint.captain", { team: teamsById.get(permissions.captainOf)?.name ?? "" }) : t("v2.cups.hint.viewer")}
        </p>
      )}
      <CupReportsPanel detail={detail.data} writes={writes} />
      <CupMembersPanel detail={detail.data} writes={writes} />

      {/* Champion banner */}
      {champion && (
        <Card className="mb-5 flex items-center justify-between gap-4 border-brand bg-brand-soft/30 p-5" data-testid="cup-champion">
          <div className="flex min-w-0 flex-1 items-center gap-3.5">
            <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-brand text-brand-ink">
              <Crown aria-hidden size={26} weight="fill" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand">{t("v2.cups.champion")}</p>
              <div className="mt-1 flex min-w-0 items-center gap-2.5">
                <GeneratedCrest seed={champion.seed} code={champion.code} size={32} />
                <span className="min-w-0 truncate font-display text-3xl font-bold text-ink">{champion.name}</span>
              </div>
            </div>
          </div>
          <Trophy aria-hidden size={40} weight="duotone" className="hidden shrink-0 text-brand sm:block" />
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
            <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-brand">
              <CalendarCheck aria-hidden size={18} className="shrink-0" />
              <span className="truncate">{t("v2.cups.nextOpponent", { team: teamsById.get(focusTeamId)?.name ?? "" })}</span>
            </div>
            {nextUp ? (
              <div className="flex min-w-0 max-w-full items-center gap-2.5 text-sm font-semibold text-ink">
                <TeamBadge team={nextUp.homeId ? teamsById.get(nextUp.homeId) : undefined} placeholder={nextUp.homePlaceholder} size={22} />
                <span className="shrink-0 text-xs uppercase text-ink-muted">{t("v2.cups.vs")}</span>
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
              <div className="flex flex-col gap-3 pt-2">
                <div className={cx("grid gap-5", cup.size !== 4 ? "desk:grid-cols-2" : "max-w-2xl")}>
                  <StandingsTable cup={cup} group="A" focusTeamId={focusTeamId} />
                  {cup.size !== 4 && <StandingsTable cup={cup} group="B" focusTeamId={focusTeamId} />}
                </div>
                <p className="text-xs text-ink-muted">{t("v2.cups.tiebreakerNote")}</p>
              </div>
            ),
          },
          {
            value: "matches",
            label: t("v2.cups.tabs.matches"),
            content: (
              <div className="flex flex-col gap-5 pt-2">
                {/* Matchday selector */}
                <div className="flex flex-wrap items-center gap-2">
                  <Chip selected={selectedRound === "all"} onClick={() => setSelectedRound("all")}>
                    {t("v2.cups.allRounds")}
                  </Chip>
                  {[1, 2, 3].map((r) => (
                    <Chip key={r} selected={selectedRound === r} onClick={() => setSelectedRound(r)}>
                      {t("v2.cups.round", { n: r })}
                    </Chip>
                  ))}
                </div>

                {/* Group scores lock banner once knockout starts */}
                {stageInfo.knockoutStarted && (
                  <Card className="flex flex-wrap items-center justify-between gap-3 border-warning/40 bg-warning-soft/50 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm text-ink">
                      {groupLocked ? <Lock aria-hidden size={18} className="shrink-0 text-warning" /> : <LockOpen aria-hidden size={18} className="shrink-0 text-brand" />}
                      <span>{t("v2.cups.groupsLocked")}</span>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => setGroupsUnlocked((v) => !v)}>
                      {groupLocked ? t("v2.cups.unlockGroups") : t("v2.cups.lockGroups")}
                    </Button>
                  </Card>
                )}

                {groupMatchesByRound.map((g) => (
                  <section key={g.round} className="flex flex-col gap-2.5">
                    <h3 className="text-base font-semibold text-ink">{t("v2.cups.round", { n: g.round })}</h3>
                    <div className="grid gap-2.5">
                      {g.matches.map((m) => (
                        <MatchRow
                          key={`${cup.id}-${m.id}`}
                          match={m}
                          teamsById={teamsById}
                          focusTeamId={focusTeamId}
                          locked={lockedFor(m, groupLocked)}
                          onSave={handleSaveMatch}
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

                {semis.length > 0 ? (
                  <div className="grid grid-cols-1 gap-6 desk:grid-cols-[1fr_auto_1fr] desk:items-stretch desk:gap-0">
                    {/* Semi-Finals column */}
                    <section className="flex flex-col justify-between gap-4">
                      <h3 className="text-base font-semibold text-ink">{t("v2.cups.semis")}</h3>
                      <div className="flex flex-1 flex-col justify-around gap-4">
                        {semis.map((m) => (
                          <BracketMatchCard
                            key={`${cup.id}-${m.id}`}
                            match={m}
                            title={m.label ?? t("v2.cups.semis")}
                            teamsById={teamsById}
                            focusTeamId={focusTeamId}
                            locked={lockedFor(m)}
                            onSave={handleSaveMatch}
                          />
                        ))}
                      </div>
                    </section>

                    {/* Desktop RTL-aware bracket connectors */}
                    <div aria-hidden className="hidden desk:flex desk:w-14 desk:flex-col desk:justify-center desk:pt-8">
                      <div className="flex h-[58%] items-center">
                        <div className="h-full w-1/2 rounded-e-lg border-y-2 border-e-2 border-line-strong/60" />
                        <div className="h-0.5 w-1/2 bg-line-strong/60" />
                      </div>
                    </div>

                    {/* Final & 3rd Place column */}
                    <section className="flex flex-col justify-center gap-5">
                      {finalMatch && (
                        <div className="flex flex-col gap-2.5">
                          <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
                            <Trophy aria-hidden size={18} weight="duotone" className="text-brand" />
                            {t("v2.cups.final")}
                          </h3>
                          <BracketMatchCard
                            key={`${cup.id}-${finalMatch.id}`}
                            match={finalMatch}
                            title={t("v2.cups.final")}
                            teamsById={teamsById}
                            focusTeamId={focusTeamId}
                            highlightCrown
                            locked={lockedFor(finalMatch)}
                            onSave={handleSaveMatch}
                          />
                        </div>
                      )}
                      {thirdMatch && (
                        <div className="flex flex-col gap-2.5">
                          <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
                            <Medal aria-hidden size={18} weight="duotone" className="text-ink-muted" />
                            {t("v2.cups.thirdPlace")}
                          </h3>
                          <BracketMatchCard
                            key={`${cup.id}-${thirdMatch.id}`}
                            match={thirdMatch}
                            title={t("v2.cups.thirdPlace")}
                            teamsById={teamsById}
                            focusTeamId={focusTeamId}
                            locked={lockedFor(thirdMatch)}
                            onSave={handleSaveMatch}
                          />
                        </div>
                      )}
                    </section>
                  </div>
                ) : (
                  finalMatch && (
                    <section className="flex max-w-lg flex-col gap-2.5">
                      <h3 className="flex items-center gap-2 text-base font-semibold text-ink">
                        <Trophy aria-hidden size={18} weight="duotone" className="text-brand" />
                        {t("v2.cups.final")}
                      </h3>
                      <BracketMatchCard
                        key={`${cup.id}-${finalMatch.id}`}
                        match={finalMatch}
                        title={t("v2.cups.final")}
                        teamsById={teamsById}
                        focusTeamId={focusTeamId}
                        highlightCrown
                        locked={lockedFor(finalMatch)}
                            onSave={handleSaveMatch}
                      />
                    </section>
                  )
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
