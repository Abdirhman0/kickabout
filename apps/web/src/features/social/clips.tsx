// Video clips UI: a click-to-play embed (YouTube / TikTok iframe; anything else is a link card), the clip card with
// like + menu (report, approve, hide, classic, delete), the "Add clip" sheet, per-game / per-match sections and the
// Discover strips (public highlights, classic "historic moments").
import { useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowSquareOut, Check, DotsThree, EyeSlash, Flag, Heart, LinkSimple, Play, Plus, Star, Trash } from "@phosphor-icons/react";
import { CLIP_PUBLIC_LIKES, parseClipUrl, type ClipDTO, type UserRef } from "@pw/contracts";
import { Badge, Button, Chip, cx, Dialog, Field, IconButton, Input, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Sheet, Textarea, toast } from "@pw/ui";
import { ApiError } from "../../lib/api.ts";
import { useMe } from "../../lib/auth.ts";
import { useClipActions, useClipPermission, useClips } from "./api.ts";

const PROVIDER_LABEL: Record<ClipDTO["provider"], string> = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", other: "" };

function useClipErrorText() {
  const { t } = useTranslation("social");
  return (e: unknown) => t(`clips.errors.${e instanceof ApiError ? e.code : "generic"}`, { defaultValue: t("clips.errors.generic") });
}

/** Chalk-line pitch motif used as the clip "thumbnail" (no third-party request until the viewer presses play). */
function PitchMotif() {
  return (
    <svg aria-hidden viewBox="0 0 160 90" className="absolute inset-0 size-full opacity-15" preserveAspectRatio="none">
      <g fill="none" stroke="var(--color-pitch-line)" strokeWidth="0.8">
        <rect x="4" y="4" width="152" height="82" />
        <line x1="80" y1="4" x2="80" y2="86" />
        <circle cx="80" cy="45" r="11" />
      </g>
    </svg>
  );
}

export function ClipEmbed({ clip }: { clip: Pick<ClipDTO, "url" | "provider" | "embedUrl" | "title"> }) {
  const { t } = useTranslation("social");
  const [playing, setPlaying] = useState(false);
  const tall = clip.provider === "tiktok";
  const provider = PROVIDER_LABEL[clip.provider];
  if (!clip.embedUrl) {
    let host = "";
    try {
      host = new URL(clip.url).hostname.replace(/^www\./, "");
    } catch {
      /* stored urls are validated */
    }
    return (
      <a
        href={clip.url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="relative flex aspect-video items-center justify-center overflow-hidden bg-pitch text-pitch-line outline-none focus-visible:outline-2 focus-visible:outline-focus"
        data-testid="clip-link"
      >
        <PitchMotif />
        <span className="relative flex flex-col items-center gap-2 px-4 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-surface text-ink">
            <LinkSimple aria-hidden size={22} />
          </span>
          <span className="inline-flex items-center gap-1.5 text-sm font-medium">
            {provider ? t("clips.openOn", { provider }) : t("clips.openLink")}
            <ArrowSquareOut aria-hidden size={14} className="rtl:-scale-x-100" />
          </span>
          <span className="max-w-full truncate text-xs opacity-80" dir="ltr">{host}</span>
        </span>
      </a>
    );
  }
  if (!playing) {
    return (
      <button
        type="button"
        onClick={() => setPlaying(true)}
        className="group relative flex aspect-video w-full items-center justify-center overflow-hidden bg-pitch text-pitch-line outline-none focus-visible:outline-2 focus-visible:outline-focus"
        aria-label={t("clips.play", { title: clip.title })}
        data-testid="clip-play"
      >
        <PitchMotif />
        <span className="relative flex flex-col items-center gap-2">
          <span className="grid size-14 place-items-center rounded-full bg-surface text-ink transition-transform group-hover:scale-105 motion-reduce:transition-none">
            <Play aria-hidden size={26} weight="fill" />
          </span>
          <span className="text-xs opacity-85">{provider}</span>
        </span>
      </button>
    );
  }
  return (
    <div className="flex justify-center bg-black">
      <iframe
        src={`${clip.embedUrl}${clip.provider === "youtube" ? "?autoplay=1&rel=0" : ""}`}
        title={clip.title}
        className={cx("block border-0", tall ? "aspect-[9/16] h-[min(36rem,75vh)] max-w-full" : "aspect-video w-full")}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        data-testid="clip-iframe"
      />
    </div>
  );
}

function ReportDialog({ clip, open, onOpenChange }: { clip: ClipDTO; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation("social");
  const [reason, setReason] = useState("");
  const { report } = useClipActions();
  const errorText = useClipErrorText();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t("clips.report.title")}
      description={t("clips.report.text")}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button
            variant="danger"
            disabled={reason.trim().length < 3}
            loading={report.isPending}
            data-testid="clip-report-send"
            onClick={() =>
              report.mutate(
                { id: clip.id, reason: reason.trim() },
                { onSuccess: () => { onOpenChange(false); setReason(""); toast.success(t("clips.report.sent")); }, onError: (e) => toast.error(errorText(e)) },
              )
            }
          >
            {t("clips.report.send")}
          </Button>
        </>
      }
    >
      <Field label={t("clips.report.reason")}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} data-testid="clip-report-reason" />
      </Field>
    </Dialog>
  );
}

function ClipMenu({ clip }: { clip: ClipDTO }) {
  const { t } = useTranslation("social");
  const { data: me } = useMe();
  const a = useClipActions();
  const errorText = useClipErrorText();
  const [reporting, setReporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  if (!me) return null;
  const mine = clip.createdBy?.userId === me.id;
  const isAdmin = me.role === "admin";
  const set = (b: { status?: ClipDTO["status"]; classic?: boolean }, ok: string) =>
    a.update.mutate({ id: clip.id, ...b }, { onSuccess: () => toast.success(ok), onError: (e) => toast.error(errorText(e)) });
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={t("clips.menu")} icon={<DotsThree size={22} weight="bold" />} size="sm" data-testid="clip-menu" />
        </MenuTrigger>
        <MenuContent>
          {clip.canModerate && clip.status !== "public" && (
            <MenuItem icon={<Check size={18} />} onSelect={() => set({ status: "public" }, t("clips.approved"))} data-testid="clip-approve">
              {clip.status === "hidden" ? t("clips.unhide") : t("clips.approve")}
            </MenuItem>
          )}
          {clip.canModerate && clip.status !== "hidden" && (
            <MenuItem icon={<EyeSlash size={18} />} onSelect={() => set({ status: "hidden" }, t("clips.hidden"))} data-testid="clip-hide">
              {t("clips.hide")}
            </MenuItem>
          )}
          {isAdmin && (
            <MenuItem icon={<Star size={18} />} onSelect={() => set({ classic: !clip.isClassic }, clip.isClassic ? t("clips.classicOff") : t("clips.classicOn"))}>
              {clip.isClassic ? t("clips.unmarkClassic") : t("clips.markClassic")}
            </MenuItem>
          )}
          {!mine && (
            <MenuItem icon={<Flag size={18} />} onSelect={() => setReporting(true)} data-testid="clip-report">
              {t("clips.report.action")}
            </MenuItem>
          )}
          {clip.canDelete && (
            <>
              <MenuSeparator />
              <MenuItem tone="danger" icon={<Trash size={18} />} onSelect={() => setDeleting(true)} data-testid="clip-delete">
                {t("clips.delete")}
              </MenuItem>
            </>
          )}
        </MenuContent>
      </Menu>
      <ReportDialog clip={clip} open={reporting} onOpenChange={setReporting} />
      <Dialog
        open={deleting}
        onOpenChange={setDeleting}
        size="sm"
        title={t("clips.deleteTitle")}
        description={t("clips.deleteText")}
        closeLabel={t("common:actions.close")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>{t("common:actions.cancel")}</Button>
            <Button
              variant="danger"
              loading={a.remove.isPending}
              data-testid="clip-delete-confirm"
              onClick={() => a.remove.mutate(clip.id, { onSuccess: () => { setDeleting(false); toast.success(t("clips.deleted")); }, onError: (e) => toast.error(errorText(e)) })}
            >
              {t("clips.delete")}
            </Button>
          </>
        }
      />
    </>
  );
}

function LikeButton({ clip }: { clip: ClipDTO }) {
  const { t } = useTranslation("social");
  const { data: me } = useMe();
  const { like } = useClipActions();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [optimistic, setOptimistic] = useState<{ on: boolean; likes: number } | null>(null);
  const on = optimistic?.on ?? clip.likedByMe;
  const likes = optimistic?.likes ?? clip.likes;
  const content = (
    <>
      <Heart aria-hidden size={18} weight={on ? "fill" : "regular"} className={on ? "text-danger" : undefined} />
      <span dir="ltr" className="tabular-nums">{likes}</span>
    </>
  );
  const cls = "inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-ink outline-none hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-focus";
  if (!me) {
    return (
      <Link to="/auth/login" search={{ next: path }} className={cls} aria-label={t("clips.likeSignIn")}>
        {content}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      aria-pressed={on}
      aria-label={on ? t("clips.unlike", { count: likes }) : t("clips.like", { count: likes })}
      disabled={clip.status === "hidden"}
      data-testid="clip-like"
      onClick={() => {
        const next = !on;
        setOptimistic({ on: next, likes: Math.max(0, likes + (next ? 1 : -1)) });
        like.mutate({ id: clip.id, on: next }, { onSettled: () => setOptimistic(null) });
      }}
    >
      {content}
    </button>
  );
}

export function ClipCard({ clip, context }: { clip: ClipDTO; context?: ReactNode }) {
  const { t } = useTranslation("social");
  return (
    <article className="overflow-hidden rounded-lg border border-line bg-surface" data-testid="clip-card" data-clip-id={clip.id} data-status={clip.status}>
      <ClipEmbed clip={clip} />
      <div className="flex items-start gap-2 p-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-ink" dir="auto">{clip.title}</h3>
          <p className="truncate text-sm text-ink-muted">
            {clip.createdBy && (
              <Link to="/play/players/$id" params={{ id: clip.createdBy.userId }} className="underline-offset-4 hover:text-ink hover:underline">
                <bdi>{clip.createdBy.displayName}</bdi>
              </Link>
            )}
            {context}
            {!context && clip.game && (
              <>
                {" · "}
                <Link to="/play/games/$id" params={{ id: clip.game.id }} className="underline-offset-4 hover:text-ink hover:underline"><bdi>{clip.game.title}</bdi></Link>
              </>
            )}
          </p>
          {clip.tagged.length > 0 && (
            <p className="mt-0.5 truncate text-xs text-ink-muted">{t("clips.withNames", { names: clip.tagged.map((u) => u.displayName).join(", ") })}</p>
          )}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {clip.status === "pending" && <Badge tone="warning">{t("clips.pendingBadge", { count: CLIP_PUBLIC_LIKES })}</Badge>}
            {clip.status === "hidden" && <Badge tone="danger">{t("clips.hiddenBadge")}</Badge>}
            {clip.isClassic && <Badge tone="info">{t("clips.classicBadge")}</Badge>}
          </div>
        </div>
        <LikeButton clip={clip} />
        <ClipMenu clip={clip} />
      </div>
    </article>
  );
}

/** "Add clip" sheet for a finished game or a league match. */
export function AddClipSheet({ open, onOpenChange, gameId, leagueMatchId, taggable = [], publishesNow }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  gameId?: string;
  leagueMatchId?: string;
  taggable?: UserRef[];
  publishesNow: boolean;
}) {
  const { t } = useTranslation("social");
  const { create } = useClipActions();
  const errorText = useClipErrorText();
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const parsed = url.trim() ? parseClipUrl(url) : null;
  const urlError = url.trim().length > 8 && !parsed ? t("clips.add.badUrl") : undefined;
  const ok = !!parsed && title.trim().length >= 2;
  const reset = () => { setUrl(""); setTitle(""); setTags([]); };
  const submit = () =>
    create.mutate(
      { url: url.trim(), title: title.trim(), gameId, leagueMatchId, taggedUserIds: tags },
      {
        onSuccess: (c) => {
          toast.success(c.status === "public" ? t("clips.add.addedPublic") : t("clips.add.addedPending", { count: CLIP_PUBLIC_LIKES }));
          reset();
          onOpenChange(false);
        },
        onError: (e) => toast.error(errorText(e)),
      },
    );
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("clips.add.title")}
      description={publishesNow ? t("clips.add.leadPublic") : t("clips.add.leadPending", { count: CLIP_PUBLIC_LIKES })}
      closeLabel={t("common:actions.close")}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t("common:actions.cancel")}</Button>
          <Button variant="primary" className="ms-auto" disabled={!ok} loading={create.isPending} onClick={submit} data-testid="clip-submit">
            {t("clips.add.submit")}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (ok) submit(); }}>
        <Field
          label={t("clips.add.url")}
          hint={parsed ? (parsed.embedUrl ? t("clips.add.embeds", { provider: PROVIDER_LABEL[parsed.provider] }) : t("clips.add.linkOnly")) : t("clips.add.urlHint")}
          error={urlError}
        >
          <Input type="url" inputMode="url" dir="ltr" autoComplete="off" placeholder="https://youtu.be/…" value={url} onChange={(e) => setUrl(e.target.value)} maxLength={500} data-testid="clip-url" />
        </Field>
        <Field label={t("clips.add.titleLabel")}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t("clips.add.titlePlaceholder")} data-testid="clip-title" />
        </Field>
        {taggable.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink">{t("clips.add.tag")}</legend>
            <div className="flex flex-wrap gap-2">
              {taggable.map((u) => (
                <Chip key={u.userId} selected={tags.includes(u.userId)} onClick={() => setTags((x) => (x.includes(u.userId) ? x.filter((y) => y !== u.userId) : [...x, u.userId]))}>
                  <bdi>{u.displayName}</bdi>
                </Chip>
              ))}
            </div>
          </fieldset>
        )}
      </form>
    </Sheet>
  );
}

/** Clips of a finished game or a league match, with "Add clip" for those allowed. */
export function ClipsSection({ gameId, leagueMatchId, taggable }: { gameId?: string; leagueMatchId?: string; taggable?: UserRef[] }) {
  const { t } = useTranslation("social");
  const { data: me } = useMe();
  const scope = gameId ? { gameId } : { leagueMatchId: leagueMatchId! };
  const q = useClips(scope);
  const perm = useClipPermission(scope, !!me);
  const [adding, setAdding] = useState(false);
  const items = q.data?.items ?? [];
  const canPost = !!perm.data?.canPost;
  if (!items.length && !canPost) return null;
  return (
    <section aria-labelledby="clips-h" data-testid="clips-section">
      <div className="mb-3 flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 id="clips-h" className="text-xl font-semibold text-ink">{t("clips.title")}</h2>
        {canPost && (
          <Button variant="secondary" size="sm" iconStart={<Plus aria-hidden size={16} />} onClick={() => setAdding(true)} data-testid="add-clip">
            {t("clips.add.open")}
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-5 text-sm text-ink-muted">{t("clips.empty")}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {items.map((c) => (
            <li key={c.id}>
              <ClipCard clip={c} />
            </li>
          ))}
        </ul>
      )}
      {canPost && (
        <AddClipSheet open={adding} onOpenChange={setAdding} gameId={gameId} leagueMatchId={leagueMatchId} taggable={taggable} publishesNow={!!perm.data?.publishesNow} />
      )}
    </section>
  );
}

/** Small card in a horizontal strip; opens the full clip in a dialog. */
export function ClipTile({ clip, label }: { clip: ClipDTO; label?: ReactNode }) {
  const { t } = useTranslation("social");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group block w-full overflow-hidden rounded-lg border border-line bg-surface text-start outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-focus"
        data-testid="clip-tile"
      >
        <span className="relative flex aspect-video items-center justify-center overflow-hidden bg-pitch text-pitch-line">
          <PitchMotif />
          <span className="relative grid size-12 place-items-center rounded-full bg-surface text-ink transition-transform group-hover:scale-105 motion-reduce:transition-none">
            <Play aria-hidden size={22} weight="fill" />
          </span>
          {PROVIDER_LABEL[clip.provider] && <span className="absolute bottom-1.5 start-2 text-xs opacity-85">{PROVIDER_LABEL[clip.provider]}</span>}
          <span className="absolute bottom-1.5 end-2 inline-flex items-center gap-1 text-xs opacity-85">
            <Heart aria-hidden size={12} weight="fill" />
            <span dir="ltr" className="tabular-nums">{clip.likes}</span>
          </span>
        </span>
        <span className="block truncate px-3 pt-2.5 text-sm font-semibold text-ink" dir="auto">{clip.title}</span>
        <span className="block truncate px-3 pb-3 pt-0.5 text-xs text-ink-muted">{label ?? clip.createdBy?.displayName ?? ""}</span>
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={clip.title} closeLabel={t("common:actions.close")} size="lg">
        <ClipCard clip={clip} />
      </Dialog>
    </>
  );
}

export function ClipStrip({ clips, label }: { clips: ClipDTO[]; label?: (c: ClipDTO) => ReactNode }) {
  return (
    <ul className="-mx-4 mt-3 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] desk:-mx-6 desk:scroll-px-6 desk:px-6">
      {clips.map((c) => (
        <li key={c.id} className="w-[72%] max-w-[17rem] shrink-0 snap-start">
          <ClipTile clip={c} label={label?.(c)} />
        </li>
      ))}
    </ul>
  );
}
