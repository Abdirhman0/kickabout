// League tab of a group: organizers create a small league (teams from members, round-robin fixtures, results with
// scorers); everyone sees the table, fixtures and top scorers.
import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Minus, Plus, ShuffleAngular, Trash, Trophy, UsersThree } from "@phosphor-icons/react";
import type { GroupLeagueDTO, LeagueFixtureDTO, LeagueTeamDTO, UserRef } from "@pw/contracts";
import { Avatar, Badge, Button, Card, Dialog, EmptyState, ErrorState, Field, IconButton, Input, SegmentedControl, Select, Skeleton, TeamCrest, Toggle } from "@pw/ui";
import { del, get, patch, post, put } from "../../lib/api.ts";
import { StandingsTable } from "../league/StandingsTab.tsx";
import { gk, useAction } from "./games-api.ts";

const leagueKey = (groupId: string) => [...gk.group(groupId), "league"] as const;

function useGroupLeague(groupId: string) {
  return useQuery({ queryKey: leagueKey(groupId), queryFn: () => get<GroupLeagueDTO>(`/groups/${groupId}/league`) });
}

/** Mutation that replaces the cached league view with the server's answer. */
function useLeagueAction<V>(groupId: string, fn: (v: V) => Promise<GroupLeagueDTO>, ok?: string, onDone?: () => void) {
  const qc = useQueryClient();
  return useAction(fn, {
    groupId,
    ok,
    onSuccess: (r) => {
      qc.setQueryData(leagueKey(groupId), r);
      onDone?.();
    },
  });
}

const base = (groupId: string) => `/groups/${groupId}/league`;

function CreateLeague({ groupId, groupName }: { groupId: string; groupName: string }) {
  const { t } = useTranslation("play");
  const [name, setName] = useState(`${groupName} League`.slice(0, 40));
  const [double, setDouble] = useState(false);
  const create = useLeagueAction(groupId, () => post<GroupLeagueDTO>(base(groupId), { name: name.trim(), doubleRound: double }), t("gl.toast.created"));
  return (
    <Card className="flex flex-col gap-3 p-5" data-testid="league-create">
      <h2 className="text-xl font-semibold text-ink">{t("gl.create.title")}</h2>
      <p className="text-base text-ink-muted">{t("gl.create.text")}</p>
      <Field label={t("gl.create.name")}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} data-testid="league-name" />
      </Field>
      <Toggle checked={double} onChange={setDouble} label={t("gl.create.double")} description={t("gl.create.doubleHint")} />
      <div>
        <Button variant="primary" iconStart={<Trophy size={18} />} disabled={name.trim().length < 2} loading={create.isPending} onClick={() => create.mutate(undefined)} data-testid="league-create-btn">
          {t("gl.create.button")}
        </Button>
      </div>
    </Card>
  );
}

function SquadDialog({ groupId, team, all, open, onOpenChange }: { groupId: string; team: LeagueTeamDTO; all: { user: UserRef; teamName: string | null }[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation(["play", "common"]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(team.members.map((m) => m.userId)));
  const save = useLeagueAction(groupId, () => put<GroupLeagueDTO>(`${base(groupId)}/teams/${team.id}/members`, { userIds: [...picked] }), t("gl.toast.saved"), () => onOpenChange(false));
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("gl.teams.squadTitle", { name: team.name })}
      description={t("gl.teams.squadText")}
      closeLabel={t("common:actions.close")}
      footer={
        <Button variant="brand" loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="squad-save">
          {t("gl.save")}
        </Button>
      }
    >
      <ul className="flex max-h-[50vh] flex-col overflow-y-auto">
        {all.map(({ user, teamName }) => (
          <li key={user.userId}>
            <Toggle
              checked={picked.has(user.userId)}
              onChange={(v) => setPicked((s) => { const n = new Set(s); if (v) n.add(user.userId); else n.delete(user.userId); return n; })}
              label={user.displayName}
              description={teamName && teamName !== team.name ? t("gl.teams.nowIn", { name: teamName }) : undefined}
            />
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function TeamsPanel({ d }: { d: GroupLeagueDTO }) {
  const { t } = useTranslation("play");
  const setup = d.league?.status === "setup";
  const [name, setName] = useState("");
  const [split, setSplit] = useState("2");
  const [squad, setSquad] = useState<LeagueTeamDTO | null>(null);
  const add = useLeagueAction(d.groupId, () => post<GroupLeagueDTO>(`${base(d.groupId)}/teams`, { name: name.trim() }), undefined, () => setName(""));
  const auto = useLeagueAction(d.groupId, () => post<GroupLeagueDTO>(`${base(d.groupId)}/teams/auto`, { teams: Number(split) }), t("gl.toast.split"));
  const remove = useLeagueAction(d.groupId, (teamId: string) => del<GroupLeagueDTO>(`${base(d.groupId)}/teams/${teamId}`));
  const all = useMemo(
    () => [
      ...d.teams.flatMap((tm) => tm.members.map((u) => ({ user: u, teamName: tm.name as string | null }))),
      ...d.unassigned.map((u) => ({ user: u, teamName: null })),
    ].sort((a, b) => a.user.displayName.localeCompare(b.user.displayName)),
    [d],
  );
  return (
    <div className="flex flex-col gap-4">
      {d.canManage && setup && (
        <Card className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("gl.teams.newName")} className="min-w-[180px] flex-1">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} data-testid="team-name" />
            </Field>
            <Button variant="secondary" iconStart={<Plus size={18} />} disabled={name.trim().length < 2} loading={add.isPending} onClick={() => add.mutate(undefined)} data-testid="team-add">
              {t("gl.teams.add")}
            </Button>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t("gl.teams.splitInto")} className="w-40">
              <Select value={split} onChange={(e) => setSplit(e.target.value)}>
                {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>{t("gl.teams.count", { count: n })}</option>
                ))}
              </Select>
            </Field>
            <Button variant="secondary" iconStart={<ShuffleAngular size={18} />} loading={auto.isPending} onClick={() => auto.mutate(undefined)} data-testid="team-auto">
              {t("gl.teams.split")}
            </Button>
          </div>
        </Card>
      )}
      {d.teams.length === 0 ? (
        <p className="text-base text-ink-muted">{d.canManage ? t("gl.teams.emptyOrg") : t("gl.teams.empty")}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2" data-testid="league-teams">
          {d.teams.map((tm) => (
            <li key={tm.id}>
              <Card className="flex h-full flex-col gap-2 p-4">
                <div className="flex items-center gap-2">
                  <TeamCrest name={tm.name} shortName={tm.shortName} size={28} useReal={false} />
                  <h3 className="flex-1 truncate text-base font-semibold text-ink">{tm.name}</h3>
                  {d.canManage && (
                    <Button variant="ghost" size="sm" iconStart={<UsersThree size={16} />} onClick={() => setSquad(tm)} data-testid="team-squad">
                      {t("gl.teams.squad")}
                    </Button>
                  )}
                  {d.canManage && setup && <IconButton label={t("gl.teams.remove", { name: tm.name })} icon={<Trash size={18} />} onClick={() => remove.mutate(tm.id)} />}
                </div>
                {tm.members.length === 0 ? (
                  <p className="text-sm text-ink-muted">{t("gl.teams.noPlayers")}</p>
                ) : (
                  <ul className="flex flex-wrap gap-1.5">
                    {tm.members.map((m) => (
                      <li key={m.userId} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-1 text-sm text-ink">
                        <Avatar name={m.displayName} size={20} />
                        {m.displayName}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {d.unassigned.length > 0 && d.teams.length > 0 && <p className="text-sm text-ink-muted">{t("gl.teams.unassigned", { count: d.unassigned.length })}</p>}
      {squad && <SquadDialog key={squad.id} groupId={d.groupId} team={squad} all={all} open={!!squad} onOpenChange={(o) => !o && setSquad(null)} />}
    </div>
  );
}

function Stepper({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-1" role="group" aria-label={label}>
      <IconButton label={`${label} −`} icon={<Minus size={16} />} size="sm" disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))} />
      <span className="w-8 text-center font-display text-lg tabular-nums" dir="ltr" aria-live="polite">{value}</span>
      <IconButton label={`${label} +`} icon={<Plus size={16} />} size="sm" onClick={() => onChange(Math.min(99, value + 1))} />
    </span>
  );
}

function ResultDialog({ d, f, onClose }: { d: GroupLeagueDTO; f: LeagueFixtureDTO; onClose: () => void }) {
  const { t } = useTranslation(["play", "common"]);
  const home = d.teams.find((x) => x.id === f.homeTeamId)!;
  const away = d.teams.find((x) => x.id === f.awayTeamId)!;
  const [hg, setHg] = useState(f.homeGoals ?? 0);
  const [ag, setAg] = useState(f.awayGoals ?? 0);
  const [goals, setGoals] = useState<Record<string, number>>(() => Object.fromEntries(f.scorers.map((s) => [s.userId, s.goals])));
  const save = useLeagueAction(
    d.groupId,
    () => put<GroupLeagueDTO>(`${base(d.groupId)}/fixtures/${f.id}/result`, { homeGoals: hg, awayGoals: ag, scorers: Object.entries(goals).filter(([, n]) => n > 0).map(([userId, n]) => ({ userId, goals: n })) }),
    t("gl.toast.result"),
    onClose,
  );
  const clear = useLeagueAction(d.groupId, () => del<GroupLeagueDTO>(`${base(d.groupId)}/fixtures/${f.id}/result`), undefined, onClose);
  const sum = (tm: LeagueTeamDTO) => tm.members.reduce((n, m) => n + (goals[m.userId] ?? 0), 0);
  const tooMany = sum(home) > hg || sum(away) > ag;
  const side = (tm: LeagueTeamDTO, score: number, setScore: (n: number) => void) => (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 font-semibold text-ink">
          <TeamCrest name={tm.name} shortName={tm.shortName} size={24} useReal={false} />
          <span className="truncate">{tm.name}</span>
        </span>
        <Stepper value={score} onChange={setScore} label={t("gl.fixtures.goalsOf", { name: tm.name })} />
      </div>
      {tm.members.length > 0 && (
        <ul className="flex flex-col gap-1 ps-2">
          {tm.members.map((m) => (
            <li key={m.userId} className="flex items-center justify-between gap-2 text-sm text-ink">
              <span className="truncate">{m.displayName}</span>
              <Stepper value={goals[m.userId] ?? 0} onChange={(n) => setGoals((g) => ({ ...g, [m.userId]: n }))} label={t("gl.fixtures.scorerGoals", { name: m.displayName })} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("gl.fixtures.resultTitle", { home: home.name, away: away.name })}
      description={t("gl.fixtures.resultText")}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          {f.homeGoals !== null && (
            <Button variant="ghost" loading={clear.isPending} onClick={() => clear.mutate(undefined)}>
              {t("gl.fixtures.clear")}
            </Button>
          )}
          <Button variant="brand" disabled={tooMany} loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="result-save">
            {t("gl.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {side(home, hg, setHg)}
        {side(away, ag, setAg)}
        {tooMany && <p className="text-sm text-danger">{t("gl.fixtures.tooMany")}</p>}
      </div>
    </Dialog>
  );
}

function FixturesPanel({ d }: { d: GroupLeagueDTO }) {
  const { t } = useTranslation("play");
  const [editing, setEditing] = useState<LeagueFixtureDTO | null>(null);
  const team = (id: string) => d.teams.find((x) => x.id === id);
  const rounds = [...new Set(d.fixtures.map((f) => f.round))];
  const canEnter = d.canManage && d.league?.status === "active";
  return (
    <div className="flex flex-col gap-4" data-testid="league-fixtures">
      {rounds.map((r) => (
        <section key={r} aria-labelledby={`round-${r}`}>
          <h3 id={`round-${r}`} className="mb-2 text-base font-semibold text-ink">{t("gl.fixtures.round", { n: r })}</h3>
          <ul className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface">
            {d.fixtures.filter((f) => f.round === r).map((f) => {
              const h = team(f.homeTeamId);
              const a = team(f.awayTeamId);
              const played = f.homeGoals !== null;
              return (
                <li key={f.id} className="flex min-h-14 flex-wrap items-center gap-2 px-3 py-2" data-testid="fixture">
                  <span className="flex min-w-0 flex-1 items-center justify-end gap-2 text-end">
                    <span className="truncate text-ink">{h?.name}</span>
                    {h && <TeamCrest name={h.name} shortName={h.shortName} size={22} useReal={false} />}
                  </span>
                  <span className="w-16 text-center font-display text-lg font-bold tabular-nums text-ink" dir="ltr">
                    {played ? `${f.homeGoals}–${f.awayGoals}` : t("gl.fixtures.vs")}
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {a && <TeamCrest name={a.name} shortName={a.shortName} size={22} useReal={false} />}
                    <span className="truncate text-ink">{a?.name}</span>
                  </span>
                  {canEnter && (
                    <Button variant="ghost" size="sm" onClick={() => setEditing(f)} data-testid="fixture-result">
                      {played ? t("gl.fixtures.edit") : t("gl.fixtures.enter")}
                    </Button>
                  )}
                  {f.scorers.length > 0 && (
                    <p className="w-full text-center text-xs text-ink-muted">
                      {f.scorers.map((s) => (s.goals > 1 ? `${s.displayName} ×${s.goals}` : s.displayName)).join(" · ")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {editing && <ResultDialog key={editing.id} d={d} f={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ScorersPanel({ d }: { d: GroupLeagueDTO }) {
  const { t } = useTranslation("play");
  if (!d.topScorers.length) return <p className="text-base text-ink-muted">{t("gl.scorers.empty")}</p>;
  return (
    <ol className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface px-4" data-testid="league-scorers">
      {d.topScorers.map((s, i) => (
        <li key={s.userId} className="flex min-h-14 items-center gap-3">
          <span className="w-6 font-display text-lg font-bold tabular-nums text-ink-muted" dir="ltr">{i + 1}</span>
          <Avatar name={s.displayName} size={32} />
          <span className="flex min-w-0 flex-1 flex-col">
            <Link to="/play/players/$id" params={{ id: s.userId }} className="truncate text-base text-ink hover:underline">
              {s.displayName}
            </Link>
            <span className="truncate text-xs text-ink-muted">{d.teams.find((x) => x.id === s.teamId)?.name}</span>
          </span>
          <span className="font-display text-xl font-bold tabular-nums text-ink" dir="ltr">{s.goals}</span>
        </li>
      ))}
    </ol>
  );
}

type View = "table" | "fixtures" | "scorers" | "teams";

export function GroupLeague({ groupId, groupName }: { groupId: string; groupName: string }) {
  const { t } = useTranslation(["play", "league"]);
  const q = useGroupLeague(groupId);
  const [view, setView] = useState<View>("table");
  const [confirmDel, setConfirmDel] = useState(false);
  const d = q.data;
  const generate = useLeagueAction(groupId, () => post<GroupLeagueDTO>(`${base(groupId)}/fixtures`), t("gl.toast.fixtures"));
  const finish = useLeagueAction(groupId, () => patch<GroupLeagueDTO>(base(groupId), { status: "finished" }), t("gl.toast.finished"));
  const remove = useLeagueAction(groupId, () => del<GroupLeagueDTO>(base(groupId)), t("gl.toast.deleted"), () => setConfirmDel(false));

  if (q.isLoading) return <Skeleton className="h-64 w-full" rounded="lg" />;
  if (q.isError || !d) return <ErrorState text={t("gl.error")} retryLabel={t("v2.retry")} onRetry={() => void q.refetch()} />;
  if (!d.league)
    return d.canManage ? (
      <CreateLeague groupId={groupId} groupName={groupName} />
    ) : (
      <Card tone="sunk" className="px-5">
        <EmptyState icon={<Trophy size={24} />} text={t("gl.none")} />
      </Card>
    );

  const l = d.league;
  const rows = d.table.map((r) => {
    const tm = d.teams.find((x) => x.id === r.teamId)!;
    return { ...r, team: { id: tm.id, name: tm.name, shortName: tm.shortName } };
  });
  return (
    <div className="flex flex-col gap-4" data-testid="group-league">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-2xl font-semibold text-ink">{l.name}</h2>
        <Badge tone={l.status === "active" ? "success" : "neutral"}>{t(`gl.status.${l.status}`)}</Badge>
      </div>

      {l.status === "setup" ? (
        <>
          <p className="text-base text-ink-muted">{t("gl.setupText")}</p>
          <TeamsPanel d={d} />
          {d.canManage && (
            <div>
              <Button variant="primary" disabled={d.teams.length < 2} loading={generate.isPending} onClick={() => generate.mutate(undefined)} data-testid="league-generate">
                {t("gl.generate", { count: d.teams.length < 2 ? 0 : (d.teams.length * (d.teams.length - 1)) / (l.doubleRound ? 1 : 2) })}
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <SegmentedControl
            label={t("gl.views")}
            value={view}
            onChange={setView}
            size="sm"
            options={[
              { value: "table", label: t("gl.view.table") },
              { value: "fixtures", label: t("gl.view.fixtures") },
              { value: "scorers", label: t("gl.view.scorers") },
              { value: "teams", label: t("gl.view.teams") },
            ]}
          />
          {view === "table" && <StandingsTable rows={rows} caption={l.name} goals testId="group-league-table" />}
          {view === "fixtures" && <FixturesPanel d={d} />}
          {view === "scorers" && <ScorersPanel d={d} />}
          {view === "teams" && <TeamsPanel d={d} />}
        </>
      )}

      {d.canManage && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          {l.status === "active" && (
            <Button variant="secondary" loading={finish.isPending} onClick={() => finish.mutate(undefined)} data-testid="league-finish">
              {t("gl.finish")}
            </Button>
          )}
          <Button variant="ghost" onClick={() => setConfirmDel(true)} data-testid="league-delete">
            {t("gl.delete")}
          </Button>
        </div>
      )}
      <Dialog
        open={confirmDel}
        onOpenChange={setConfirmDel}
        size="sm"
        title={t("gl.deleteTitle")}
        description={t("gl.deleteText")}
        closeLabel={t("gl.cancel")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDel(false)}>{t("gl.cancel")}</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(undefined)}>{t("gl.delete")}</Button>
          </>
        }
      />
    </div>
  );
}
