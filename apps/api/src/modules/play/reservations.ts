import { eq } from "drizzle-orm";
import { err, type PlayNotifyKind } from "@pw/contracts";
import { amMatches, pitchReservations, type DbOrTx } from "@pw/db";
import { emitPlay, fieldsWithPitch, matchGuestIds, notifyOf, teamMemberIds, teamRefs, whenLabel } from "./common.ts";

export type ReservationAction = "confirm" | "decline" | "expire" | "cancel" | "no_show" | "complete";

const TARGET = {
  confirm: { from: ["requested"], to: "confirmed", match: "confirmed" },
  decline: { from: ["requested"], to: "declined", match: "cancelled" },
  expire: { from: ["requested"], to: "expired", match: "cancelled" },
  cancel: { from: ["requested", "confirmed"], to: "cancelled", match: "cancelled" },
  no_show: { from: ["confirmed"], to: "no_show", match: "cancelled" },
  complete: { from: ["confirmed"], to: "completed", match: "completed" },
} as const;

const NOTIFY: Partial<Record<ReservationAction, PlayNotifyKind>> = {
  confirm: "reservation.confirmed",
  decline: "reservation.declined",
  expire: "reservation.expired",
};

/**
 * The reservation state machine (§8.5). Confirm ⇒ match confirmed; decline/expire/cancel ⇒ match cancelled and both teams
 * notified. Emits play.changed to requester, both teams' members, guests and the pitch owner — inside the caller's transaction.
 */
export async function applyReservationAction(tx: DbOrTx, id: string, action: ReservationAction, now = new Date()) {
  const [r] = await tx.select().from(pitchReservations).where(eq(pitchReservations.id, id)).for("update");
  if (!r) throw err("NOT_FOUND", "Reservation not found");
  const t = TARGET[action];
  if (!(t.from as readonly string[]).includes(r.status)) throw err("INVALID_STATE", `Reservation is ${r.status}`);
  if (action === "confirm" && r.expiresAt.getTime() <= now.getTime()) throw err("INVALID_STATE", "This request has expired");
  if ((action === "no_show" || action === "complete") && r.startAt.getTime() > now.getTime()) throw err("INVALID_STATE", "The booking has not started yet");

  const [updated] = await tx.update(pitchReservations).set({ status: t.to }).where(eq(pitchReservations.id, id)).returning();
  const field = (await fieldsWithPitch(tx, [r.fieldId])).get(r.fieldId)!;
  let teamIds = r.amTeamId ? [r.amTeamId] : [];
  let matchId: string | null = null;
  if (r.amMatchId) {
    const [m] = await tx.update(amMatches).set({ status: t.match }).where(eq(amMatches.id, r.amMatchId)).returning();
    if (m) {
      teamIds = [m.homeTeamId, m.awayTeamId];
      matchId = m.id;
    }
  }
  const members = await teamMemberIds(tx, teamIds);
  const guests = matchId ? await matchGuestIds(tx, matchId) : [];
  const requester = r.requesterUserId ? [r.requesterUserId] : [];
  const owner = field.pitch.ownerUserId;
  const vars = { pitch: field.pitch.name, when: whenLabel(r.startAt, field.pitch.timezone) };
  const kind = NOTIFY[action];
  const url = matchId ? `/play/matches/${matchId}` : `/play/pitches/${field.pitch.id}`;
  await emitPlay(tx, {
    kind: `reservation.${t.to}`,
    userIds: [...members, ...guests, ...requester, ...(owner ? [owner] : [])],
    teamIds,
    matchId,
    reservationId: id,
    pitchId: field.pitch.id,
    notify: kind ? notifyOf(kind, [...members, ...guests, ...requester], vars, url) : null,
  });
  if (action === "cancel" && owner) {
    const team = r.amTeamId ? (await teamRefs(tx, [r.amTeamId])).get(r.amTeamId)?.name ?? "" : "";
    await emitPlay(tx, {
      kind: "reservation.cancelled",
      userIds: [owner],
      reservationId: id,
      pitchId: field.pitch.id,
      notify: notifyOf("reservation.cancelled", [owner], { ...vars, team }, `/owner/pitches/${field.pitch.id}/requests`),
    });
  }
  return updated!;
}
