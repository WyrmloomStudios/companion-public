import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companionClaims } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { ExtractedClaim } from './memory.service';
import { isAViewNotAFact } from './claims';

export interface Claim {
  subject: string;
  claim: string;
}

export interface KnownClaim extends Claim {
  id: string;
}

const MOST_IN_A_PROMPT = 30;

export function standingWhere(
  userId: string,
  companionId: string,
  exceptBatchId?: string,
) {
  return and(
    eq(companionClaims.userId, userId),
    eq(companionClaims.companionId, companionId),

    isNull(companionClaims.supersededAt),

    ...(exceptBatchId
      ? [
          or(
            isNull(companionClaims.batchId),
            ne(companionClaims.batchId, exceptBatchId),
          ),
        ]
      : []),
  );
}

@Injectable()
export class ClaimsRepository {
  private readonly logger = new Logger(ClaimsRepository.name);

  constructor(@Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>) {}

  async forPrompt(userId: string, companionId: string): Promise<KnownClaim[]> {
    return this.standing(userId, companionId);
  }

  async forPromptInGroup(
    userId: string,
    companionId: string,
    groupId: string,
  ): Promise<KnownClaim[]> {
    return this.standing(userId, companionId, undefined, groupId);
  }

  async knownFor(
    userId: string,
    companionId: string,
    batchId: string,
  ): Promise<KnownClaim[]> {
    return this.standing(userId, companionId, batchId);
  }

  private async standing(
    userId: string,
    companionId: string,
    exceptBatchId?: string,

    groupId?: string,
  ): Promise<KnownClaim[]> {
    const standing = await this.db
      .select({
        id: companionClaims.id,
        subject: companionClaims.subject,
        claim: companionClaims.claim,
      })
      .from(companionClaims)
      .where(
        groupId
          ? and(
              standingWhere(userId, companionId, exceptBatchId),
              eq(companionClaims.groupId, groupId),
            )
          : standingWhere(userId, companionId, exceptBatchId),
      )

      .orderBy(asc(companionClaims.createdAt));

    const admissible = standing.filter((row) => !isAViewNotAFact(row.claim));
    const excluded = standing.length - admissible.length;

    if (excluded > 0) {
      this.logger.warn(
        `${excluded} of ${standing.length} standing claims for ${userId} read as views rather than facts and were not shown. ` +
          'They are still in the table; see isAViewNotAFact.',
      );
    }

    if (admissible.length > MOST_IN_A_PROMPT) {
      this.logger.warn(
        `${admissible.length} standing claims for ${userId}, over the ${MOST_IN_A_PROMPT} that fit. ` +
          'Reconciliation is not keeping up; some will not reach the prompt.',
      );
    }

    return admissible.slice(0, MOST_IN_A_PROMPT);
  }

  async retire(
    userId: string,
    companionId: string,
    ids: readonly string[],
  ): Promise<number> {
    if (ids.length === 0) return 0;

    const retired = await this.db
      .update(companionClaims)
      .set({ supersededAt: new Date() })
      .where(
        and(
          eq(companionClaims.userId, userId),
          eq(companionClaims.companionId, companionId),
          inArray(companionClaims.id, [...ids]),

          isNull(companionClaims.supersededAt),
        ),
      )
      .returning({ id: companionClaims.id });

    if (retired.length) {
      this.logger.log(
        `Retired ${retired.length} claim(s) for ${userId} that the life has moved past`,
      );
    }

    return retired.length;
  }

  async record(
    userId: string,
    companionId: string,
    conversationId: string | null,
    batchId: string,
    claims: readonly ExtractedClaim[],

    known: readonly { id: string }[] = [],

    groupId: string | null = null,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${batchId}))`);

      const had = await tx
        .select({ id: companionClaims.id })
        .from(companionClaims)
        .where(eq(companionClaims.batchId, batchId));

      const worthKeeping = claims.filter((c) => c.verdict !== 'same');

      if (had.length > 0 && worthKeeping.length === 0) {
        this.logger.warn(
          `Batch ${batchId} would remove ${had.length} claim(s) and write none back ` +
            `for ${userId}. Extraction returned ${claims.length} claim(s), all already known. ` +
            'Keeping what it held rather than erasing it.',
        );
        return;
      }

      await tx
        .delete(companionClaims)
        .where(eq(companionClaims.batchId, batchId));

      const retire = claims
        .filter((c) => c.verdict === 'corrects')
        .map((c) => known[(c.correctsIndex ?? 0) - 1]?.id)
        .filter((id): id is string => typeof id === 'string');

      if (retire.length) {
        await tx
          .update(companionClaims)
          .set({ supersededAt: new Date() })
          .where(inArray(companionClaims.id, retire));
      }

      if (worthKeeping.length === 0) return;

      await tx.insert(companionClaims).values(
        worthKeeping.map((c) => ({
          userId,
          companionId,
          conversationId,
          groupId,
          batchId,
          subject: c.subject.slice(0, 64),
          claim: c.claim.slice(0, 400),
        })),
      );
    });
  }
}
