import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionKnowledge } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import {
  chooseForPrompt,
  expiresAt,
  Learned,
  LearnedFrom,
  MOST_FROM_LOOKUPS,
  MOST_IN_A_PROMPT,
  SOURCES,
} from './knowledge';

export interface KnownThing {
  id: string;
  subject: string;
  fact: string;
  source: LearnedFrom;
}

const PER_SOURCE = MOST_IN_A_PROMPT + MOST_FROM_LOOKUPS;

const notStale = () =>
  or(
    isNull(companionKnowledge.expiresAt),
    gt(companionKnowledge.expiresAt, new Date()),
  );

@Injectable()
export class KnowledgeRepository {
  private readonly logger = new Logger(KnowledgeRepository.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async forPrompt(userId: string, companionId: string): Promise<KnownThing[]> {
    return chooseForPrompt(await this.candidates(userId, companionId));
  }

  private async candidates(
    userId: string,
    companionId: string,
    exceptBatchId?: string,
  ): Promise<KnownThing[]> {
    const perSource = await Promise.all(
      SOURCES.map((source) =>
        this.db
          .select({
            id: companionKnowledge.id,
            subject: companionKnowledge.subject,
            fact: companionKnowledge.fact,
            source: companionKnowledge.source,
            createdAt: companionKnowledge.createdAt,
          })
          .from(companionKnowledge)
          .where(
            and(
              eq(companionKnowledge.userId, userId),
              eq(companionKnowledge.companionId, companionId),
              eq(companionKnowledge.source, source),
              isNull(companionKnowledge.supersededAt),
              notStale(),
              exceptBatchId
                ? ne(companionKnowledge.batchId, exceptBatchId)
                : undefined,
            ),
          )
          .orderBy(desc(companionKnowledge.createdAt))
          .limit(PER_SOURCE),
      ),
    );

    return perSource
      .flat()
      .sort(
        (a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
      )
      .map(({ id, subject, fact, source }) => ({ id, subject, fact, source }));
  }

  async knownFor(
    userId: string,
    companionId: string,
    exceptBatchId: string,
  ): Promise<KnownThing[]> {
    return chooseForPrompt(
      await this.candidates(userId, companionId, exceptBatchId),
    );
  }

  async record(
    userId: string,
    companionId: string,
    conversationId: string | null,
    batchId: string,
    learned: readonly Learned[],

    learnedAt: Date = new Date(),

    supersedes: readonly string[] = [],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(companionKnowledge)
        .where(eq(companionKnowledge.batchId, batchId));

      if (supersedes.length > 0) {
        await tx
          .update(companionKnowledge)
          .set({ supersededAt: learnedAt })
          .where(
            and(
              eq(companionKnowledge.userId, userId),
              eq(companionKnowledge.companionId, companionId),
              inArray(companionKnowledge.id, [...supersedes]),
              isNull(companionKnowledge.supersededAt),
            ),
          );
      }

      if (learned.length === 0) return;

      await tx.insert(companionKnowledge).values(
        learned.map((l) => ({
          userId,
          companionId,
          conversationId,
          batchId,
          subject: l.subject,
          fact: l.fact,
          source: l.source,

          expiresAt: expiresAt(l.shelf, learnedAt.getTime()),
        })),
      );
    });
  }

  async supersede(
    userId: string,
    companionId: string,
    ids: readonly string[],
  ): Promise<number> {
    if (ids.length === 0) return 0;

    const done = await this.db
      .update(companionKnowledge)
      .set({ supersededAt: new Date() })
      .where(
        and(
          eq(companionKnowledge.userId, userId),
          eq(companionKnowledge.companionId, companionId),

          inArray(companionKnowledge.id, [...ids]),
          isNull(companionKnowledge.supersededAt),
        ),
      )
      .returning({ id: companionKnowledge.id });

    return done.length;
  }
}
