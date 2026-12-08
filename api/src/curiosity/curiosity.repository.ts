import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, lt, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionCuriosity } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { Wondering } from './curiosity';

export interface OpenQuestion extends Wondering {
  id: string;
}

const STALE_CLAIM_MS = 60 * 60 * 1000;

@Injectable()
export class CuriosityRepository {
  private readonly logger = new Logger(CuriosityRepository.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async open(
    userId: string,
    companionId: string,
  ): Promise<OpenQuestion | null> {
    const [row] = await this.db
      .select({
        id: companionCuriosity.id,
        question: companionCuriosity.question,
        because: companionCuriosity.because,
      })
      .from(companionCuriosity)
      .where(
        and(
          eq(companionCuriosity.userId, userId),
          eq(companionCuriosity.companionId, companionId),
          eq(companionCuriosity.state, 'wondering'),
        ),
      )
      .orderBy(desc(companionCuriosity.askedAt))
      .limit(1);

    return row ?? null;
  }

  async wonder(
    userId: string,
    companionId: string,
    wondering: Wondering,
  ): Promise<OpenQuestion | null> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${userId}), hashtext(${companionId}))`,
      );

      const [already] = await tx
        .select({ id: companionCuriosity.id })
        .from(companionCuriosity)
        .where(
          and(
            eq(companionCuriosity.userId, userId),
            eq(companionCuriosity.companionId, companionId),
            eq(companionCuriosity.state, 'wondering'),
          ),
        )
        .limit(1);

      if (already) return null;

      const [asked] = await tx
        .select({ id: companionCuriosity.id })
        .from(companionCuriosity)
        .where(
          and(
            eq(companionCuriosity.userId, userId),
            eq(companionCuriosity.companionId, companionId),
            eq(companionCuriosity.question, wondering.question),
          ),
        )
        .limit(1);

      if (asked) return null;

      const [row] = await tx
        .insert(companionCuriosity)
        .values({
          userId,
          companionId,
          question: wondering.question,
          because: wondering.because,
        })
        .returning({
          id: companionCuriosity.id,
          question: companionCuriosity.question,
          because: companionCuriosity.because,
        });

      return row;
    });
  }

  async claim(id: string): Promise<boolean> {
    const stale = new Date(Date.now() - STALE_CLAIM_MS);

    const taken = await this.db
      .update(companionCuriosity)
      .set({ state: 'answering', settledAt: new Date() })
      .where(
        and(
          eq(companionCuriosity.id, id),
          or(
            eq(companionCuriosity.state, 'wondering'),
            and(
              eq(companionCuriosity.state, 'answering'),
              lt(companionCuriosity.settledAt, stale),
            ),
          ),
        ),
      )
      .returning({ id: companionCuriosity.id });

    return taken.length > 0;
  }

  async release(id: string): Promise<void> {
    await this.db
      .update(companionCuriosity)
      .set({ state: 'wondering', settledAt: null })
      .where(
        and(
          eq(companionCuriosity.id, id),
          eq(companionCuriosity.state, 'answering'),
        ),
      );
  }

  async settle(
    id: string,
    state: 'answered' | 'abandoned',
    searchId?: string,
  ): Promise<void> {
    await this.db
      .update(companionCuriosity)
      .set({ state, searchId: searchId ?? null, settledAt: new Date() })
      .where(eq(companionCuriosity.id, id));
  }
}
