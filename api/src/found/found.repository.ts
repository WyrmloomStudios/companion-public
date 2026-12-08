import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionFound } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageAttachment } from '../database/message.repository';
import { Shareable } from '../links/links';

export type FoundRow = typeof companionFound.$inferSelect;

export type Executor = Pick<
  NodePgDatabase<typeof schema>,
  'select' | 'update' | 'insert'
>;

export interface FoundSeed {
  link: Shareable;
  title: string;
  thumbnail: string | null;
  why: string;
}

export const KEPT_KEEPS_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class FoundRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async kept(
    userId: string,
    companionId: string,
    on: Executor = this.db,
    now = new Date(),
  ): Promise<FoundRow | null> {
    const [row] = await on
      .select()
      .from(companionFound)
      .where(
        and(
          eq(companionFound.userId, userId),
          eq(companionFound.companionId, companionId),
          eq(companionFound.status, 'kept'),
          gt(companionFound.expiresAt, now),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async keep(
    userId: string,
    companionId: string,
    seed: FoundSeed,
    now = new Date(),
  ): Promise<FoundRow | null> {
    return this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${userId}), hashtext(${companionId}))`,
      );
      if (await this.kept(userId, companionId, tx, now)) return null;

      await tx
        .update(companionFound)
        .set({ status: 'dropped' })
        .where(
          and(
            eq(companionFound.userId, userId),
            eq(companionFound.companionId, companionId),
            eq(companionFound.status, 'kept'),
          ),
        );
      const [known] = await tx
        .select({ id: companionFound.id })
        .from(companionFound)
        .where(
          and(
            eq(companionFound.userId, userId),
            eq(companionFound.companionId, companionId),
            eq(companionFound.url, seed.link.url),
          ),
        )
        .limit(1);
      if (known) return null;

      const [row] = await tx
        .insert(companionFound)
        .values({
          userId,
          companionId,
          url: seed.link.url,
          title: seed.title,
          provider: seed.link.provider,
          embedId: seed.link.embedId,
          thumbnail: seed.thumbnail,
          host: seed.link.host,
          why: seed.why,
          expiresAt: new Date(now.getTime() + KEPT_KEEPS_MS),
        })
        .returning();
      return row;
    });
  }

  async markShared(
    id: string,
    messageId: string,
    at: Date,
    on: Executor = this.db,
  ): Promise<boolean> {
    const rows = await on
      .update(companionFound)
      .set({ status: 'shared', sharedAt: at, sharedInMessageId: messageId })
      .where(
        and(
          eq(companionFound.id, id),
          eq(companionFound.status, 'kept'),
          gt(companionFound.expiresAt, at),
        ),
      )
      .returning({ id: companionFound.id });
    return rows.length > 0;
  }

  async record(
    on: Executor,
    pair: { userId: string; companionId: string },
    seed: FoundSeed,
    messageId: string,
    at = new Date(),
  ): Promise<boolean> {
    return this.recordShared(
      on,
      pair,
      seed,
      { sharedInMessageId: messageId },
      at,
    );
  }

  async recordInGroup(
    pair: { userId: string; companionId: string },
    seed: FoundSeed,
    groupMessageId: string,
    at = new Date(),
  ): Promise<boolean> {
    return this.recordShared(
      this.db,
      pair,
      seed,
      { sharedInGroupMessageId: groupMessageId },
      at,
    );
  }

  private async recordShared(
    on: Executor,
    pair: { userId: string; companionId: string },
    seed: FoundSeed,
    cited: { sharedInMessageId: string } | { sharedInGroupMessageId: string },
    at: Date,
  ): Promise<boolean> {
    const rows = await on
      .insert(companionFound)
      .values({
        userId: pair.userId,
        companionId: pair.companionId,
        url: seed.link.url,
        title: seed.title,
        provider: seed.link.provider,
        embedId: seed.link.embedId,
        thumbnail: seed.thumbnail,
        host: seed.link.host,
        why: seed.why,
        status: 'shared',
        foundAt: at,

        expiresAt: at,
        sharedAt: at,
        ...cited,
      })
      .onConflictDoUpdate({
        target: [
          companionFound.userId,
          companionFound.companionId,
          companionFound.url,
        ],
        set: {
          status: 'shared',
          sharedAt: at,
          ...cited,
          why: seed.why,
          title: seed.title,
          thumbnail: seed.thumbnail,
        },
        setWhere: sql`${companionFound.status} = 'kept'`,
      })
      .returning({ id: companionFound.id });
    return rows.length > 0;
  }

  async dropStale(now = new Date()): Promise<number> {
    const rows = await this.db
      .update(companionFound)
      .set({ status: 'dropped' })
      .where(
        and(
          eq(companionFound.status, 'kept'),
          lt(companionFound.expiresAt, now),
        ),
      )
      .returning({ id: companionFound.id });
    return rows.length;
  }

  async recent(
    userId: string,
    companionId: string,
    limit = 5,
  ): Promise<FoundRow[]> {
    return this.db
      .select()
      .from(companionFound)
      .where(
        and(
          eq(companionFound.userId, userId),
          eq(companionFound.companionId, companionId),
          inArray(companionFound.status, ['shared', 'dropped']),
        ),
      )
      .orderBy(desc(companionFound.foundAt))
      .limit(limit);
  }

  async knownUrls(userId: string, companionId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ url: companionFound.url })
      .from(companionFound)
      .where(
        and(
          eq(companionFound.userId, userId),
          eq(companionFound.companionId, companionId),
        ),
      );
    return new Set(rows.map((row) => row.url));
  }
}

export function linkAttachment(
  found: Pick<FoundRow, 'url' | 'title' | 'thumbnail' | 'provider' | 'embedId'>,
): MessageAttachment {
  return {
    kind: 'link',
    url: found.url,
    name: found.title,
    size: 0,
    isImage: false,
    isVideo: false,
    title: found.title,
    thumbnail: found.thumbnail ?? undefined,
    provider: found.provider as MessageAttachment['provider'],
    embedId: found.embedId ?? undefined,
  };
}

export function seedAttachment(seed: FoundSeed): MessageAttachment {
  return linkAttachment({
    url: seed.link.url,
    title: seed.title,
    thumbnail: seed.thumbnail,
    provider: seed.link.provider,
    embedId: seed.link.embedId,
  });
}
