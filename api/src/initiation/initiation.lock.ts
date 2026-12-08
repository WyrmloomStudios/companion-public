import { sql } from 'drizzle-orm';

export const INITIATION_LOCK = 8203;

export function initiationLock(userId: string, companionId: string) {
  return sql`select pg_advisory_xact_lock(${INITIATION_LOCK}, hashtext(${`${userId}:${companionId}`}))`;
}
