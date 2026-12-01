/**
 * v2 Phase B demo seed: casual groups, pickup games (custom pins + listed pitches), waitlists, join requests and play
 * profiles. Called from seedDemo inside its transaction; everything is `is_demo` and relative to `now`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { addDays, localDateOf, parseTime, round3, zonedWallToUtc } from "@pw/contracts";
import type { Tx } from "../client.ts";
import { gamePlayers, games, groupJoinRequests, groupMembers, groups, pitchFields, pitches, places, playerProfiles, playerRatings } from "../schema/index.ts";

type Pos = "GK" | "DF" | "MF" | "FW" | "ANY";
type GroupsFile = {
  groups: {
    key: string; name: string; city: string; area: string; at?: [number, number]; visibility: "public" | "invite_only"; kind: "casual" | "club";
    organizer: string; coOrganizers: string[]; members: string[]; description: string; requests: { user: string; message: string }[];
  }[];
  profiles: Record<string, [Pos[], number]>;
  games: {
    key: string; title: string; group: string | null; opponent?: string; type: "internal" | "vs_group" | "open"; visibility?: "public" | "invite_only";
    organizer: string; city: string; day: number; time: string; duration: number;
    place: { custom?: { name: string; at: [number, number] }; pitch?: string };
    format: "F5" | "F6" | "F7" | "F8" | "F11" | "any"; max: number; min: number; level: "casual" | "mixed" | "competitive";
    cost?: [number, string]; weekly?: boolean; note: string;
    in: string[]; sides?: Record<string, "A" | "B">; waitlist: string[]; requests: [string, string][];
  }[];
};

export type GroupSeedCtx = {
  now: Date;
  dir: string;
  uid: (key: string) => string;
  areas: Record<string, { city: string; lat: number; lng: number }>;
  cities: Record<string, { timezone: string; currency: string }>;
  /** "pitchKey/fieldIndex" → field id */
  fieldId: (ref: string) => string;
  hash32: (s: string) => number;
  inviteCode: (key: string) => string;
};

export function loadGroupsFile(dir: string): GroupsFile {
  return JSON.parse(readFileSync(join(dir, "groups-games.json"), "utf8")) as GroupsFile;
}

/** Deletes demo groups/games (members, requests and players cascade). Run before demo users are removed. */
export async function deleteDemoGroups(tx: Tx): Promise<void> {
  await tx.delete(games).where(sql`${games.isDemo}`);
  await tx.delete(groups).where(sql`${groups.isDemo}`);
  await tx.delete(places).where(sql`${places.isDemo}`);
}

/** Group invite codes live in their own namespace so they never collide with v1 team codes. */
export const demoGroupInviteCode = (inviteCode: (key: string) => string, key: string) => inviteCode(`group:${key}`);

export async function seedGroupsGames(tx: Tx, ctx: GroupSeedCtx): Promise<Record<string, number>> {
  const F = loadGroupsFile(ctx.dir);
  const { now, uid } = ctx;
  const count: Record<string, number> = { groups: 0, groupMembers: 0, groupJoinRequests: 0, games: 0, gamePlayers: 0, playerProfiles: 0, playerRatings: 0 };
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60e3);

  // ── play profiles ──────────────────────────────────────────────────────
  const profileKeys = Object.keys(F.profiles);
  for (const [key, [positions, level]] of Object.entries(F.profiles)) {
    const pos = positions[0] ?? "MF";
    const goalsBase = pos === "FW" ? 9 : pos === "MF" ? 5 : pos === "DF" ? 2 : 0;
    const goalsScored = goalsBase + (ctx.hash32(`goals:${key}`) % 7);
    await tx.insert(playerProfiles).values({ userId: uid(key), preferredPositions: positions, selfLevel: level, goalsScored, updatedAt: minutesAgo(600) });
    count.playerProfiles!++;
  }

  // ── sample peer ratings so demo FIFA cards look varied & alive ─────────
  for (let i = 0; i < profileKeys.length; i++) {
    const targetKey = profileKeys[i]!;
    const raterKey = profileKeys[(i + 1) % profileKeys.length]!;
    if (targetKey === raterKey) continue;
    const h = ctx.hash32(`rating:${targetKey}`);
    const stat = (shift: number, base: number) => Math.min(95, Math.max(55, base + (((h >>> shift) & 15) - 4)));
    await tx
      .insert(playerRatings)
      .values({
        targetUserId: uid(targetKey),
        raterUserId: uid(raterKey),
        pac: stat(0, 74),
        sho: stat(4, 73),
        pas: stat(8, 75),
        dri: stat(12, 74),
        def: stat(16, 66),
        phy: stat(20, 72),
      })
      .onConflictDoNothing();
    count.playerRatings!++;
  }

  // ── groups ─────────────────────────────────────────────────────────────
  const groupId = new Map<string, string>();
  for (const [gi, g] of F.groups.entries()) {
    const area = ctx.areas[g.area];
    if (!area) throw new Error(`seed: unknown area ${g.area}`);
    const home = g.at ? { lat: g.at[0], lng: g.at[1] } : area;
    const created = new Date(now.getTime() - (20 + gi) * 86400e3);
    const [row] = await tx
      .insert(groups)
      .values({
        name: g.name, shortCode: g.key, crestSeed: ctx.hash32(`group-crest:${g.key}`) % 2147483647, homeGeom: { lat: round3(home.lat), lng: round3(home.lng) },
        homeLabel: g.area, visibility: g.visibility, kind: g.kind, description: g.description, inviteCode: demoGroupInviteCode(ctx.inviteCode, g.key),
        createdBy: uid(g.organizer), createdAt: created, isDemo: true,
      })
      .returning({ id: groups.id });
    groupId.set(g.key, row!.id);
    const members = [
      { userId: uid(g.organizer), role: "organizer" as const },
      ...g.coOrganizers.map((k) => ({ userId: uid(k), role: "co_organizer" as const })),
      ...g.members.map((k) => ({ userId: uid(k), role: "player" as const })),
    ];
    await tx.insert(groupMembers).values(members.map((m, i) => ({ groupId: row!.id, ...m, joinedAt: new Date(created.getTime() + i * 3600e3) })));
    count.groupMembers! += members.length;
    for (const [i, r] of g.requests.entries()) {
      await tx.insert(groupJoinRequests).values({ groupId: row!.id, userId: uid(r.user), message: r.message, createdAt: minutesAgo(90 - i * 20) });
      count.groupJoinRequests!++;
    }
    count.groups!++;
  }
  const gid = (k: string | null | undefined) => {
    if (!k) return null;
    const v = groupId.get(k);
    if (!v) throw new Error(`seed: unknown group ${k}`);
    return v;
  };

  // pitch field → place (name, coordinates)
  const pitchRefs = F.games.flatMap((g) => (g.place.pitch ? [ctx.fieldId(g.place.pitch)] : []));
  const fieldRows = pitchRefs.length
    ? await tx
        .select({ id: pitchFields.id, name: pitchFields.name, pitchName: pitches.name, geom: pitches.geom, tz: pitches.timezone, currency: pitches.currency })
        .from(pitchFields)
        .innerJoin(pitches, eq(pitches.id, pitchFields.pitchId))
        .where(inArray(pitchFields.id, pitchRefs))
    : [];
  const fields = new Map(fieldRows.map((f) => [f.id, f]));

  // ── games ──────────────────────────────────────────────────────────────
  for (const g of F.games) {
    const city = ctx.cities[g.city];
    if (!city) throw new Error(`seed: unknown city ${g.city}`);
    const date = addDays(localDateOf(now.getTime(), city.timezone), g.day);
    const t = zonedWallToUtc(date, parseTime(g.time), city.timezone);
    if (t === null) throw new Error(`seed: ${date} ${g.time} does not exist in ${city.timezone}`);
    let place: { pitchFieldId: string | null; geom: { lat: number; lng: number }; placeName: string };
    if (g.place.pitch) {
      const f = fields.get(ctx.fieldId(g.place.pitch))!;
      place = { pitchFieldId: f.id, geom: f.geom, placeName: `${f.pitchName} · ${f.name}` };
    } else {
      const c = g.place.custom!;
      place = { pitchFieldId: null, geom: { lat: c.at[0], lng: c.at[1] }, placeName: c.name };
    }
    const nIn = g.in.length;
    const id = randomUUID();
    await tx.insert(games).values({
      id, groupId: gid(g.group), opponentGroupId: gid(g.opponent), organizerUserId: uid(g.organizer), title: g.title, startsAt: new Date(t),
      durationMin: g.duration, timezone: city.timezone, ...place, format: g.format, maxPlayers: g.max, minPlayers: g.min,
      costPerPlayerMinor: g.cost?.[0] ?? null, currency: g.cost?.[1] ?? null, level: g.level, type: g.type, visibility: g.visibility ?? "public",
      status: nIn >= g.max ? "full" : "scheduled", recurrence: g.weekly ? "weekly" : "none", seriesId: g.weekly ? id : null, note: g.note,
      createdAt: minutesAgo(3 * 24 * 60), updatedAt: minutesAgo(60), isDemo: true,
    });
    const rows: (typeof gamePlayers.$inferInsert)[] = [];
    let q = 0;
    const position = (k: string): Pos => F.profiles[k]?.[0][0] ?? "ANY";
    for (const k of g.in) {
      rows.push({ gameId: id, userId: uid(k), status: "in", side: g.sides?.[k] ?? null, position: position(k), addedBy: k === g.organizer ? uid(k) : null, queuedAt: minutesAgo(2000 - q++ * 30) });
    }
    for (const k of g.waitlist) rows.push({ gameId: id, userId: uid(k), status: "waitlist", position: position(k), queuedAt: minutesAgo(600 - q++ * 30) });
    for (const [k, message] of g.requests) rows.push({ gameId: id, userId: uid(k), status: "requested", position: position(k), message, queuedAt: minutesAgo(120 - q++ * 10) });
    if (rows.length) await tx.insert(gamePlayers).values(rows);
    count.games!++;
    count.gamePlayers! += rows.length;
  }
  return count;
}

