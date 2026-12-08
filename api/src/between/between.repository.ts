import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { betweenUs, betweenUsUses } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import {
  BETWEEN_KINDS,
  BetweenItem,
  BetweenKind,
  keyOf,
  Take,
  TAKES,
} from './between';

export interface PlacedBetween {
  used: { itemId: string; at: Date; seq: number | null }[];
  added: {
    kind: BetweenKind;
    words: string;
    about: string | null;
    coinedBy: 'user' | 'companion';
    take: Take | null;
    at: Date;
    seq: number | null;
  }[];
  takes: { itemId: string; take: Take }[];
}

@Injectable()
export class BetweenRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async forPair(userId: string, companionId: string): Promise<BetweenItem[]> {
    const rows = await this.db
      .select()
      .from(betweenUs)
      .where(
        and(
          eq(betweenUs.userId, userId),
          eq(betweenUs.companionId, companionId),
        ),
      );
    if (!rows.length) return [];

    const uses = await this.db
      .select()
      .from(betweenUsUses)
      .where(
        inArray(
          betweenUsUses.itemId,
          rows.map((r) => r.id),
        ),
      );

    return rows.map((row) => ({
      id: row.id,
      kind: BETWEEN_KINDS.includes(row.kind as BetweenKind)
        ? (row.kind as BetweenKind)
        : 'joke',
      words: row.words,
      about: row.about,
      coinedBy: row.coinedBy === 'user' ? 'user' : 'companion',
      take: TAKES.includes(row.take as Take) ? (row.take as Take) : null,
      uses: uses
        .filter((u) => u.itemId === row.id)
        .map((u) => ({ at: u.at, chunkId: u.chunkId })),
    }));
  }

  async record(
    pair: { userId: string; companionId: string },
    conversationId: string,
    chunkId: string,
    found: PlacedBetween,
  ): Promise<void> {
    if (!found.used.length && !found.added.length && !found.takes.length)
      return;

    await this.db.transaction(async (tx) => {
      const sittings: { itemId: string; at: Date; seq: number | null }[] = [
        ...found.used,
      ];

      for (const added of found.added) {
        const key = keyOf(added.words);
        await tx
          .insert(betweenUs)
          .values({
            userId: pair.userId,
            companionId: pair.companionId,
            conversationId,
            kind: added.kind,
            words: added.words,
            key,
            about: added.about,
            coinedBy: added.coinedBy,
            take: added.take,
          })
          .onConflictDoNothing();

        const [row] = await tx
          .select({ id: betweenUs.id })
          .from(betweenUs)
          .where(
            and(
              eq(betweenUs.userId, pair.userId),
              eq(betweenUs.companionId, pair.companionId),
              eq(betweenUs.kind, added.kind),
              eq(betweenUs.key, key),
            ),
          )
          .limit(1);
        if (row)
          sittings.push({ itemId: row.id, at: added.at, seq: added.seq });
      }

      if (sittings.length) {
        await tx
          .insert(betweenUsUses)
          .values(
            sittings.map((s) => ({
              itemId: s.itemId,
              chunkId,
              at: s.at,
              seq: s.seq,
            })),
          )
          .onConflictDoNothing();
      }

      for (const { itemId, take } of found.takes) {
        await tx
          .update(betweenUs)
          .set({ take })
          .where(
            and(
              eq(betweenUs.id, itemId),

              eq(betweenUs.userId, pair.userId),
              eq(betweenUs.companionId, pair.companionId),
              eq(betweenUs.kind, 'name_for_companion'),
            ),
          );
      }
    });
  }
}
