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
  lte,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { messages, pendingPhotos } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { MESSAGE_ORDER_LOCK } from '../database/message.repository';

export type PendingTx = Parameters<
  Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
>[0];

import { MessageAttachment } from '../database/message.repository';
import { PhotoPlan } from './photo.service';

export type PendingPhoto = typeof pendingPhotos.$inferSelect;

export const UNFINISHED = ['developing', 'ready', 'sending'] as const;

function inPlace(groupId: string | null) {
  return groupId === null
    ? isNull(pendingPhotos.groupId)
    : eq(pendingPhotos.groupId, groupId);
}

export const WITHHOLDABLE = ['developing', 'ready', 'sending'] as const;

@Injectable()
export class PendingPhotoRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async start(input: {
    userId: string;
    companionId: string;

    conversationId: string | null;
    groupId?: string | null;
    what: string;
    plan: PhotoPlan;
    sendAt: Date | null;

    announcedAt?: Date | null;

    now?: Date;
  }): Promise<string> {
    const values = {
      userId: input.userId,
      companionId: input.companionId,
      conversationId: input.conversationId,
      groupId: input.groupId ?? null,
      what: input.what,
      plan: input.plan as unknown as schema.PhotoPlanJson,
      sendAt: input.sendAt,
      announcedAt: input.announcedAt ?? null,
      nextAttemptAt: input.now ?? new Date(),
    };
    const [row] = await this.db
      .insert(pendingPhotos)
      .values(values)
      .returning({ id: pendingPhotos.id });
    return row.id;
  }

  async get(id: string): Promise<PendingPhoto | null> {
    const [row] = await this.db
      .select()
      .from(pendingPhotos)
      .where(eq(pendingPhotos.id, id))
      .limit(1);
    return row ?? null;
  }

  async claimForWork(
    id: string,
    now: Date,
    leaseMs: number,
    mostAttempts: number,
  ): Promise<PendingPhoto | null> {
    const [row] = await this.db
      .update(pendingPhotos)
      .set({
        nextAttemptAt: new Date(now.getTime() + leaseMs),
        attempts: sql`${pendingPhotos.attempts} + 1`,
      })
      .where(
        and(
          eq(pendingPhotos.id, id),
          eq(pendingPhotos.status, 'developing'),
          lte(pendingPhotos.nextAttemptAt, now),

          lt(pendingPhotos.attempts, mostAttempts),
        ),
      )
      .returning();
    return row ?? null;
  }

  async failExhausted(now: Date, mostAttempts: number): Promise<number> {
    const moved = await this.db
      .update(pendingPhotos)
      .set({
        status: 'failed',
        settledAt: now,
        lastError: sql`coalesce(${pendingPhotos.lastError}, 'gave up after repeated crashes')`,
      })
      .where(
        and(
          eq(pendingPhotos.status, 'developing'),
          gte(pendingPhotos.attempts, mostAttempts),
          lte(pendingPhotos.nextAttemptAt, now),
        ),
      )
      .returning({ id: pendingPhotos.id });
    return moved.length;
  }

  async nextForWork(
    now: Date,
    mostAttempts: number,
    busyUsers: readonly string[] = [],
    passed: readonly string[] = [],
  ): Promise<{ id: string; userId: string } | null> {
    const need = sql<Date>`coalesce(${pendingPhotos.sendAt}, ${pendingPhotos.createdAt})`;
    const perUser = this.db
      .selectDistinctOn([pendingPhotos.userId], {
        id: pendingPhotos.id,
        userId: pendingPhotos.userId,
        need: need.as('need'),
        createdAt: pendingPhotos.createdAt,
      })
      .from(pendingPhotos)
      .where(
        and(
          eq(pendingPhotos.status, 'developing'),
          lte(pendingPhotos.nextAttemptAt, now),
          lt(pendingPhotos.attempts, mostAttempts),
          busyUsers.length
            ? notInArray(pendingPhotos.userId, [...busyUsers])
            : undefined,
          passed.length ? notInArray(pendingPhotos.id, [...passed]) : undefined,
        ),
      )
      .orderBy(
        pendingPhotos.userId,
        need,
        pendingPhotos.createdAt,
        pendingPhotos.id,
      )
      .as('per_user');

    const [row] = await this.db
      .select({ id: perUser.id, userId: perUser.userId })
      .from(perUser)
      .orderBy(perUser.need, perUser.createdAt, perUser.id)
      .limit(1);
    return row ?? null;
  }

  async ready(
    id: string,
    attempt: number,
    produced: { path: string; bytes: number },
    now: Date,
  ): Promise<boolean> {
    const moved = await this.db
      .update(pendingPhotos)
      .set({
        status: 'ready',
        path: produced.path,
        bytes: produced.bytes,
        readyAt: now,
        lastError: null,
      })
      .where(
        and(
          eq(pendingPhotos.id, id),
          eq(pendingPhotos.status, 'developing'),
          eq(pendingPhotos.attempts, attempt),
        ),
      )
      .returning({ id: pendingPhotos.id });
    return moved.length > 0;
  }

  async retryLater(
    id: string,
    attempt: number,
    error: string,
    at: Date,
  ): Promise<void> {
    await this.db
      .update(pendingPhotos)
      .set({ lastError: error, nextAttemptAt: at })
      .where(
        and(
          eq(pendingPhotos.id, id),
          eq(pendingPhotos.status, 'developing'),
          eq(pendingPhotos.attempts, attempt),
        ),
      );
  }

  async interrupted(id: string, attempt: number, at: Date): Promise<void> {
    await this.db
      .update(pendingPhotos)
      .set({
        attempts: sql`${pendingPhotos.attempts} - 1`,
        nextAttemptAt: at,
      })
      .where(
        and(
          eq(pendingPhotos.id, id),
          eq(pendingPhotos.status, 'developing'),
          eq(pendingPhotos.attempts, attempt),
        ),
      );
  }

  async fail(
    id: string,
    attempt: number,
    error: string,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(pendingPhotos)
      .set({ status: 'failed', lastError: error, settledAt: now })
      .where(
        and(
          eq(pendingPhotos.id, id),
          eq(pendingPhotos.status, 'developing'),
          eq(pendingPhotos.attempts, attempt),
        ),
      );
  }

  async announce(
    ids: readonly string[],
    now: Date,
    tx?: PendingTx,
  ): Promise<void> {
    if (!ids.length) return;
    await (tx ?? this.db)
      .update(pendingPhotos)
      .set({ announcedAt: now })
      .where(
        and(
          inArray(pendingPhotos.id, [...ids]),
          isNull(pendingPhotos.announcedAt),
        ),
      );
  }

  async dueForDelivery(now: Date, limit: number): Promise<PendingPhoto[]> {
    return this.db
      .select()
      .from(pendingPhotos)
      .where(
        and(
          eq(pendingPhotos.status, 'ready'),
          isNotNull(pendingPhotos.announcedAt),
          or(isNull(pendingPhotos.sendAt), lte(pendingPhotos.sendAt, now)),
        ),
      )
      .orderBy(pendingPhotos.readyAt)
      .limit(limit);
  }

  async claimForDelivery(
    id: string,
    now: Date,
    leaseMs: number,
  ): Promise<PendingPhoto | null> {
    const [row] = await this.db
      .update(pendingPhotos)
      .set({
        status: 'sending',
        nextAttemptAt: new Date(now.getTime() + leaseMs),
      })
      .where(
        and(
          eq(pendingPhotos.id, id),
          eq(pendingPhotos.status, 'ready'),

          isNotNull(pendingPhotos.announcedAt),
        ),
      )
      .returning();
    return row ?? null;
  }

  async releaseDelivery(id: string): Promise<void> {
    await this.db
      .update(pendingPhotos)
      .set({ status: 'ready' })
      .where(
        and(eq(pendingPhotos.id, id), eq(pendingPhotos.status, 'sending')),
      );
  }

  async recoverSending(now: Date): Promise<number> {
    const moved = await this.db
      .update(pendingPhotos)
      .set({ status: 'ready' })
      .where(
        and(
          eq(pendingPhotos.status, 'sending'),
          lte(pendingPhotos.nextAttemptAt, now),
        ),
      )
      .returning({ id: pendingPhotos.id });
    return moved.length;
  }

  async deliver(
    id: string,
    attachment: MessageAttachment,
    now: Date,
  ): Promise<{ seq: number; conversationId: string } | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(pendingPhotos)
        .where(
          and(eq(pendingPhotos.id, id), eq(pendingPhotos.status, 'sending')),
        )
        .for('update');
      if (!row) return null;

      if (!row.conversationId) return null;

      await tx.execute(
        sql`select pg_advisory_xact_lock(${MESSAGE_ORDER_LOCK}, hashtext(${row.conversationId}))`,
      );

      const [message] = await tx
        .insert(messages)
        .values({
          conversationId: row.conversationId,
          role: 'assistant',
          content: '',
          attachments: [attachment],
        })
        .returning({ seq: messages.seq });

      await tx
        .update(pendingPhotos)
        .set({ status: 'sent', sentInSeq: message.seq, settledAt: now })
        .where(eq(pendingPhotos.id, id));

      return { seq: message.seq, conversationId: row.conversationId };
    });
  }

  async claimSending(tx: PendingTx, id: string): Promise<PendingPhoto | null> {
    const [row] = await tx
      .select()
      .from(pendingPhotos)
      .where(and(eq(pendingPhotos.id, id), eq(pendingPhotos.status, 'sending')))
      .for('update');
    return row?.groupId ? row : null;
  }

  async sentInGroup(
    tx: PendingTx,
    id: string,
    groupMessageId: string,
    now: Date,
  ): Promise<void> {
    await tx
      .update(pendingPhotos)
      .set({
        status: 'sent',
        sentInGroupMessageId: groupMessageId,
        settledAt: now,
      })
      .where(
        and(eq(pendingPhotos.id, id), eq(pendingPhotos.status, 'sending')),
      );
  }

  async withhold(
    userId: string,
    companionId: string,
    now: Date,

    groupId: string | null = null,
  ): Promise<string | null> {
    const [latest] = await this.db
      .select({ id: pendingPhotos.id })
      .from(pendingPhotos)
      .where(
        and(
          eq(pendingPhotos.userId, userId),
          eq(pendingPhotos.companionId, companionId),
          inPlace(groupId),
          inArray(pendingPhotos.status, [...WITHHOLDABLE]),
        ),
      )
      .orderBy(desc(pendingPhotos.createdAt))
      .limit(1);
    if (!latest) return null;

    const [moved] = await this.db
      .update(pendingPhotos)
      .set({ status: 'withheld', settledAt: now })
      .where(
        and(
          eq(pendingPhotos.id, latest.id),
          inArray(pendingPhotos.status, [...WITHHOLDABLE]),
        ),
      )
      .returning({ what: pendingPhotos.what });
    return moved?.what ?? null;
  }

  async abandonFor(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<number> {
    const moved = await this.db
      .update(pendingPhotos)
      .set({ status: 'abandoned', settledAt: now })
      .where(
        and(
          eq(pendingPhotos.userId, userId),
          eq(pendingPhotos.companionId, companionId),
          inPlace(null),
          inArray(pendingPhotos.status, [...UNFINISHED]),
        ),
      )
      .returning({ id: pendingPhotos.id });
    return moved.length;
  }

  async abandon(id: string, now: Date): Promise<boolean> {
    const moved = await this.db
      .update(pendingPhotos)
      .set({ status: 'abandoned', settledAt: now })
      .where(
        and(
          eq(pendingPhotos.id, id),
          inArray(pendingPhotos.status, [...UNFINISHED]),
        ),
      )
      .returning({ id: pendingPhotos.id });
    return moved.length > 0;
  }

  async abandonUnannounced(before: Date, now: Date): Promise<number> {
    const moved = await this.db
      .update(pendingPhotos)
      .set({ status: 'abandoned', settledAt: now })
      .where(
        and(
          inArray(pendingPhotos.status, ['developing', 'ready']),
          isNull(pendingPhotos.announcedAt),
          lte(pendingPhotos.createdAt, before),
        ),
      )
      .returning({ id: pendingPhotos.id });
    return moved.length;
  }

  async forPrompt(
    userId: string,
    companionId: string,
    failedSince: Date,

    groupId: string | null = null,
  ): Promise<PendingPhoto[]> {
    return this.db
      .select()
      .from(pendingPhotos)
      .where(
        and(
          eq(pendingPhotos.userId, userId),
          eq(pendingPhotos.companionId, companionId),
          inPlace(groupId),
          isNotNull(pendingPhotos.announcedAt),
          or(
            inArray(pendingPhotos.status, [...UNFINISHED]),
            and(
              eq(pendingPhotos.status, 'failed'),
              gte(pendingPhotos.settledAt, failedSince),
            ),
          ),
        ),
      )
      .orderBy(pendingPhotos.createdAt);
  }
}
