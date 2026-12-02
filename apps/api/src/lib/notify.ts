import { inArray } from "drizzle-orm";
import { notifyPrefOf, type NotifyPrefKey } from "@pw/contracts";
import { notificationPrefs, type DbOrTx } from "@pw/db";

const COLUMN = {
  follows: notificationPrefs.follows,
  clips: notificationPrefs.clips,
  gameSpots: notificationPrefs.gameSpots,
  gameStarting: notificationPrefs.gameStarting,
  chat: notificationPrefs.chat,
  weeklyRsvp: notificationPrefs.weeklyRsvp,
} as const satisfies Record<NotifyPrefKey, unknown>;

/**
 * Recipients of a notification `kind` who did not switch it off (Locker → Settings → Notifications). Kinds without
 * their own preference go to everyone. Users without a prefs row get the defaults (all on).
 */
export async function allowedRecipients(db: DbOrTx, kind: string, userIds: string[]): Promise<string[]> {
  const uniq = [...new Set(userIds)];
  const pref = notifyPrefOf(kind);
  if (!pref || !uniq.length) return uniq;
  const rows = await db
    .select({ userId: notificationPrefs.userId, on: COLUMN[pref] })
    .from(notificationPrefs)
    .where(inArray(notificationPrefs.userId, uniq));
  const off = new Set(rows.filter((r) => r.on === false).map((r) => r.userId));
  return uniq.filter((u) => !off.has(u));
}
