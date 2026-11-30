import { eq } from "drizzle-orm";
import { users, type DbOrTx } from "@pw/db";
import type { Role } from "@pw/contracts";

/** Global account role of a user (admin > owner/coach > player). */
export async function globalRole(db: DbOrTx, userId: string): Promise<Role | null> {
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId));
  return u?.role ?? null;
}
