import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  companionInitiations,
  companionLife,
  companionLifeChanges,
} from '../../db/schema';

export const MOST_LIFE_NEWS = 5;

export type LifeNewsRow = { id: string; what: string; at: Date };

export async function untoldLifeChanges(
  db: NodePgDatabase<typeof schema>,
  userId: string,
  companionId: string,
  limit = MOST_LIFE_NEWS,
): Promise<LifeNewsRow[]> {
  return db
    .select({
      id: companionLifeChanges.id,
      what: companionLifeChanges.reason,
      at: companionLifeChanges.at,
    })
    .from(companionLifeChanges)
    .leftJoin(
      companionInitiations,
      and(
        eq(companionInitiations.userId, companionLifeChanges.userId),
        eq(companionInitiations.companionId, companionLifeChanges.companionId),
        eq(
          companionInitiations.dedupeKey,
          sql`'life:' || ${companionLifeChanges.id}`,
        ),
      ),
    )
    .where(
      and(
        eq(companionLifeChanges.userId, userId),
        eq(companionLifeChanges.companionId, companionId),
        inArray(companionLifeChanges.source, ['arc', 'event']),
        isNull(companionInitiations.id),
        or(
          sql`exists (
            select 1 from ${companionLife}
            where ${companionLife.startedBy} = ${companionLifeChanges.id}
          )`,
          sql`exists (
            select 1 from ${companionLife}
            where ${companionLife.endedBy} = ${companionLifeChanges.id}
              and ${companionLife.endReason} = 'ended'
          )`,
        ),
      ),
    )
    .orderBy(desc(companionLifeChanges.at))
    .limit(limit);
}
