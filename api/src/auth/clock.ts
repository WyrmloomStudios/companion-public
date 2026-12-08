import { and, eq, ne } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { users } from '../../db/schema';
import { asTimeZone } from '../common/untrusted';

export function clockOf(said: unknown, stored: string): string {
  return asTimeZone(said) ?? stored;
}

export async function keepTimezone(
  db: NodePgDatabase<typeof schema>,
  userId: string,
  timezone: string,
): Promise<void> {
  await db
    .update(users)
    .set({ timezone })
    .where(and(eq(users.id, userId), ne(users.timezone, timezone)));
}
