import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionWants, expectations } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';

export type WantRow = typeof companionWants.$inferSelect;
export type WantShape = WantRow['shape'];
export type WantStatus = WantRow['status'];

export type Executor = Pick<NodePgDatabase<typeof schema>, 'select' | 'update'>;

export interface WantSeed {
  shape: WantShape;
  what: string;
  because: string;
  strength: number;
  romantic: boolean;
  deadlineHint: string | null;
}

export const FORMING_KEEPS_MS = 3 * 24 * 60 * 60 * 1000;

export const ROMANTIC_WANTS_FROM = 30;

export interface Heeded {
  settled: number;

  saidYes: number;

  cameThrough: number;

  agreed: number;
}

const HEEDED_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;

@Injectable()
export class WantsRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async open(
    userId: string,
    companionId: string,
    on: Executor = this.db,
  ): Promise<WantRow | null> {
    const [row] = await on
      .select()
      .from(companionWants)
      .where(
        and(
          eq(companionWants.userId, userId),
          eq(companionWants.companionId, companionId),
          inArray(companionWants.status, ['forming', 'voiced']),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async hold(
    userId: string,
    companionId: string,
    seed: WantSeed,
    now = new Date(),
  ): Promise<WantRow | null> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${userId}), hashtext(${companionId}))`,
      );
      if (await this.open(userId, companionId, tx)) return null;

      const [row] = await tx
        .insert(companionWants)
        .values({
          userId,
          companionId,
          shape: seed.shape,
          what: seed.what,
          because: seed.because,
          strength: seed.strength,
          romantic: seed.romantic,
          deadlineHint: seed.deadlineHint,
          expiresAt: new Date(now.getTime() + FORMING_KEEPS_MS),
        })
        .returning();
      return row;
    });
  }

  async link(
    tx: Pick<NodePgDatabase<typeof schema>, 'select' | 'update'>,
    input: {
      wantId: string;
      expectationId: string;
      messageId: string;
      userId: string;
      companionId: string;
      at: Date;
    },
  ): Promise<{ linked: true; strength: number } | { linked: false }> {
    const [want] = await tx
      .select({
        id: companionWants.id,
        status: companionWants.status,
        strength: companionWants.strength,
        userId: companionWants.userId,
        companionId: companionWants.companionId,
      })
      .from(companionWants)
      .where(eq(companionWants.id, input.wantId))
      .for('update')
      .limit(1);
    if (
      !want ||
      want.status !== 'forming' ||
      want.userId !== input.userId ||
      want.companionId !== input.companionId
    )
      return { linked: false };

    await tx
      .update(companionWants)
      .set({
        status: 'voiced',
        expectationId: input.expectationId,
        voicedInMessageId: input.messageId,
        voicedAt: input.at,

        expiresAt: null,
      })
      .where(eq(companionWants.id, input.wantId));
    return { linked: true, strength: want.strength };
  }

  async markRaised(
    id: string,
    at = new Date(),
    on: Executor = this.db,
  ): Promise<boolean> {
    const rows = await on
      .update(companionWants)
      .set({ raisedAt: at })
      .where(
        and(eq(companionWants.id, id), eq(companionWants.status, 'forming')),
      )
      .returning({ id: companionWants.id });
    return rows.length > 0;
  }

  async claimForAsking(
    id: string,
    at = new Date(),
    on: Executor = this.db,
  ): Promise<boolean> {
    const rows = await on
      .update(companionWants)
      .set({ raisedAt: at })
      .where(
        and(
          eq(companionWants.id, id),
          eq(companionWants.status, 'forming'),
          isNull(companionWants.raisedAt),
        ),
      )
      .returning({ id: companionWants.id });
    return rows.length > 0;
  }

  async settle(
    id: string,
    status: Exclude<WantStatus, 'forming' | 'voiced'>,
    why: string,
    at = new Date(),
  ): Promise<void> {
    await this.db
      .update(companionWants)
      .set({ status, settledWhy: why, settledAt: at })
      .where(eq(companionWants.id, id));
  }

  async reopen(id: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const [want] = await tx
        .select({
          userId: companionWants.userId,
          companionId: companionWants.companionId,
        })
        .from(companionWants)
        .where(eq(companionWants.id, id))
        .limit(1);
      if (!want) return false;
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${want.userId}), hashtext(${want.companionId}))`,
      );
      if (await this.open(want.userId, want.companionId, tx)) return false;
      await tx
        .update(companionWants)
        .set({ status: 'voiced', settledWhy: null, settledAt: null })
        .where(eq(companionWants.id, id));
      return true;
    });
  }

  async expireForming(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(companionWants)
      .set({ status: 'let_go', settledWhy: 'never_asked', settledAt: now })
      .where(
        and(
          eq(companionWants.status, 'forming'),
          lt(companionWants.expiresAt, now),
        ),
      )
      .returning({ id: companionWants.id });
    return rows.length;
  }

  async linked(): Promise<
    {
      id: string;
      status: WantStatus;
      settledWhy: string | null;
      expectationId: string | null;
      resolution: (typeof expectations.$inferSelect)['resolution'] | null;
    }[]
  > {
    return this.db
      .select({
        id: companionWants.id,
        status: companionWants.status,
        settledWhy: companionWants.settledWhy,
        expectationId: companionWants.expectationId,
        resolution: expectations.resolution,
      })
      .from(companionWants)
      .leftJoin(expectations, eq(expectations.id, companionWants.expectationId))
      .where(
        or(
          isNotNull(companionWants.expectationId),
          eq(companionWants.status, 'voiced'),
        ),
      );
  }

  async recentlySettled(
    userId: string,
    companionId: string,
    limit = 5,
  ): Promise<WantRow[]> {
    return this.db
      .select()
      .from(companionWants)
      .where(
        and(
          eq(companionWants.userId, userId),
          eq(companionWants.companionId, companionId),
          inArray(companionWants.status, [
            'satisfied',
            'refused',
            'missed',
            'let_go',
          ]),
        ),
      )
      .orderBy(desc(companionWants.settledAt))
      .limit(limit);
  }

  async heeded(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<Heeded> {
    const rows = await this.db
      .select({
        resolution: expectations.resolution,
        basis: expectations.basis,
      })
      .from(expectations)
      .where(
        and(
          eq(expectations.userId, userId),
          eq(expectations.companionId, companionId),
          eq(expectations.proposedBy, 'companion'),
          eq(expectations.responsibleActor, 'user'),
          inArray(expectations.resolution, [
            'fulfilled',
            'partly_fulfilled',
            'missed',
            'declined',
          ]),
          gte(
            expectations.updatedAt,
            new Date(now.getTime() - HEEDED_WINDOW_MS),
          ),
        ),
      );
    const settled = rows.length;
    const saidYes = rows.filter((row) => row.resolution !== 'declined').length;
    const agreedRows = rows.filter(
      (row) => row.basis === 'committed' && row.resolution !== 'declined',
    );
    const cameThrough = agreedRows.filter(
      (row) =>
        row.resolution === 'fulfilled' || row.resolution === 'partly_fulfilled',
    ).length;
    return { settled, saidYes, cameThrough, agreed: agreedRows.length };
  }

  async lost(): Promise<string[]> {
    const rows = await this.db
      .select({ id: companionWants.id })
      .from(companionWants)
      .where(
        and(
          eq(companionWants.status, 'voiced'),
          isNull(companionWants.expectationId),
        ),
      );
    return rows.map((row) => row.id);
  }
}
