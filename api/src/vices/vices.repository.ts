import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { dailyEvents, viceCues } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { GrudgeTx } from '../grudges/grudges.repository';
import { DueVice } from './vices';

type Pair = { userId: string; companionId: string };

const MOST_DUE = 5;

@Injectable()
export class VicesRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async due(pair: Pair, now: Date): Promise<DueVice[]> {
    const rows = await this.db
      .select({
        id: dailyEvents.id,
        feels: dailyEvents.viceFeels,
        weight: dailyEvents.emotionalWeight,
        at: dailyEvents.consequenceAt,
      })
      .from(dailyEvents)
      .where(
        and(
          eq(dailyEvents.userId, pair.userId),
          eq(dailyEvents.companionId, pair.companionId),
          isNotNull(dailyEvents.viceId),
          isNotNull(dailyEvents.consequenceAt),
          lte(dailyEvents.consequenceAt, now),
          isNull(dailyEvents.feltAt),
          eq(dailyEvents.viceFeels, 'regret'),
        ),
      )
      .orderBy(asc(dailyEvents.consequenceAt))
      .limit(MOST_DUE);
    return rows
      .filter((r): r is typeof r & { at: Date } => r.at !== null)
      .map((r) => ({ id: r.id, feels: 'regret', weight: r.weight, at: r.at }));
  }

  async markFelt(
    tx: GrudgeTx,
    ids: readonly string[],
    at: Date,
  ): Promise<void> {
    if (!ids.length) return;
    await tx
      .update(dailyEvents)
      .set({ feltAt: at })
      .where(
        and(inArray(dailyEvents.id, [...ids]), isNull(dailyEvents.feltAt)),
      );
  }

  async cueSpent(pair: Pair, date: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: viceCues.id })
      .from(viceCues)
      .where(
        and(
          eq(viceCues.userId, pair.userId),
          eq(viceCues.companionId, pair.companionId),
          eq(viceCues.date, date),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  async spendCue(pair: Pair, date: string, viceId: string): Promise<void> {
    await this.db
      .insert(viceCues)
      .values({ ...pair, date, viceId })
      .onConflictDoNothing();
  }
}
