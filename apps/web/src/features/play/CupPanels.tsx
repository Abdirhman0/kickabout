// Cup authority UI: pending score reports (confirm / reject) and member roles (organizer only).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CaretDown, Check, ShieldCheck, UserPlus, X } from "@phosphor-icons/react";
import type { CupMemberDTO } from "@pw/contracts";
import { Avatar, Badge, Button, Card, GeneratedCrest, Input, SegmentedControl } from "@pw/ui";
import { canDecideReport, type CupDetail, type useCupWrites } from "./cups-api.ts";
import { usePeopleSearch } from "./games-api.ts";

type Writes = ReturnType<typeof useCupWrites>;

export function CupReportsPanel({ detail, writes }: { detail: CupDetail; writes: Writes }) {
  const { t } = useTranslation("play");
  if (!detail.reports.length) return null;
  const team = (id: string | null) => detail.cup.teams.find((x) => x.id === id);
  return (
    <Card className="mb-5 border-warning/40 p-4" data-testid="cup-reports">
      <h2 className="mb-1 text-base font-semibold">{t("v2.cups.reports.title")}</h2>
      <p className="mb-3 text-sm text-ink-muted">{t("v2.cups.reports.lead")}</p>
      <ul className="divide-y divide-line">
        {detail.reports.map((r) => {
          const m = detail.cup.matches.find((x) => x.id === r.matchId);
          const home = team(m?.homeId ?? null);
          const away = team(m?.awayId ?? null);
          const allowed = canDecideReport(detail.permissions, r, m);
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5" data-testid="cup-report">
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-medium text-ink">
                  {home?.name}{" "}
                  <span className="font-display tabular-nums" dir="ltr">
                    {r.homeGoals}–{r.awayGoals}
                  </span>{" "}
                  {away?.name}
                  {r.homePens != null && (
                    <span className="text-ink-muted" dir="ltr">
                      {" "}
                      ({r.homePens}–{r.awayPens} {t("v2.cups.pens")})
                    </span>
                  )}
                </span>
                <span className="block text-xs text-ink-muted">
                  {t("v2.cups.reports.by", {
                    name: r.reportedBy?.name ?? "—",
                    team: team(r.reporterTeamId)?.name ?? "",
                  })}
                </span>
              </span>
              {allowed ? (
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => writes.decide.mutate({ reportId: r.id, action: "confirm" })}
                    loading={writes.decide.isPending}
                    data-testid="report-confirm"
                  >
                    <Check aria-hidden size={16} weight="bold" />
                    {t("v2.cups.reports.confirm")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => writes.decide.mutate({ reportId: r.id, action: "reject" })}
                    data-testid="report-reject"
                  >
                    <X aria-hidden size={16} weight="bold" />
                    {t("v2.cups.reports.reject")}
                  </Button>
                </span>
              ) : (
                <Badge tone="warning">{t("v2.cups.reports.waiting")}</Badge>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function CupMembersPanel({ detail, writes }: { detail: CupDetail; writes: Writes }) {
  const { t } = useTranslation("play");
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"captain" | "manager">("captain");
  const [teamId, setTeamId] = useState(detail.cup.teams[0]?.id ?? "");
  const people = usePeopleSearch(q);
  if (!detail.permissions.canEdit) return null;
  const captainOf = (teamIdX: string) =>
    detail.members.find((m) => m.role === "captain" && m.teamId === teamIdX);
  const roleLabel = (m: CupMemberDTO) => t(`v2.cups.roles.${m.role}`);
  return (
    <Card as="div" className="mb-5 p-0" data-testid="cup-members">
      <details className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 text-base font-semibold [&::-webkit-details-marker]:hidden">
          <ShieldCheck aria-hidden size={20} weight="duotone" className="text-brand" />
          {t("v2.cups.members.title")}
          <span className="ms-auto text-sm font-normal text-ink-muted">
            {t("v2.cups.members.summary", {
              captains: detail.members.filter((m) => m.role === "captain").length,
              teams: detail.cup.teams.length,
            })}
          </span>
          <CaretDown
            aria-hidden
            size={16}
            className="text-ink-muted transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="px-4 pb-4">
          <p className="mb-3 text-sm text-ink-muted">{t("v2.cups.members.lead")}</p>

          <ul className="mb-4 grid gap-2 sm:grid-cols-2">
            {detail.cup.teams.map((team) => {
              const c = captainOf(team.id);
              return (
                <li key={team.id} className="flex items-center gap-2.5 rounded-lg bg-surface-2 px-3 py-2">
                  <GeneratedCrest seed={team.seed} code={team.code} size={26} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{team.name}</span>
                  {c ? (
                    <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <bdi>{c.name}</bdi>
                      <button
                        type="button"
                        className="grid size-7 place-items-center rounded-full hover:bg-surface-3"
                        aria-label={t("v2.cups.members.remove", { name: c.name })}
                        onClick={() => writes.removeMember.mutate(c.userId)}
                      >
                        <X aria-hidden size={14} />
                      </button>
                    </span>
                  ) : (
                    <span className="text-xs text-ink-muted">{t("v2.cups.members.noCaptain")}</span>
                  )}
                </li>
              );
            })}
          </ul>

          {detail.members.some((m) => m.role !== "captain") && (
            <ul className="mb-4 flex flex-wrap gap-2">
              {detail.members
                .filter((m) => m.role !== "captain")
                .map((m) => (
                  <li
                    key={m.userId}
                    className="flex items-center gap-1.5 rounded-full bg-surface-2 py-1 ps-1 pe-2 text-sm"
                  >
                    <Avatar name={m.name} size={24} />
                    <bdi>{m.name}</bdi>
                    <Badge tone={m.role === "organizer" ? "brand" : "neutral"}>{roleLabel(m)}</Badge>
                    {m.role === "manager" && (
                      <button
                        type="button"
                        className="grid size-6 place-items-center rounded-full hover:bg-surface-3"
                        aria-label={t("v2.cups.members.remove", { name: m.name })}
                        onClick={() => writes.removeMember.mutate(m.userId)}
                      >
                        <X aria-hidden size={12} />
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          )}

          <div className="flex flex-col gap-2.5 rounded-lg border border-line p-3">
            <SegmentedControl
              label={t("v2.cups.members.roleLabel")}
              value={role}
              onChange={setRole}
              options={[
                { value: "captain", label: t("v2.cups.roles.captain") },
                { value: "manager", label: t("v2.cups.roles.manager") },
              ]}
            />
            {role === "captain" && (
              <select
                className="h-11 rounded-md border border-line bg-surface px-3 text-sm"
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                aria-label={t("v2.cups.members.team")}
              >
                {detail.cup.teams.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            )}
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("v2.cups.members.search")}
              aria-label={t("v2.cups.members.search")}
              data-testid="cup-member-search"
            />
            {q.trim().length >= 2 && (
              <ul className="divide-y divide-line">
                {(people.data ?? []).map((p) => (
                  <li key={p.userId} className="flex items-center gap-2.5 py-2">
                    <Avatar name={p.displayName} size={28} />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      <bdi>{p.displayName}</bdi>
                      {p.areaLabel && <span className="text-ink-muted"> · {p.areaLabel}</span>}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid="cup-member-add"
                      onClick={() => {
                        writes.addMember.mutate({
                          userId: p.userId,
                          role,
                          ...(role === "captain" ? { teamId } : {}),
                        });
                        setQ("");
                      }}
                    >
                      <UserPlus aria-hidden size={16} />
                      {t("v2.cups.members.add")}
                    </Button>
                  </li>
                ))}
                {people.data?.length === 0 && (
                  <li className="py-2 text-sm text-ink-muted">{t("v2.cups.members.noResults")}</li>
                )}
              </ul>
            )}
          </div>
        </div>
      </details>
    </Card>
  );
}
