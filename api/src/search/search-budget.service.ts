import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, gte, lte, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionSearches } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import {
  Ceilings,
  ceilingsFrom,
  decide,
  Decision,
  SearchKind,
  windowStart,
} from './search-budget';

export type Reservation = string;

@Injectable()
export class SearchBudgetService {
  private readonly logger = new Logger(SearchBudgetService.name);

  private readonly ceilings: Ceilings;

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    config: ConfigService,
  ) {
    this.ceilings = ceilingsFrom(
      (key) => config.get<string>(key),
      (message) => this.logger.warn(message),
    );

    this.logger.log(
      `Search ceilings — asked: ${this.ceilings.asked.most}/day, ` +
        `curious: ${this.ceilings.curious.most}/week, ` +
        `sharing: ${this.ceilings.sharing.most}/week, ` +
        `everyone: ${this.ceilings.everyone.most}/day`,
    );
  }

  async reserve(args: {
    userId: string;
    companionId: string;
    kind: SearchKind;
    tool: string;
    query: string;
  }): Promise<Reservation | null> {
    const { userId, companionId, kind, tool, query } = args;
    const now = Date.now();

    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext(${userId}), hashtext(${companionId}))`,
        );

        const [pair, everyone] = await Promise.all([
          this.usage(tx, new Date(windowStart(kind, now, this.ceilings)), {
            userId,
            companionId,
            kind,
          }),
          this.usage(
            tx,
            new Date(windowStart('everyone', now, this.ceilings)),
            null,
          ),
        ]);

        const verdict: Decision = decide({
          kind,
          now,
          pair,
          everyone,
          ceilings: this.ceilings,
        });

        if (!verdict.ok) {
          this.logger.warn(
            `Search refused for ${userId}/${companionId} (${kind}, ${tool}): ` +
              `${verdict.reason} ceiling reached, room in ${Math.round(
                verdict.retryAfterMs / 60_000,
              )} min`,
          );
          return null;
        }

        const [row] = await tx
          .insert(companionSearches)
          .values({ userId, companionId, kind, tool, query })
          .returning({ id: companionSearches.id });

        return row.id;
      });
    } catch (err) {
      this.logger.error(
        `Could not reserve a search for ${userId}/${companionId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  async settle(
    reservation: Reservation,
    outcome: 'done' | 'failed',
    results?: number,
  ): Promise<void> {
    try {
      await this.db
        .update(companionSearches)
        .set({ outcome, results: results ?? null, settledAt: new Date() })
        .where(eq(companionSearches.id, reservation));
    } catch (err) {
      this.logger.warn(
        `Could not settle search ${reservation}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async usage(
    tx: NodePgDatabase<typeof schema>,
    since: Date,
    scope: { userId: string; companionId: string; kind: SearchKind } | null,
  ): Promise<{ used: number; oldestAt: number | null }> {
    const where = scope
      ? and(
          eq(companionSearches.userId, scope.userId),
          eq(companionSearches.companionId, scope.companionId),
          eq(companionSearches.kind, scope.kind),
          gte(companionSearches.reservedAt, since),
        )
      : gte(companionSearches.reservedAt, since);

    const [row] = await tx
      .select({
        used: sql<number>`count(*)::int`,
        oldest: sql<Date | null>`min(${companionSearches.reservedAt})`,
      })
      .from(companionSearches)
      .where(where);

    return {
      used: row?.used ?? 0,
      oldestAt: row?.oldest ? new Date(row.oldest).getTime() : null,
    };
  }

  async queriesIn(
    userId: string,
    companionId: string,
    from: Date,
    to: Date,
  ): Promise<string[]> {
    const rows = await this.db
      .select({ query: companionSearches.query })
      .from(companionSearches)
      .where(
        and(
          eq(companionSearches.userId, userId),
          eq(companionSearches.companionId, companionId),
          eq(companionSearches.outcome, 'done'),
          gte(companionSearches.reservedAt, from),
          lte(companionSearches.reservedAt, to),
        ),
      )
      .orderBy(asc(companionSearches.reservedAt));

    return rows.map((r) => r.query);
  }

  async spentLately(
    userId: string,
    companionId: string,
    kind: SearchKind,
  ): Promise<number> {
    const since = new Date(windowStart(kind, Date.now(), this.ceilings));

    const rows = await this.db
      .select({ id: companionSearches.id })
      .from(companionSearches)
      .where(
        and(
          eq(companionSearches.userId, userId),
          eq(companionSearches.companionId, companionId),
          eq(companionSearches.kind, kind),
          gte(companionSearches.reservedAt, since),
        ),
      )
      .orderBy(asc(companionSearches.reservedAt));

    return rows.length;
  }
}
