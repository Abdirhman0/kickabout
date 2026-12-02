// Invite links with previews:
//  POST /share/:kind/:id   → a short code (one per target; a group member's link also joins the group)
//  GET  /invites/:code     → JSON for the SPA's /i/:code route (where to go + preview text)
//  GET  /i/:code           → small HTML page with Open Graph / Twitter meta (title, time, place, spots left, logo)
//                            that redirects browsers to the SPA — what WhatsApp & co. fetch for the preview
//  GET  /share/:kind/:id   → the same HTML page for public games/groups, without a code
// Hidden, deleted and (when "hide demo" is on) demo targets are 404; invite-only targets need a code.
import { randomInt } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import { SHARE_CODE_ALPHABET, ShareCodeParam, ShareParams, err, type InviteDTO, type ShareKind, type ShareLinkDTO } from "@pw/contracts";
import { LOCALES, translate } from "@pw/i18n/node";
import { gamePlayers, games, groupMembers, groups, shareLinks, type DbOrTx } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import { params, writeLimit } from "../../lib/http.ts";
import { hideDemo } from "../../lib/settings.ts";
import { canManageGame, countIn, gameLabel } from "../games/service.ts";
import { groupRoleOf } from "../groups/service.ts";

export function generateShareCode(): string {
  let s = "";
  for (let i = 0; i < 8; i++) s += SHARE_CODE_ALPHABET[randomInt(SHARE_CODE_ALPHABET.length)];
  return s;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function pickLocale(req: FastifyRequest): string {
  const q = (req.query as { lang?: string } | undefined)?.lang;
  if (q && (LOCALES as readonly string[]).includes(q)) return q;
  const al = String(req.headers["accept-language"] ?? "").toLowerCase();
  for (const part of al.split(",")) {
    const l = part.trim().slice(0, 2);
    if ((LOCALES as readonly string[]).includes(l)) return l;
  }
  return "en";
}

type Target = { kind: ShareKind; id: string; title: string; description: string; path: string; public: boolean };

/** Loads a shareable target (null when gone/hidden) with its localized preview text. */
async function loadTarget(db: DbOrTx, kind: ShareKind, id: string, grantsJoin: boolean, locale: string): Promise<Target | null> {
  const hide = await hideDemo(db);
  if (kind === "game") {
    const [g] = await db.select().from(games).where(eq(games.id, id));
    if (!g || g.hidden || (hide && g.isDemo)) return null;
    const free = Math.max(0, g.maxPlayers - (await countIn(db, g.id)));
    const when = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: g.timezone }).format(g.startsAt);
    const spots =
      g.status === "cancelled" ? translate("play:share.cancelled", locale)
      : g.status === "done" || g.startsAt.getTime() + g.durationMin * 60e3 < Date.now() ? translate("play:share.over", locale)
      : free > 0 ? translate("play:share.spotsLeft", locale, { count: free })
      : translate("play:share.full", locale);
    return {
      kind, id, title: gameLabel(g), path: `/play/games/${id}`, public: g.visibility === "public",
      description: [when, g.placeName, spots].join(" · "),
    };
  }
  const [g] = await db.select().from(groups).where(and(eq(groups.id, id), isNull(groups.deletedAt)));
  if (!g || g.hidden || (hide && g.isDemo)) return null;
  const members = await db.select({ u: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, id));
  return {
    kind, id, title: g.name, public: g.visibility === "public",
    path: grantsJoin ? `/play/groups/join/${g.inviteCode}` : `/play/groups/${id}`,
    description: [translate("play:share.members", locale, { count: members.length }), g.homeLabel, g.description].filter(Boolean).join(" · ").slice(0, 200),
  };
}

function previewHtml(base: string, t: Target, locale: string, selfUrl: string): string {
  const b = base.replace(/\/$/, "");
  const target = `${b}${t.path}`;
  const image = `${b}/og-image.png`;
  const site = translate("common:appName", locale);
  const dir = locale === "ar" ? "rtl" : "ltr";
  const m = (p: string, c: string) => `<meta property="${p}" content="${esc(c)}">`;
  const n = (p: string, c: string) => `<meta name="${p}" content="${esc(c)}">`;
  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.title)} – ${esc(site)}</title>
${n("description", t.description)}
${m("og:type", "website")}
${m("og:site_name", site)}
${m("og:title", t.title)}
${m("og:description", t.description)}
${m("og:url", selfUrl)}
${m("og:image", image)}
${m("og:image:width", "1200")}
${m("og:image:height", "630")}
${m("og:image:alt", site)}
${m("og:locale", locale === "ar" ? "ar_AR" : locale === "tr" ? "tr_TR" : "en_US")}
${n("twitter:card", "summary_large_image")}
${n("twitter:title", t.title)}
${n("twitter:description", t.description)}
${n("twitter:image", image)}
<link rel="canonical" href="${esc(target)}">
<meta http-equiv="refresh" content="0;url=${esc(target)}">
<style>body{margin:0;font-family:system-ui,sans-serif;background:#0F5B3A;color:#F5F2EA;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}a{color:#F5F2EA}</style>
</head>
<body>
<main><h1>${esc(t.title)}</h1><p>${esc(t.description)}</p><p><a href="${esc(target)}">${esc(translate("play:share.open", locale))}</a></p></main>
<script>location.replace(${JSON.stringify(target).replace(/</g, "\\u003c")})</script>
</body>
</html>`;
}

function notFoundHtml(base: string, locale: string): string {
  const b = base.replace(/\/$/, "");
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(translate("play:share.gone", locale))}</title><meta http-equiv="refresh" content="2;url=${esc(b)}/"></head><body><p>${esc(translate("play:share.gone", locale))}</p><p><a href="${esc(b)}/">${esc(translate("common:appName", locale))}</a></p></body></html>`;
}

const sendHtml = (reply: FastifyReply, status: number, html: string) =>
  reply.code(status).header("content-type", "text/html; charset=utf-8").header("cache-control", "public, max-age=300").send(html);

export default async function shareRoutes(app: FastifyInstance, deps: Deps): Promise<void> {
  const { db } = deps;
  const base = deps.config.publicBaseUrl.replace(/\/$/, "");
  const linkUrl = (code: string) => `${base}/i/${code}`;

  async function resolve(code: string) {
    const [l] = await db.select().from(shareLinks).where(eq(shareLinks.code, code));
    return l ?? null;
  }

  app.post("/share/:kind/:id", { config: writeLimit }, async (req): Promise<ShareLinkDTO> => {
    const { kind, id } = params(req, ShareParams);
    const me = req.user;
    const t = await loadTarget(db, kind, id, false, "en");
    if (!t) throw err("NOT_FOUND", "Not found");
    // who may share: anyone for public targets; for invite-only ones only people inside (players / members / organizers)
    let inside = false;
    let grantsJoin = false;
    if (me) {
      if (kind === "game") {
        const [p] = await db.select({ s: gamePlayers.status }).from(gamePlayers).where(and(eq(gamePlayers.gameId, id), eq(gamePlayers.userId, me.id)));
        const [g] = await db.select().from(games).where(eq(games.id, id));
        inside = (!!p && ["in", "waitlist", "invited"].includes(p.s)) || (await canManageGame(db, g!, me.id));
      } else {
        inside = !!(await groupRoleOf(db, id, me.id));
        grantsJoin = inside; // members already hold the group's invite code
      }
    }
    if (!t.public && !inside) throw err("NOT_FOUND", "Not found");
    const [existing] = await db.select().from(shareLinks).where(and(eq(shareLinks.kind, kind), eq(shareLinks.targetId, id), eq(shareLinks.grantsJoin, grantsJoin)));
    if (existing) return { code: existing.code, url: linkUrl(existing.code), kind, id, grantsJoin };
    for (let i = 0; i < 5; i++) {
      const code = generateShareCode();
      const [row] = await db.insert(shareLinks).values({ code, kind, targetId: id, grantsJoin, createdBy: me?.id ?? null }).onConflictDoNothing().returning();
      if (row) return { code, url: linkUrl(code), kind, id, grantsJoin };
      // lost a race for the same target: use the winner's code
      const [again] = await db.select().from(shareLinks).where(and(eq(shareLinks.kind, kind), eq(shareLinks.targetId, id), eq(shareLinks.grantsJoin, grantsJoin)));
      if (again) return { code: again.code, url: linkUrl(again.code), kind, id, grantsJoin };
    }
    throw err("CONFLICT", "Could not create a link, try again");
  });

  app.get("/invites/:code", async (req): Promise<InviteDTO> => {
    const { code } = params(req, ShareCodeParam);
    const l = await resolve(code);
    const t = l ? await loadTarget(db, l.kind, l.targetId, l.grantsJoin, pickLocale(req)) : null;
    if (!t) throw err("NOT_FOUND", "This link no longer works");
    return { kind: t.kind, id: t.id, path: t.path, title: t.title, description: t.description };
  });

  app.get("/i/:code", async (req, reply) => {
    const locale = pickLocale(req);
    const p = ShareCodeParam.safeParse(req.params);
    const l = p.success ? await resolve(p.data.code) : null;
    const t = l ? await loadTarget(db, l.kind, l.targetId, l.grantsJoin, locale) : null;
    if (!t || !l) return sendHtml(reply, 404, notFoundHtml(base, locale));
    return sendHtml(reply, 200, previewHtml(base, t, locale, linkUrl(l.code)));
  });

  app.get("/share/:kind/:id", async (req, reply) => {
    const locale = pickLocale(req);
    const p = ShareParams.safeParse(req.params);
    const t = p.success ? await loadTarget(db, p.data.kind, p.data.id, false, locale) : null;
    if (!t || !t.public) return sendHtml(reply, 404, notFoundHtml(base, locale));
    return sendHtml(reply, 200, previewHtml(base, t, locale, `${base}/share/${t.kind}/${t.id}`));
  });
}
