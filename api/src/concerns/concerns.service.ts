import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, ne, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionConcerns, concernEvents } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { ConcernView } from '../prompt/prompt.blocks';
import { ConcernEventKind } from './concern.engine';
import { seedsFor } from './concern.seeds';

export type ConcernRow = typeof companionConcerns.$inferSelect;
export type ConcernEventRow = typeof concernEvents.$inferSelect;

export type Executor =
  | NodePgDatabase<typeof schema>
  | Parameters<Parameters<NodePgDatabase<typeof schema>['transaction']>[0]>[0];

const LIVE = ['open', 'progressing', 'blocked'] as const;

const ENDED = ['achieved', 'failed'] as const;
const STILL_RAW_HOURS = 48;

const MAX_IN_PROMPT = 3;

const MAX_EVENTS_PER_TURN = 50;

@Injectable()
export class ConcernsService {
  private readonly logger = new Logger(ConcernsService.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async forPrompt(userId: string, companionId: string): Promise<ConcernView[]> {
    const rawSince = new Date(Date.now() - STILL_RAW_HOURS * 60 * 60 * 1000);

    const rows = await this.db
      .select()
      .from(companionConcerns)
      .where(
        and(
          eq(companionConcerns.userId, userId),
          eq(companionConcerns.companionId, companionId),
          or(
            inArray(companionConcerns.status, [...LIVE]),

            and(
              inArray(companionConcerns.status, [...ENDED]),
              gte(companionConcerns.lastChangedAt, rawSince),
            ),
          ),
        ),
      )
      .orderBy(desc(companionConcerns.weight))
      .limit(MAX_IN_PROMPT);

    if (rows.length === 0) return [];

    const lately = await this.latestEvents(rows.map((row) => row.id));
    const now = Date.now();

    return rows.map((row) => ({
      description: row.description,
      status: row.status,
      disclosure: row.disclosure,
      desiredOutcome: row.desiredOutcome,
      nextAction: row.nextAction,
      obstacle: row.obstacle,
      stakes: row.stakes,

      overdue: row.dueAt !== null && row.dueAt.getTime() < now,
      unmentioned: row.lastMentionedAt === null,
      lately: lately.get(row.id) ?? null,
      justEnded: (ENDED as readonly string[]).includes(row.status),
    }));
  }

  private async latestEvents(
    concernIds: string[],
  ): Promise<Map<string, string>> {
    if (concernIds.length === 0) return new Map();

    const rows = await this.db
      .select({
        concernId: concernEvents.concernId,
        description: concernEvents.description,
        occurredAt: concernEvents.occurredAt,
      })
      .from(concernEvents)
      .where(inArray(concernEvents.concernId, concernIds))
      .orderBy(desc(concernEvents.occurredAt));

    const latest = new Map<string, string>();

    for (const row of rows) {
      if (!latest.has(row.concernId))
        latest.set(row.concernId, row.description);
    }

    return latest;
  }

  async live(userId: string, companionId: string): Promise<ConcernRow[]> {
    return this.db
      .select()
      .from(companionConcerns)
      .where(
        and(
          eq(companionConcerns.userId, userId),
          eq(companionConcerns.companionId, companionId),
          inArray(companionConcerns.status, [...LIVE]),
        ),
      )
      .orderBy(desc(companionConcerns.weight));
  }

  async mentionable(
    userId: string,
    companionId: string,
  ): Promise<{ id: string; description: string }[]> {
    return this.db
      .select({
        id: companionConcerns.id,
        description: companionConcerns.description,
      })
      .from(companionConcerns)
      .where(
        and(
          eq(companionConcerns.userId, userId),
          eq(companionConcerns.companionId, companionId),
          inArray(companionConcerns.status, [...LIVE]),
        ),
      );
  }

  async create(concern: {
    userId: string;
    companionId: string;
    kind: (typeof companionConcerns.$inferInsert)['kind'];
    description: string;
    weight?: number;
    disclosure?: (typeof companionConcerns.$inferInsert)['disclosure'];
    desiredOutcome?: string;
    nextAction?: string;
    obstacle?: string;
    stakes?: string;
    fulfilmentCondition?: string;
    promisedInMessageId?: string;
    dueAt?: Date;
  }): Promise<string> {
    const [row] = await this.db
      .insert(companionConcerns)
      .values({
        ...concern,
        weight: concern.weight ?? 5,

        lastChangedAt: new Date(),
      })
      .returning({ id: companionConcerns.id });

    return row.id;
  }

  async ensureSeeded(
    userId: string,
    companionId: string,
    companionName: string | null,
  ): Promise<void> {
    const seeds = seedsFor(companionName);
    if (seeds.length === 0) return;

    try {
      const [existing] = await this.db
        .select({ id: companionConcerns.id })
        .from(companionConcerns)
        .where(
          and(
            eq(companionConcerns.userId, userId),
            eq(companionConcerns.companionId, companionId),
          ),
        )
        .limit(1);

      if (existing) return;

      await this.db.insert(companionConcerns).values(
        seeds.map((seed) => ({
          ...seed,
          userId,
          companionId,
          lastChangedAt: new Date(),
        })),
      );

      this.logger.log(
        `Seeded ${seeds.length} concerns for ${companionName} / ${userId}`,
      );
    } catch (err) {
      this.logger.warn(
        `Could not seed concerns for ${userId}/${companionId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  async unfelt(
    userId: string,
    companionId: string,
  ): Promise<{ event: ConcernEventRow; concern: ConcernRow }[]> {
    const rows = await this.db
      .select({ event: concernEvents, concern: companionConcerns })
      .from(concernEvents)
      .innerJoin(
        companionConcerns,
        eq(companionConcerns.id, concernEvents.concernId),
      )
      .where(
        and(
          isNull(concernEvents.appliedToEmotionAt),
          eq(companionConcerns.userId, userId),
          eq(companionConcerns.companionId, companionId),
        ),
      )
      .orderBy(asc(concernEvents.occurredAt))
      .limit(MAX_EVENTS_PER_TURN);

    return rows;
  }

  async markFelt(eventIds: string[], on: Executor = this.db): Promise<void> {
    if (eventIds.length === 0) return;

    await on
      .update(concernEvents)
      .set({ appliedToEmotionAt: new Date() })
      .where(inArray(concernEvents.id, eventIds));
  }

  async recordEvent(
    concernId: string,
    kind: ConcernEventKind,
    description: string,
    statusAfter?: (typeof companionConcerns.$inferSelect)['status'],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.insert(concernEvents).values({ concernId, kind, description });

      await tx
        .update(companionConcerns)
        .set({
          lastChangedAt: new Date(),
          updatedAt: new Date(),
          ...(statusAfter ? { status: statusAfter } : {}),
        })
        .where(eq(companionConcerns.id, concernId));
    });
  }

  async markMentioned(concernIds: string[]): Promise<void> {
    if (concernIds.length === 0) return;

    await this.db
      .update(companionConcerns)
      .set({ lastMentionedAt: new Date() })
      .where(
        and(
          inArray(companionConcerns.id, concernIds),
          ne(companionConcerns.status, 'abandoned'),
        ),
      );
  }
}
