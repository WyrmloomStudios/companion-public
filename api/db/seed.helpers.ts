import { and, eq, lt } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { initialEmotionRow } from '../src/emotion/emotion.initial';
import * as schema from './schema';
import {
  companionEventHardLimits,
  companions,
  emotionalState,
  worlds,
} from './schema';

type Db = NodePgDatabase<typeof schema>;

export async function worldNamed(
  db: Db,
  values: typeof worlds.$inferInsert,
): Promise<typeof worlds.$inferSelect> {
  const [made] = await db
    .insert(worlds)
    .values(values)
    .onConflictDoNothing()
    .returning();
  if (made) return made;
  const [existing] = await db
    .select()
    .from(worlds)
    .where(eq(worlds.name, values.name))
    .limit(1);
  if (!existing) {
    throw new Error(`World "${values.name}" was neither made nor found`);
  }
  return existing;
}

export async function hardLimitsFor(
  db: Db,
  companionIds: readonly string[],
): Promise<void> {
  if (!companionIds.length) return;
  await db
    .insert(companionEventHardLimits)
    .values(
      companionIds.map((companionId) => ({
        companionId,
        canDie: false,
        canBeImprisoned: false,
        canLoseIdentity: false,
        canRelocate: false,
        canGetPregnant: false,
      })),
    )
    .onConflictDoNothing();
}

export const DEV_STANDING = {
  closeness: 45,
  trustScore: 0.75,
  familiarity: 0.5,
} as const;

export async function devEmotionalState(
  db: Db,
  userId: string,
  everyone: readonly (typeof companions.$inferSelect)[],
): Promise<{ made: number; advanced: number }> {
  let made = 0;
  let advanced = 0;
  for (const companion of everyone) {
    const [inserted] = await db
      .insert(emotionalState)
      .values({
        ...initialEmotionRow(userId, companion.id, companion),
        ...DEV_STANDING,
      })
      .onConflictDoNothing()
      .returning({ id: emotionalState.id });
    if (inserted) {
      made += 1;
      continue;
    }

    const moved = await db
      .update(emotionalState)
      .set(DEV_STANDING)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companion.id),
          eq(emotionalState.interactionCount, 0),
          lt(emotionalState.closeness, DEV_STANDING.closeness),
        ),
      )
      .returning({ id: emotionalState.id });
    advanced += moved.length;
  }
  return { made, advanced };
}
