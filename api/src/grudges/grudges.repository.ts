import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  like,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionGrudges } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import {
  COUNT_WINDOW_MS,
  Grudge,
  GRUDGE_KINDS,
  GrudgeChange,
  GrudgeKind,
  Incident,
} from './grudges';

export type GrudgeTx = Parameters<
  Parameters<NodePgDatabase<typeof schema>['transaction']>[0]
>[0];

export const MOST_KEPT = 50;

const MOST_READ = 20;

export interface LetDown {
  sourceKey: string;
  cause: string;

  openedAt: Date;

  apologisedIn: string | null;
}

@Injectable()
export class GrudgesRepository {
  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async unsettled(userId: string, companionId: string): Promise<Grudge[]> {
    const rows = await this.db
      .select()
      .from(companionGrudges)
      .where(
        and(
          eq(companionGrudges.userId, userId),
          eq(companionGrudges.companionId, companionId),
          isNull(companionGrudges.settledAt),
        ),
      )
      .orderBy(desc(companionGrudges.openedAt))
      .limit(MOST_READ);
    return rows.map((row) => ({
      id: row.id,
      kind: GRUDGE_KINDS.includes(row.kind as GrudgeKind)
        ? (row.kind as GrudgeKind)
        : 'cruel',
      cause: row.cause,
      openedAt: row.openedAt,
      settledAt: row.settledAt,
      shownAt: row.shownAt,
    }));
  }

  async history(
    userId: string,
    companionId: string,
    now: Date,
  ): Promise<{ incidents: Incident[]; complete: boolean }> {
    const [{ total }] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(companionGrudges)
      .where(
        and(
          eq(companionGrudges.userId, userId),
          eq(companionGrudges.companionId, companionId),
        ),
      );
    const rows = await this.db
      .select({
        id: companionGrudges.id,
        kind: companionGrudges.kind,
        openedAt: companionGrudges.openedAt,
      })
      .from(companionGrudges)
      .where(
        and(
          eq(companionGrudges.userId, userId),
          eq(companionGrudges.companionId, companionId),
          gt(
            companionGrudges.openedAt,
            new Date(now.getTime() - 2 * COUNT_WINDOW_MS),
          ),
          or(
            isNull(companionGrudges.settledBy),
            ne(companionGrudges.settledBy, 'corrected'),
          ),
        ),
      );
    return {
      incidents: rows.map((row) => ({
        id: row.id,
        kind: GRUDGE_KINDS.includes(row.kind as GrudgeKind)
          ? (row.kind as GrudgeKind)
          : 'cruel',
        openedAt: row.openedAt,
      })),
      complete: Number(total) < MOST_KEPT,
    };
  }

  async spent(
    userId: string,
    companionId: string,
    sourceKey: string,
  ): Promise<{ opened: boolean; settled: boolean }> {
    const explained = sourceKey.startsWith('message:')
      ? `explained:${sourceKey.slice('message:'.length)}`
      : null;
    const rows = await this.db
      .select({
        sourceKey: companionGrudges.sourceKey,
        settledSource: companionGrudges.settledSource,
      })
      .from(companionGrudges)
      .where(
        and(
          eq(companionGrudges.userId, userId),
          eq(companionGrudges.companionId, companionId),
          or(
            eq(companionGrudges.sourceKey, sourceKey),
            eq(companionGrudges.settledSource, sourceKey),
            ...(explained
              ? [eq(companionGrudges.settledSource, explained)]
              : []),
          ),
        ),
      );
    return {
      opened: rows.some((r) => r.sourceKey === sourceKey),
      settled: rows.some(
        (r) => r.settledSource === sourceKey || r.settledSource === explained,
      ),
    };
  }

  private async bound(
    tx: GrudgeTx,
    pair: { userId: string; companionId: string },
  ): Promise<void> {
    const kept = await tx
      .select({ id: companionGrudges.id })
      .from(companionGrudges)
      .where(
        and(
          eq(companionGrudges.userId, pair.userId),
          eq(companionGrudges.companionId, pair.companionId),
        ),
      )
      .orderBy(desc(companionGrudges.openedAt))
      .limit(MOST_KEPT);
    await tx.delete(companionGrudges).where(
      and(
        eq(companionGrudges.userId, pair.userId),
        eq(companionGrudges.companionId, pair.companionId),
        notInArray(
          companionGrudges.id,
          kept.map((k) => k.id),
        ),
      ),
    );
  }

  async record(
    tx: GrudgeTx,
    pair: { userId: string; companionId: string },
    change: GrudgeChange,
    now: Date,
  ): Promise<void> {
    if (change.open) {
      await tx
        .insert(companionGrudges)
        .values({
          userId: pair.userId,
          companionId: pair.companionId,
          kind: change.open.kind,
          cause: change.open.cause,
          sourceKey: change.open.sourceKey,
          openedAt: now,
        })
        .onConflictDoNothing();
      await this.bound(tx, pair);
    }

    if (change.settle) {
      await tx
        .update(companionGrudges)
        .set({
          settledAt: now,
          settledBy: 'apology',
          settledSource: change.settle.sourceKey,
        })
        .where(
          and(
            eq(companionGrudges.id, change.settle.id),

            eq(companionGrudges.userId, pair.userId),
            eq(companionGrudges.companionId, pair.companionId),
            isNull(companionGrudges.settledAt),
          ),
        );
    }
  }

  async keepLetDowns(
    tx: GrudgeTx,
    pair: { userId: string; companionId: string },
    expectationId: string,
    current: readonly LetDown[],
    now: Date,
  ): Promise<void> {
    for (const one of current) {
      await tx
        .insert(companionGrudges)
        .values({
          userId: pair.userId,
          companionId: pair.companionId,
          kind: 'let_down',
          cause: one.cause,
          sourceKey: one.sourceKey,
          expectationId,
          openedAt: one.openedAt,
        })
        .onConflictDoNothing();

      if (!one.apologisedIn)
        await tx
          .update(companionGrudges)
          .set({ settledAt: null, settledBy: null, settledSource: null })
          .where(
            and(
              eq(companionGrudges.userId, pair.userId),
              eq(companionGrudges.companionId, pair.companionId),
              eq(companionGrudges.sourceKey, one.sourceKey),
              eq(companionGrudges.settledBy, 'apology'),
              like(companionGrudges.settledSource, 'explained:%'),
            ),
          );

      await tx
        .update(companionGrudges)
        .set({ cause: one.cause })
        .where(
          and(
            eq(companionGrudges.userId, pair.userId),
            eq(companionGrudges.companionId, pair.companionId),
            eq(companionGrudges.sourceKey, one.sourceKey),
            isNull(companionGrudges.settledAt),
            ne(companionGrudges.cause, one.cause),
          ),
        );

      if (one.apologisedIn)
        await tx
          .update(companionGrudges)
          .set({
            settledAt: now,
            settledBy: 'apology',
            settledSource: one.apologisedIn,
          })
          .where(
            and(
              eq(companionGrudges.userId, pair.userId),
              eq(companionGrudges.companionId, pair.companionId),
              eq(companionGrudges.sourceKey, one.sourceKey),
              isNull(companionGrudges.settledAt),
            ),
          );
    }

    const keep = current.map((one) => one.sourceKey);
    await tx
      .update(companionGrudges)
      .set({
        settledAt: sql`coalesce(${companionGrudges.settledAt}, ${now})`,
        settledBy: 'corrected',
      })
      .where(
        and(
          eq(companionGrudges.userId, pair.userId),
          eq(companionGrudges.companionId, pair.companionId),
          eq(companionGrudges.expectationId, expectationId),
          eq(companionGrudges.kind, 'let_down'),
          or(
            isNull(companionGrudges.settledBy),
            ne(companionGrudges.settledBy, 'corrected'),
          ),
          ...(keep.length
            ? [notInArray(companionGrudges.sourceKey, keep)]
            : []),
        ),
      );

    if (current.length) await this.bound(tx, pair);
  }

  async markShown(
    userId: string,
    companionId: string,
    ids: readonly string[],
    at: Date,
  ): Promise<void> {
    const rows = ids.filter((id) => !id.startsWith('draft:'));
    const drafted = ids
      .filter((id) => id.startsWith('draft:'))
      .map((id) => id.slice('draft:'.length));
    const pair = and(
      eq(companionGrudges.userId, userId),
      eq(companionGrudges.companionId, companionId),
    );
    if (rows.length)
      await this.db
        .update(companionGrudges)
        .set({ shownAt: at })
        .where(and(pair, inArray(companionGrudges.id, rows)));
    if (drafted.length)
      await this.db
        .update(companionGrudges)
        .set({ shownAt: at })
        .where(and(pair, inArray(companionGrudges.sourceKey, drafted)));
  }
}
