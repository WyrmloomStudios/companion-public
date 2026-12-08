import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionOutfit } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { LastOutfit, OutfitCondition, OutfitEffect } from './clothing';

@Injectable()
export class OutfitRepository {
  private readonly logger = new Logger(OutfitRepository.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async lastWorn(
    userId: string,
    companionId: string,
  ): Promise<LastOutfit | null> {
    const [row] = await this.db
      .select({
        wearing: companionOutfit.wearing,
        at: companionOutfit.at,
        condition: companionOutfit.condition,
      })
      .from(companionOutfit)
      .where(
        and(
          eq(companionOutfit.userId, userId),
          eq(companionOutfit.companionId, companionId),
        ),
      )
      .limit(1);

    if (!row) return null;

    const condition = row.condition;
    if (condition !== null && !isACondition(condition)) {
      this.logger.warn(
        `Unknown outfit condition ${JSON.stringify(condition)}; reading it as fresh`,
      );
    }

    return {
      wearing: row.wearing,
      at: row.at,
      condition: isACondition(condition) ? condition : 'fresh',
    };
  }

  async remember(
    userId: string,
    companionId: string,
    wearing: string,
    at: Date,
    condition: OutfitCondition = 'fresh',
  ): Promise<void> {
    await this.write(userId, companionId, wearing, at, condition);
  }

  private async write(
    userId: string,
    companionId: string,
    wearing: string,
    at: Date,
    condition: string,
  ): Promise<void> {
    await this.db
      .insert(companionOutfit)
      .values({ userId, companionId, wearing, at, condition })
      .onConflictDoUpdate({
        target: [companionOutfit.userId, companionOutfit.companionId],
        set: { wearing, at, condition, updatedAt: new Date() },
        setWhere: sql`"companion_outfit"."at" <= ${at}`,
      });
  }

  async apply(
    effect: OutfitEffect,
    pair: { userId: string; companionId: string },
    shot: {
      said?: string | null;

      at: Date;
      condition?: OutfitCondition;

      worn?: string | null;

      wornSince?: string | null;
    },
  ): Promise<void> {
    const condition = shot.condition ?? 'fresh';

    if (effect === 'unchanged') {
      const worn = shot.worn?.trim();
      if (condition !== 'fresh' && worn) {
        await this.restate(
          pair.userId,
          pair.companionId,
          condition,
          worn,
          shot.wornSince ?? null,
        );
      }
      return;
    }

    const wearing = shot.said?.trim();

    if (!wearing) return;

    await this.remember(
      pair.userId,
      pair.companionId,
      wearing,
      shot.at,
      condition,
    );
  }

  private async restate(
    userId: string,
    companionId: string,
    condition: OutfitCondition,
    expected: string,
    since: string | null,
  ): Promise<void> {
    await this.db
      .update(companionOutfit)
      .set({ condition, updatedAt: new Date() })
      .where(
        and(
          eq(companionOutfit.userId, userId),
          eq(companionOutfit.companionId, companionId),

          eq(companionOutfit.wearing, expected),

          ...(since ? [eq(companionOutfit.at, new Date(since))] : []),
        ),
      );
  }
}

function isACondition(value: unknown): value is OutfitCondition {
  return value === 'fresh' || value === 'slept_in';
}
