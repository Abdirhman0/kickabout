import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { amAvailability, amChallenges, amMatches, pitchReservations } from "@pw/db";
import type { Deps } from "../../lib/deps.ts";
import type { Job } from "../index.ts";
import { emitPlay, fieldsWithPitch, notifyOf, teamMemberIds, teamRefs, whenLabel } from "./common.ts";
import { applyReservationAction } from "./reservations.ts";

/** Marks overdue reservation requests `expired` (match cancelled, both teams notified). Returns count. */
export async function expireReservations(deps: Deps, now = new Date()): Promise<number> {
  const due = await deps.db
    .select({ id: pitchReservations.id })
    .from(pitchReservations)
    .where(and(eq(pitchReservations.status, "requested"), lte(pitchReservations.expiresAt, now)))
    .limit(200);
  let n = 0;
  for (const { id } of due) {
    await deps.db.transaction(async (tx) => {
      const [r] = await tx.select({ status: pitchReservations.status }).from(pitchReservations).where(eq(pitchReservations.id, id)).for("update", { skipLocked: true });
      if (r?.status !== "requested") return; // another instance got it
      await applyReservationAction(tx, id, "expire", now);
      n++;
    });
  }
  return n;
}

/** Marks overdue pending challenges `expired` and tells both teams. Returns count. */
export async function expireChallenges(deps: Deps, now = new Date()): Promise<number> {
  return deps.db.transaction(async (tx) => {
    const rows = await tx
      .update(amChallenges)
      .set({ status: "expired" })
      .where(and(eq(amChallenges.status, "pending"), lte(amChallenges.expiresAt, now)))
      .returning();
    const fields = await fieldsWithPitch(tx, rows.map((r) => r.fieldId));
    const teams = await teamRefs(tx, rows.map((r) => r.toTeamId));
    for (const c of rows) {
      const fromUsers = await teamMemberIds(tx, [c.fromTeamId]);
      const f = fields.get(c.fieldId);
      await emitPlay(tx, {
        kind: "challenge.expired",
        userIds: [...fromUsers, ...(await teamMemberIds(tx, [c.toTeamId]))],
        teamIds: [c.fromTeamId, c.toTeamId],
        notify: notifyOf("challenge.expired", fromUsers, { team: teams.get(c.toTeamId)?.name ?? "", when: f ? whenLabel(c.slotStart, f.pitch.timezone) : "" }, "/play"),
      });
    }
    return rows.length;
  });
}

/** 24 h before kickoff: remind members who have not said "I'm in" (once per match, Redis SET NX). */
export async function sendAvailabilityReminders(deps: Deps, now = new Date()): Promise<number> {
  const rows = await deps.db
    .select()
    .from(amMatches)
    .where(and(inArray(amMatches.status, ["awaiting_pitch", "confirmed"]), gt(amMatches.slotStart, now), lte(amMatches.slotStart, new Date(now.getTime() + 24 * 3600e3))));
  let sent = 0;
  for (const m of rows) {
    const ok = await deps.redis.set(`play:reminded:${m.id}`, "1", "EX", 3 * 86400, "NX");
    if (ok !== "OK") continue;
    await deps.db.transaction(async (tx) => {
      const going = new Set(
        (await tx.select({ userId: amAvailability.userId }).from(amAvailability).where(and(eq(amAvailability.matchId, m.id), eq(amAvailability.status, "going")))).map((r) => r.userId),
      );
      const members = await teamMemberIds(tx, [m.homeTeamId, m.awayTeamId]);
      const todo = members.filter((u) => !going.has(u));
      if (!todo.length) return;
      const f = (await fieldsWithPitch(tx, [m.fieldId])).get(m.fieldId);
      const teams = await teamRefs(tx, [m.homeTeamId, m.awayTeamId]);
      await emitPlay(tx, {
        kind: "availability.reminder",
        userIds: todo,
        teamIds: [m.homeTeamId, m.awayTeamId],
        matchId: m.id,
        notify: notifyOf(
          "availability.reminder",
          todo,
          { home: teams.get(m.homeTeamId)?.name ?? "", away: teams.get(m.awayTeamId)?.name ?? "", when: f ? whenLabel(m.slotStart, f.pitch.timezone) : "" },
          `/play/matches/${m.id}`,
        ),
      });
      sent += todo.length;
    });
  }
  return sent;
}

/** Periodic Play jobs (reservation/challenge expiry, availability reminders). */
export const playJobs: Job[] = [
  {
    name: "play.expiry",
    everyMs: 60_000,
    run: async (deps) => {
      await expireReservations(deps);
      await expireChallenges(deps);
    },
  },
  { name: "play.availabilityReminder", everyMs: 60_000, run: async (deps) => void (await sendAvailabilityReminders(deps)) },
];
