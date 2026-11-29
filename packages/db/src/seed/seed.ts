/**
 * Demo seed (PLAN §14). Idempotent: deletes and recreates ONLY demo rows (`is_demo = true`, plus rows that hang off demo
 * pitches/teams). All times are relative to `now` in each pitch's timezone so the demo is always current.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hash } from "@node-rs/argon2";
import { inArray, sql } from "drizzle-orm";
import {
  INVITE_ALPHABET, addDays, challengeExpiresAt, computeFieldDaySlots, localDateOf, parseTime, reservationExpiresAt, round3, weekdayOf,
  zonedWallToUtc, type ScheduleRule,
} from "@pw/contracts";
import type { Db, Tx } from "../client.ts";
import {
  amAvailability, amChallenges, amMatches, amOpenSlots, amSlotApplications, amTeamMembers, amTeams, notificationPrefs, pitchBlocks,
  pitchDeals, pitchFields, pitches, pitchRecurring, pitchReservations, pitchScheduleRules, searchDemandLog, users,
} from "../schema/index.ts";
import { deleteDemoGroups, seedGroupsGames } from "./groups.ts";

/** Same argon2id parameters as apps/api/src/modules/auth/routes.ts (OWASP baseline). */
export const SEED_ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

const here = dirname(fileURLToPath(import.meta.url));
export const SEED_DIR = join(here, "..", "..", "..", "..", "data", "seed");

type Locale = "en" | "tr" | "ar";
type Fmt = "F5" | "F6" | "F7" | "F8" | "F11";
type UsersFile = {
  admin: { key: string; email: string; displayName: string; locale: Locale };
  owners: { key: string; email: string; displayName: string; locale: Locale; city: string }[];
  areas: Record<string, { city: string; lat: number; lng: number }>;
  players: { key: string; email: string; displayName: string; locale: Locale; area: string; jitter?: [number, number]; availableAsGuest?: boolean; guestRadiusKm?: number }[];
};
type At = { field: string; day: number; time: string };
type WorldFile = {
  teams: { key: string; name: string; area: string; format: Fmt; leader: string; members: string[]; bio: string }[];
  cities: Record<string, { timezone: string; currency: string }>;
  schedules: Record<string, { weekdays: number[]; open: string; close: string; price: number; peak: boolean }[]>;
  pitches: {
    key: string; city: string; owner: string | null; name: string; area: string; at: [number, number]; address: string; phone: string | null; whatsapp: string | null;
    description: string; payment: string[]; amenities: string[]; schedule: string | null; fields: { name: string; format: Fmt; surface?: "artificial" | "grass" | "indoor_hard"; indoor?: boolean }[];
  }[];
  matches: (At & { key: string; home: string; away: string; state: "confirmed" | "awaiting_pitch" | "need_players"; going: string[]; openSlot?: { team: string; needed: number; hint: "GK" | "DF" | "MF" | "FW" | "ANY"; applicants: string[] } })[];
  challenges: (At & { from: string; to: string; message: string })[];
  reservations: (At & { status: "requested" | "confirmed" | "declined" | "cancelled" | "expired" | "no_show" | "completed"; requester: string; team?: string; note?: string })[];
  blocks: { field: string; day: number; from: string; to: string; reason: "phone_booking" | "maintenance" | "private_event" | "other"; note: string }[];
  deals: { field: string; day: number; from: string; to: string; pct: number }[];
  recurring: { field: string; weekday: number; time: string; minutes: number; label: string; note: string | null }[];
  demand: { rows: number; noFreeShare: number; cityWeights: Record<string, number> };
};

export function loadSeedFiles(dir = SEED_DIR): { users: UsersFile; world: WorldFile } {
  return {
    users: JSON.parse(readFileSync(join(dir, "demo-users.json"), "utf8")) as UsersFile,
    world: JSON.parse(readFileSync(join(dir, "play-world.json"), "utf8")) as WorldFile,
  };
}

/** Deterministic PRNG (mulberry32) so the synthetic demand log is stable between runs. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash32 = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
/** Stable 8-char invite code per team key. */
export const demoInviteCode = (key: string) => {
  const r = prng(hash32(`invite:${key}`));
  return Array.from({ length: 8 }, () => INVITE_ALPHABET[Math.floor(r() * INVITE_ALPHABET.length)]).join("");
};

/** Deletes every demo row (and the rows hanging off demo pitches/teams). */
export async function deleteDemo(tx: Tx): Promise<void> {
  await deleteDemoGroups(tx); // v2 groups & games first (their players/members reference demo users)
  const demoPitches = (await tx.select({ id: pitches.id }).from(pitches).where(sql`${pitches.isDemo}`)).map((p) => p.id);
  const demoFields = demoPitches.length ? (await tx.select({ id: pitchFields.id }).from(pitchFields).where(inArray(pitchFields.pitchId, demoPitches))).map((f) => f.id) : [];
  if (demoPitches.length) {
    await tx.execute(sql`delete from search_demand_log where result_pitch_ids && ${sql.raw(`ARRAY[${demoPitches.map((id) => `'${id}'`).join(",")}]::uuid[]`)}`);
  }
  if (demoFields.length) {
    await tx.delete(amMatches).where(inArray(amMatches.fieldId, demoFields));
    await tx.delete(amChallenges).where(inArray(amChallenges.fieldId, demoFields));
  }
  await tx.delete(amTeams).where(sql`${amTeams.isDemo}`);
  await tx.delete(pitches).where(sql`${pitches.isDemo}`);
  await tx.delete(users).where(sql`${users.isDemo}`);
}

export type SeedSummary = Record<string, number>;

export async function seedDemo(db: Db, opts: { password: string; now?: Date; dir?: string }): Promise<SeedSummary> {
  const now = opts.now ?? new Date();
  const { users: U, world: W } = loadSeedFiles(opts.dir);
  // hash outside the transaction (CPU-bound)
  const people = [
    { ...U.admin, role: "admin" as const, area: null as string | null, jitter: undefined as [number, number] | undefined, guest: false, radius: 10 },
    ...U.owners.map((o) => ({ ...o, role: "owner" as const, area: null, jitter: undefined, guest: false, radius: 10 })),
    ...U.players.map((p) => ({ ...p, role: "player" as const, guest: !!p.availableAsGuest, radius: p.guestRadiusKm ?? 10 })),
  ];
  const hashes = await Promise.all(people.map(() => hash(opts.password, SEED_ARGON)));

  return db.transaction(async (tx) => {
    await deleteDemo(tx);
    const count: SeedSummary = {};
    const bump = (k: string, n = 1) => (count[k] = (count[k] ?? 0) + n);

    // ── users ──────────────────────────────────────────────────────────────
    const userId = new Map<string, string>();
    for (const [i, p] of people.entries()) {
      const area = p.area ? U.areas[p.area] : undefined;
      const home = area ? { lat: round3(area.lat + (p.jitter?.[0] ?? 0)), lng: round3(area.lng + (p.jitter?.[1] ?? 0)) } : null;
      const [row] = await tx
        .insert(users)
        .values({
          email: p.email, passwordHash: hashes[i]!, displayName: p.displayName, locale: p.locale, role: p.role, homeGeom: home, homeLabel: p.area,
          availableAsGuest: p.guest, guestRadiusKm: p.radius, isDemo: true, createdAt: new Date(now.getTime() - 40 * 86400e3),
        })
        .returning({ id: users.id });
      userId.set(p.key, row!.id);
      await tx.insert(notificationPrefs).values({ userId: row!.id, goals: true, kickoff: false, playUpdates: true, replayNotifications: true });
      bump("users");
    }
    const uid = (k: string) => {
      const v = userId.get(k);
      if (!v) throw new Error(`seed: unknown user ${k}`);
      return v;
    };

    // ── pitches, fields, schedules ─────────────────────────────────────────
    type FieldInfo = { id: string; tz: string; currency: string; rules: ScheduleRule[]; pitchId: string; owner: string | null };
    const fieldInfo = new Map<string, FieldInfo>();
    const pitchIdsByCity = new Map<string, string[]>();
    const pitchAt = new Map<string, { lat: number; lng: number; city: string }>();
    for (const p of W.pitches) {
      const city = W.cities[p.city]!;
      const ownerId = p.owner ? uid(p.owner) : null;
      const [row] = await tx
        .insert(pitches)
        .values({
          ownerUserId: ownerId, name: p.name, description: p.description, geom: { lat: p.at[0], lng: p.at[1] }, addressText: p.address, areaLabel: p.area,
          phone: p.phone, whatsapp: p.whatsapp, paymentMethods: p.payment, amenities: p.amenities, timezone: city.timezone, currency: city.currency,
          isClaimed: !!ownerId, isDemo: true, createdAt: new Date(now.getTime() - 60 * 86400e3),
        })
        .returning({ id: pitches.id });
      bump("pitches");
      if (ownerId) pitchIdsByCity.set(p.city, [...(pitchIdsByCity.get(p.city) ?? []), row!.id]);
      pitchAt.set(row!.id, { lat: p.at[0], lng: p.at[1], city: p.city });
      const sched = p.schedule ? W.schedules[p.schedule]! : [];
      const rules: ScheduleRule[] = sched.flatMap((s) => s.weekdays.map((weekday) => ({ weekday, openTime: s.open, closeTime: s.close, slotMinutes: 60, priceMinor: s.price, peak: s.peak })));
      for (const [i, f] of p.fields.entries()) {
        const [fr] = await tx
          .insert(pitchFields)
          .values({ pitchId: row!.id, name: f.name, format: f.format, surface: f.surface ?? "artificial", indoor: f.indoor ?? false })
          .returning({ id: pitchFields.id });
        fieldInfo.set(`${p.key}/${i}`, { id: fr!.id, tz: city.timezone, currency: city.currency, rules, pitchId: row!.id, owner: ownerId });
        bump("fields");
        if (rules.length) {
          await tx.insert(pitchScheduleRules).values(rules.map((r) => ({ ...r, fieldId: fr!.id })));
          bump("scheduleRules", rules.length);
        }
      }
    }
    const field = (ref: string) => {
      const f = fieldInfo.get(ref);
      if (!f) throw new Error(`seed: unknown field ${ref}`);
      return f;
    };
    const today = (tz: string) => localDateOf(now.getTime(), tz);
    const wall = (f: FieldInfo, day: number, time: string) => {
      const date = addDays(today(f.tz), day);
      const t = zonedWallToUtc(date, parseTime(time), f.tz);
      if (t === null) throw new Error(`seed: ${date} ${time} does not exist in ${f.tz}`);
      return new Date(t);
    };
    const deals = W.deals.map((d) => {
      const f = field(d.field);
      return { f, startAt: wall(f, d.day, d.from), endAt: wall(f, d.day, d.to), pct: d.pct };
    });
    /** Scheduled 60-min slot at (field, day, time) with its (deal-discounted) price. */
    const slotAt = (ref: string, day: number, time: string) => {
      const f = field(ref);
      const startAt = wall(f, day, time);
      const date = addDays(today(f.tz), day);
      const slots = computeFieldDaySlots({
        date, timezone: f.tz, currency: f.currency, rules: f.rules, now, includePast: true,
        deals: deals.filter((d) => d.f.id === f.id).map((d) => ({ startAt: d.startAt, endAt: d.endAt, discountPct: d.pct })),
      });
      const s = slots.find((x) => x.startAt.getTime() === startAt.getTime());
      if (!s) throw new Error(`seed: no scheduled slot at ${ref} day ${day} ${time}`);
      return { f, startAt: s.startAt, endAt: s.endAt, price: s.priceMinor };
    };

    // ── teams ──────────────────────────────────────────────────────────────
    const teamId = new Map<string, string>();
    const teamLeader = new Map<string, string>();
    for (const t of W.teams) {
      const area = U.areas[t.area]!;
      const [row] = await tx
        .insert(amTeams)
        .values({
          name: t.name, shortCode: t.key, crestSeed: hash32(`crest:${t.key}`) % 2147483647, leaderUserId: uid(t.leader),
          homeGeom: { lat: round3(area.lat), lng: round3(area.lng) }, homeLabel: t.area, preferredFormat: t.format, bio: t.bio,
          inviteCode: demoInviteCode(t.key), isDemo: true, createdAt: new Date(now.getTime() - 30 * 86400e3),
        })
        .returning({ id: amTeams.id });
      teamId.set(t.key, row!.id);
      teamLeader.set(t.key, uid(t.leader));
      await tx.insert(amTeamMembers).values([
        { teamId: row!.id, userId: uid(t.leader), role: "leader" as const, joinedAt: new Date(now.getTime() - 30 * 86400e3) },
        ...t.members.map((m, i) => ({ teamId: row!.id, userId: uid(m), role: "member" as const, joinedAt: new Date(now.getTime() - (29 - i) * 86400e3) })),
      ]);
      bump("teams");
      bump("teamMembers", 1 + t.members.length);
    }
    const tid = (k: string) => teamId.get(k)!;
    const teamOf = new Map<string, string>();
    for (const t of W.teams) for (const m of [t.leader, ...t.members]) teamOf.set(m, t.key);

    // held intervals per field (for recurring placement)
    const held: { fieldId: string; s: number; e: number }[] = [];

    // ── matches (each from an accepted challenge) ──────────────────────────
    for (const m of W.matches) {
      const s = slotAt(m.field, m.day, m.time);
      const format = W.teams.find((t) => t.key === m.home)!.format;
      const created = new Date(now.getTime() - 5 * 3600e3);
      const [c] = await tx
        .insert(amChallenges)
        .values({
          fromTeamId: tid(m.home), toTeamId: tid(m.away), fieldId: s.f.id, slotStart: s.startAt, slotEnd: s.endAt, format, message: "",
          status: "accepted", createdBy: teamLeader.get(m.home)!, createdAt: created, respondedAt: new Date(now.getTime() - 4 * 3600e3),
          expiresAt: challengeExpiresAt(created, s.startAt),
        })
        .returning({ id: amChallenges.id });
      const confirmed = m.state !== "awaiting_pitch";
      const [match] = await tx
        .insert(amMatches)
        .values({ challengeId: c!.id, homeTeamId: tid(m.home), awayTeamId: tid(m.away), fieldId: s.f.id, format, slotStart: s.startAt, slotEnd: s.endAt, status: confirmed ? "confirmed" : "awaiting_pitch", createdAt: created })
        .returning({ id: amMatches.id });
      const resCreated = confirmed ? new Date(now.getTime() - 4 * 3600e3) : new Date(now.getTime() - 20 * 60e3);
      const [r] = await tx
        .insert(pitchReservations)
        .values({
          fieldId: s.f.id, startAt: s.startAt, endAt: s.endAt, requesterUserId: teamLeader.get(m.home)!, amTeamId: tid(m.home), amMatchId: match!.id,
          status: confirmed ? "confirmed" : "requested", quotedPriceMinor: s.price, currency: s.f.currency, contactNote: "", createdAt: resCreated,
          expiresAt: confirmed ? reservationExpiresAt(resCreated, s.startAt) : reservationExpiresAt(now, s.startAt),
        })
        .returning({ id: pitchReservations.id });
      await tx.update(amMatches).set({ reservationId: r!.id }).where(sql`${amMatches.id} = ${match!.id}`);
      held.push({ fieldId: s.f.id, s: s.startAt.getTime(), e: s.endAt.getTime() });
      for (const g of m.going) {
        await tx.insert(amAvailability).values({ matchId: match!.id, userId: uid(g), teamId: tid(teamOf.get(g)!), status: "going", updatedAt: new Date(now.getTime() - 3600e3) });
        bump("availability");
      }
      if (m.openSlot) {
        const [os] = await tx.insert(amOpenSlots).values({ matchId: match!.id, teamId: tid(m.openSlot.team), needed: m.openSlot.needed, positionHint: m.openSlot.hint }).returning({ id: amOpenSlots.id });
        bump("openSlots");
        for (const a of m.openSlot.applicants) {
          await tx.insert(amSlotApplications).values({ openSlotId: os!.id, userId: uid(a), createdAt: new Date(now.getTime() - 1800e3) });
          bump("slotApplications");
        }
      }
      bump("matches");
      bump("reservations");
      bump("challenges");
    }

    // ── pending challenges ─────────────────────────────────────────────────
    for (const ch of W.challenges) {
      const s = slotAt(ch.field, ch.day, ch.time);
      const created = new Date(now.getTime() - 90 * 60e3);
      await tx.insert(amChallenges).values({
        fromTeamId: tid(ch.from), toTeamId: tid(ch.to), fieldId: s.f.id, slotStart: s.startAt, slotEnd: s.endAt, format: W.teams.find((t) => t.key === ch.from)!.format,
        message: ch.message, status: "pending", createdBy: teamLeader.get(ch.from)!, createdAt: created, expiresAt: challengeExpiresAt(created, s.startAt),
      });
      held.push({ fieldId: s.f.id, s: s.startAt.getTime(), e: s.endAt.getTime() });
      bump("challenges");
    }

    // ── direct reservations (all states) ───────────────────────────────────
    for (const rv of W.reservations) {
      const s = slotAt(rv.field, rv.day, rv.time);
      const past = s.startAt.getTime() < now.getTime();
      const created = rv.status === "requested" ? new Date(now.getTime() - 10 * 60e3) : new Date(s.startAt.getTime() - (past ? 3 : 1) * 86400e3);
      const expiresAt = rv.status === "requested" ? reservationExpiresAt(now, s.startAt) : reservationExpiresAt(created, s.startAt);
      await tx.insert(pitchReservations).values({
        fieldId: s.f.id, startAt: s.startAt, endAt: s.endAt, requesterUserId: uid(rv.requester), amTeamId: rv.team ? tid(rv.team) : null, status: rv.status,
        quotedPriceMinor: s.price, currency: s.f.currency, contactNote: rv.note ?? "", createdAt: created, expiresAt,
      });
      if (["requested", "confirmed", "completed", "no_show"].includes(rv.status)) held.push({ fieldId: s.f.id, s: s.startAt.getTime(), e: s.endAt.getTime() });
      bump("reservations");
    }

    // ── blocks & deals ─────────────────────────────────────────────────────
    for (const b of W.blocks) {
      const f = field(b.field);
      const startAt = wall(f, b.day, b.from);
      const endAt = wall(f, b.day, b.to);
      await tx.insert(pitchBlocks).values({ fieldId: f.id, startAt, endAt, reason: b.reason, note: b.note });
      held.push({ fieldId: f.id, s: startAt.getTime(), e: endAt.getTime() });
      bump("blocks");
    }
    for (const d of deals) {
      await tx.insert(pitchDeals).values({ fieldId: d.f.id, startAt: d.startAt, endAt: d.endAt, discountPct: d.pct, createdAt: new Date(now.getTime() - 3600e3) });
      bump("deals");
    }

    // ── recurring: keep the preferred weekday unless it collides with seeded bookings (±21 days) ──
    for (const rc of W.recurring) {
      const f = field(rc.field);
      const from = addDays(today(f.tz), -56);
      const collides = (weekday: number) => {
        for (let i = -21; i <= 21; i++) {
          const d = addDays(today(f.tz), i);
          if (weekdayOf(d) !== weekday) continue;
          const s = zonedWallToUtc(d, parseTime(rc.time), f.tz);
          if (s === null) continue;
          const e = s + rc.minutes * 60e3;
          if (held.some((h) => h.fieldId === f.id && h.s < e && s < h.e)) return true;
        }
        return false;
      };
      let weekday = rc.weekday;
      for (let k = 0; k < 7 && collides(weekday); k++) weekday = (weekday + 1) % 7;
      await tx.insert(pitchRecurring).values({ fieldId: f.id, weekday, startTime: rc.time, durationMin: rc.minutes, label: rc.label, contactNote: rc.note, fromDate: from, toDate: null, status: "active" });
      bump("recurring");
    }

    // ── synthetic search demand (missed-demand analytics) ──────────────────
    const rnd = prng(20261128);
    const cities = Object.entries(W.demand.cityWeights);
    const formats: Fmt[] = ["F5", "F5", "F5", "F7", "F7", "F6"];
    const rows: (typeof searchDemandLog.$inferInsert)[] = [];
    for (let i = 0; i < W.demand.rows; i++) {
      let x = rnd();
      let city = cities[0]![0];
      for (const [c, w] of cities) {
        if (x < w) {
          city = c;
          break;
        }
        x -= w;
      }
      const ids = pitchIdsByCity.get(city) ?? [];
      const anchor = pitchAt.get(ids[Math.floor(rnd() * ids.length)]!)!;
      const tz = W.cities[city]!.timezone;
      const wantedDate = addDays(today(tz), Math.floor(rnd() * 29) - 21);
      const created = new Date(Math.min(now.getTime(), Date.parse(`${wantedDate}T12:00:00Z`) - Math.floor(rnd() * 3) * 86400e3 - Math.floor(rnd() * 12) * 3600e3));
      rows.push({
        geom: { lat: Math.round((anchor.lat + (rnd() - 0.5) * 0.05) * 1000) / 1000, lng: Math.round((anchor.lng + (rnd() - 0.5) * 0.05) * 1000) / 1000 },
        radiusKm: 5,
        wantedDate,
        wantedStart: rnd() < 0.5 ? `${18 + Math.floor(rnd() * 5)}:00` : null,
        format: formats[Math.floor(rnd() * formats.length)]!,
        resultPitchIds: ids,
        hadFreeSlot: rnd() >= W.demand.noFreeShare,
        createdAt: created,
      });
    }
    await tx.insert(searchDemandLog).values(rows);
    bump("searchDemand", rows.length);

    // ── v2 Phase B: casual groups & pickup games ───────────────────────────
    const gg = await seedGroupsGames(tx, {
      now, dir: opts.dir ?? SEED_DIR, uid, areas: U.areas, cities: W.cities, fieldId: (ref) => field(ref).id, hash32, inviteCode: demoInviteCode,
    });
    for (const [k, v] of Object.entries(gg)) bump(k, v);
    return count;
  });
}
