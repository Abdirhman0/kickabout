// /you/admin — the app admin's console: people & roles (with coach groups), reports, content, demo content.
import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowLeft, CaretDown, Eye, EyeSlash, Flag, MagnifyingGlass, ShieldCheck, Trash, X } from "@phosphor-icons/react";
import type { AdminReportDTO, AdminUserDTO, ContentType, Role } from "@pw/contracts";
import { Avatar, Badge, Button, buttonClass, Card, Dialog, EmptyState, ErrorState, Field, GeneratedCrest, Input, LoadingState, Select, Skeleton, Toggle, cx } from "@pw/ui";
import { useMe } from "../../lib/auth.ts";
import { useDocumentTitle } from "../../shell/Page.tsx";
import { ClipsQueueSection } from "./ClipsQueue.tsx";
import { LiveDemoSection } from "./LiveDemo.tsx";
import {
  PAGE_SIZE, adminApi, useAdminAction, useAdminGroups, useAdminUsers, useAppSettings, useDemoCounts, useReports, useUserGroups,
} from "./api.ts";

const ROLES: Role[] = ["player", "coach", "owner", "admin"];
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export function AdminPage() {
  const { t } = useTranslation(["admin", "common"]);
  useDocumentTitle(t("title"));
  const { data: me, isLoading } = useMe();
  if (isLoading) return <LoadingState label={t("common:state.loading")} />;
  if (!me || me.role !== "admin")
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 pt-8">
        <Card className="p-6">
          <EmptyState className="py-0" icon={<ShieldCheck size={24} />} title={t("forbiddenTitle")} text={t("forbiddenText")} action={<Link to="/you" className={buttonClass({ variant: "secondary" })}>{t("back")}</Link>} />
        </Card>
      </div>
    );
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-8 px-4 pb-24 pt-5 desk:px-6 desk:pt-8" data-testid="admin-page">
      <div>
        <Link to="/you" className="mb-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
          <ArrowLeft aria-hidden size={16} className="rtl:-scale-x-100" />
          {t("back")}
        </Link>
        <h1 className="text-3xl font-semibold tracking-[-0.015em] text-ink desk:text-4xl">{t("title")}</h1>
        <p className="mt-1.5 text-lg text-ink-muted">{t("lead")}</p>
      </div>
      <PeopleSection meId={me.id} />
      <ReportsSection />
      <ClipsQueueSection />
      <ContentSection />
      <LiveDemoSection />
      <DemoSection />
    </div>
  );
}

function Section({ title, text, children, id }: { title: string; text?: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h2 id={id} className="text-xl font-semibold text-ink">{title}</h2>
        {text && <p className="mt-0.5 text-sm text-ink-muted">{text}</p>}
      </div>
      {children}
    </section>
  );
}

// ── People ──────────────────────────────────────────────────────────────────
function PeopleSection({ meId }: { meId: string }) {
  const { t } = useTranslation(["admin", "common"]);
  const [q, setQ] = useState("");
  const [role, setRole] = useState<Role | "">("");
  const [page, setPage] = useState(1);
  const users = useAdminUsers(q, role, page);
  const pages = Math.max(1, Math.ceil((users.data?.total ?? 0) / PAGE_SIZE));
  return (
    <Section title={t("people.title")} id="admin-people">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <MagnifyingGlass aria-hidden size={18} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted" />
          <Input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder={t("people.searchPlaceholder")}
            aria-label={t("people.search")}
            className="ps-10"
            data-testid="admin-user-search"
          />
        </div>
        <Select aria-label={t("people.anyRole")} value={role} onChange={(e) => { setRole(e.target.value as Role | ""); setPage(1); }} className="sm:!w-44">
          <option value="">{t("people.anyRole")}</option>
          {ROLES.map((r) => (
            <option key={r} value={r}>{t(`role.${r}`)}</option>
          ))}
        </Select>
      </div>
      {users.isLoading ? (
        <Skeleton className="h-48 w-full" rounded="lg" />
      ) : users.isError ? (
        <ErrorState text={t("errors.generic")} retryLabel={t("common:state.retry")} onRetry={() => void users.refetch()} />
      ) : !users.data?.items.length ? (
        <Card tone="sunk" className="p-5"><p className="text-base text-ink-muted">{t("people.empty")}</p></Card>
      ) : (
        <>
          <p className="text-sm text-ink-muted" aria-live="polite">{t("people.total", { count: users.data.total })}</p>
          <ul className="flex flex-col rounded-lg border border-line bg-surface" data-testid="admin-users">
            {users.data.items.map((u) => (
              <UserRow key={u.id} u={u} self={u.id === meId} />
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-between gap-2">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("people.prev")}</Button>
              <span className="text-sm text-ink-muted">{t("people.page", { page, pages })}</span>
              <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>{t("people.next")}</Button>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function UserRow({ u, self }: { u: AdminUserDTO; self: boolean }) {
  const { t } = useTranslation("admin");
  const [open, setOpen] = useState(false);
  const setRole = useAdminAction((r: Role) => adminApi.setRole(u.id, r), (r) => t("people.roleSaved", { name: r.displayName, role: t(`role.${r.role}`) }));
  return (
    <li className="border-b border-line last:border-b-0" data-testid="admin-user-row">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Avatar name={u.displayName} size={40} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-base font-semibold text-ink">
            <span className="truncate">{u.displayName}</span>
            {self && <Badge tone="brand">{t("people.you")}</Badge>}
            {u.isDemo && <Badge>{t("people.demo")}</Badge>}
          </p>
          <p className="truncate text-sm text-ink-muted" dir="ltr">{u.email}</p>
        </div>
        <Select
          aria-label={t("people.roleLabel", { name: u.displayName })}
          value={u.role}
          disabled={setRole.isPending}
          onChange={(e) => setRole.mutate(e.target.value as Role)}
          className="!w-auto min-w-32"
          data-testid="admin-role"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>{t(`role.${r}`)}</option>
          ))}
        </Select>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium text-ink-muted hover:bg-surface-2 hover:text-ink"
        >
          {t("people.groupsCount", { count: u.groupCount })}
          <CaretDown aria-hidden size={14} className={cx("transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open && <UserGroups u={u} />}
    </li>
  );
}

function UserGroups({ u }: { u: AdminUserDTO }) {
  const { t } = useTranslation(["admin", "play"]);
  const groups = useUserGroups(u.id, true);
  const [q, setQ] = useState("");
  const found = useAdminGroups(q);
  const attach = useAdminAction((g: { id: string; name: string }) => adminApi.attach(u.id, g.id), (_r, g) => t("people.attached", { name: u.displayName, group: g.name }));
  const detach = useAdminAction((g: { id: string; name: string }) => adminApi.detach(u.id, g.id), (_r, g) => t("people.detached", { group: g.name }));
  const mine = new Set((groups.data ?? []).map((g) => g.id));
  return (
    <div className="flex flex-col gap-3 border-t border-line bg-surface-2 px-4 py-3">
      <div>
        <p className="text-sm font-semibold text-ink">{t("people.coachGroups")}</p>
        <p className="text-sm text-ink-muted">{t("people.coachGroupsText")}</p>
      </div>
      {groups.isLoading ? (
        <Skeleton className="h-10 w-full" />
      ) : !groups.data?.length ? (
        <p className="text-sm text-ink-muted">{t("people.noGroups")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {groups.data.map((g) => (
            <li key={g.id} className="flex min-h-11 items-center gap-2">
              <GeneratedCrest seed={g.crestSeed} code={g.shortCode} size={28} />
              <Link to="/play/groups/$id" params={{ id: g.id }} className="min-w-0 flex-1 truncate text-sm text-ink hover:text-brand">{g.name}</Link>
              <Badge tone={g.role === "player" ? "neutral" : "brand"}>{t(`play:v2.role.${g.role}`)}</Badge>
              {g.role !== "organizer" && (
                <Button variant="ghost" size="sm" aria-label={t("people.detach", { group: g.name })} loading={detach.isPending && detach.variables?.id === g.id} onClick={() => detach.mutate(g)}>
                  <X aria-hidden size={16} />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Field label={t("people.addGroup")}>
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("people.groupSearchPlaceholder")} aria-label={t("people.groupSearch")} data-testid="admin-group-search" />
      </Field>
      {q.trim().length >= 1 && (
        <ul className="flex flex-col gap-1" aria-live="polite">
          {found.data?.filter((g) => !mine.has(g.id)).map((g) => (
            <li key={g.id} className="flex min-h-11 items-center gap-2">
              <GeneratedCrest seed={g.crestSeed} code={g.shortCode} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{g.name}</span>
                <span className="block truncate text-xs text-ink-muted">{g.homeLabel}</span>
              </span>
              <Button variant="secondary" size="sm" loading={attach.isPending && attach.variables?.id === g.id} onClick={() => attach.mutate(g)} data-testid="admin-attach">
                {t("people.attach")}
              </Button>
            </li>
          ))}
          {found.data && found.data.filter((g) => !mine.has(g.id)).length === 0 && <li className="text-sm text-ink-muted">{t("people.noGroupMatches")}</li>}
        </ul>
      )}
    </div>
  );
}

// ── Reports ─────────────────────────────────────────────────────────────────
function ReportsSection() {
  const { t, i18n } = useTranslation(["admin", "common"]);
  const reports = useReports();
  return (
    <Section title={t("reports.title")} id="admin-reports">
      {reports.isLoading ? (
        <Skeleton className="h-32 w-full" rounded="lg" />
      ) : reports.isError ? (
        <ErrorState text={t("errors.generic")} retryLabel={t("common:state.retry")} onRetry={() => void reports.refetch()} />
      ) : !reports.data?.length ? (
        <Card tone="sunk" className="p-5"><EmptyState className="py-0" icon={<Flag size={24} />} text={t("reports.empty")} /></Card>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="admin-reports">
          {reports.data.map((r) => (
            <ReportRow key={r.id} r={r} locale={i18n.language} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function ReportRow({ r, locale }: { r: AdminReportDTO; locale: string }) {
  const { t } = useTranslation("admin");
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(r.createdAt));
  return (
    <li>
      <Card className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warning">{t(`reports.type.${r.targetType}`, { defaultValue: r.targetType })}</Badge>
          {r.target.hidden && <Badge>{t("reports.hiddenBadge")}</Badge>}
          <span className="min-w-0 flex-1 truncate text-base font-semibold text-ink">
            {r.target.exists ? r.target.label ?? r.targetId : <span className="text-ink-muted">{t("reports.gone")}</span>}
          </span>
        </div>
        <p className="text-base text-ink">{r.reason}</p>
        <p className="text-sm text-ink-muted">
          {r.reporter ? t("reports.by", { name: r.reporter.displayName }) : t("reports.byUnknown")} · {when}
        </p>
        {r.target.exists && (r.target.path || r.target.contentType) && (
          <ContentActions type={r.target.contentType} id={r.targetId} hidden={r.target.hidden} path={r.target.path} />
        )}
      </Card>
    </li>
  );
}

/** Open / hide / delete for one game, group or place. */
function ContentActions({ type, id, hidden, path }: { type: ContentType | null; id: string; hidden: boolean | null; path: string | null }) {
  const { t } = useTranslation(["admin", "common"]);
  const [confirm, setConfirm] = useState(false);
  const hide = useAdminAction((h: boolean) => adminApi.hide(type!, id, h), (_r, h) => t(h ? "content.hidden" : "content.shown"));
  const remove = useAdminAction(() => adminApi.remove(type!, id), () => t("content.deleted"));
  const typeLabel = type ? t(`reports.type.${type}`).toLowerCase() : "";
  return (
    <div className="flex flex-wrap gap-2">
      {path && (
        <a href={path} className={buttonClass({ variant: "secondary", size: "sm" })}>
          {t("content.open")}
        </a>
      )}
      {type && (
        <>
          <Button variant="secondary" size="sm" iconStart={hidden ? <Eye size={16} /> : <EyeSlash size={16} />} loading={hide.isPending} onClick={() => hide.mutate(!hidden)} data-testid="admin-hide">
            {hidden ? t("content.unhide") : t("content.hide")}
          </Button>
          <Button variant="danger" size="sm" iconStart={<Trash size={16} />} onClick={() => setConfirm(true)} data-testid="admin-delete">
            {t("content.delete")}
          </Button>
          <Dialog
            open={confirm}
            onOpenChange={setConfirm}
            title={t("content.confirmTitle", { type: typeLabel })}
            description={t("content.confirmText")}
            closeLabel={t("common:actions.close")}
            size="sm"
            footer={
              <>
                <Button variant="ghost" onClick={() => setConfirm(false)}>{t("common:actions.cancel")}</Button>
                <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(undefined, { onSuccess: () => setConfirm(false) })}>
                  {t("content.delete")}
                </Button>
              </>
            }
          />
        </>
      )}
    </div>
  );
}

// ── Content by link ─────────────────────────────────────────────────────────
function ContentSection() {
  const { t } = useTranslation("admin");
  const [raw, setRaw] = useState("");
  const [type, setType] = useState<ContentType>("game");
  const id = UUID.exec(raw)?.[0] ?? null;
  const detected: ContentType | null = /\/play\/games\//.test(raw) ? "game" : /\/play\/groups\//.test(raw) ? "group" : null;
  const effective = detected ?? type;
  const path = id && effective !== "place" ? `/play/${effective === "game" ? "games" : "groups"}/${id}` : null;
  return (
    <Section title={t("content.title")} text={t("content.text")} id="admin-content">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label={t("content.input")} className="flex-1">
            <Input value={raw} onChange={(e) => setRaw(e.target.value)} placeholder={t("content.inputPlaceholder")} dir="ltr" data-testid="admin-content-input" />
          </Field>
          <Field label={t("content.type")} className="sm:w-40">
            <Select value={effective} disabled={!!detected} onChange={(e) => setType(e.target.value as ContentType)}>
              {(["game", "group", "place"] as const).map((x) => (
                <option key={x} value={x}>{t(`reports.type.${x}`)}</option>
              ))}
            </Select>
          </Field>
        </div>
        {raw.trim() && !id && <p className="text-sm text-danger">{t("content.invalid")}</p>}
        {id && <ContentActions key={`${effective}:${id}`} type={effective} id={id} hidden={null} path={path} />}
      </Card>
    </Section>
  );
}

// ── Demo content ────────────────────────────────────────────────────────────
function DemoSection() {
  const { t } = useTranslation(["admin", "common"]);
  const settings = useAppSettings();
  const counts = useDemoCounts();
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const toggle = useAdminAction((v: boolean) => adminApi.setHideDemo(v), (r) => t(r.hideDemo ? "demo.hiddenOn" : "demo.hiddenOff"));
  const wipe = useAdminAction(() => adminApi.deleteDemo(), (r) => t("demo.deleted", { count: r.deleted.total }));
  const c = counts.data;
  const rows = c ? (["users", "groups", "games", "pitches", "teams", "places"] as const).map((k) => ({ k, n: c[k] })) : [];
  return (
    <Section title={t("demo.title")} text={t("demo.text")} id="admin-demo">
      <Card className="flex flex-col gap-4 p-4">
        <Toggle
          checked={settings.data?.hideDemo ?? false}
          disabled={!settings.data || toggle.isPending}
          onChange={(v) => toggle.mutate(v)}
          label={t("demo.hide")}
          description={t("demo.hideText")}
        />
        <div className="border-t border-line pt-4">
          <p className="mb-2 text-sm font-semibold text-ink">{t("demo.counts")}</p>
          {counts.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : c && c.total === 0 ? (
            <p className="text-sm text-ink-muted">{t("demo.none")}</p>
          ) : (
            <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-testid="admin-demo-counts">
              {rows.map((x) => (
                <div key={x.k} className="rounded-md border border-line px-3 py-2">
                  <dt className="text-xs text-ink-muted">{t(`demo.${x.k}`)}</dt>
                  <dd dir="ltr" className="text-lg font-semibold tabular-nums text-ink">{x.n}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <Button variant="danger" className="self-start" iconStart={<Trash size={18} />} disabled={!c || c.total === 0} onClick={() => { setTyped(""); setConfirm(true); }} data-testid="admin-demo-delete">
          {t("demo.delete")}
        </Button>
      </Card>
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t("demo.deleteTitle")}
        description={t("demo.deleteText", { count: c?.total ?? 0 })}
        closeLabel={t("common:actions.close")}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>{t("common:actions.cancel")}</Button>
            <Button variant="danger" disabled={typed !== "DELETE"} loading={wipe.isPending} onClick={() => wipe.mutate(undefined, { onSuccess: () => setConfirm(false) })} data-testid="admin-demo-confirm">
              {t("demo.delete")}
            </Button>
          </>
        }
      >
        <Field label={t("demo.typeToConfirm")}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} dir="ltr" autoComplete="off" placeholder="DELETE" data-testid="admin-demo-typed" />
        </Field>
      </Dialog>
    </Section>
  );
}

