import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gt, inArray } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../../db/schema';
import {
  companionConcerns,
  companions,
  concernEvents,
} from '../../../db/schema';
import { asRecord, extractJson } from '../../common/untrusted';
import { DB_TOKEN } from '../../database/database.tokens';
import { currentAt } from '../../life/life';
import { toProposedChange } from '../../life/life.propose';
import { LifeRepository } from '../../life/life.repository';
import { LlmService } from '../../llm/llm.service';
import {
  buildConcernOutcomePrompt,
  ConcernOutcome,
  OUTCOME_WINDOW_MS,
} from '../concern-outcome';
import { ArcProposalGenerator } from './arc-proposal.generator';

@Injectable()
export class ConcernOutcomeGenerator {
  private readonly logger = new Logger(ConcernOutcomeGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private llm: LlmService,
    private life: LifeRepository,
    private arcs: ArcProposalGenerator,
  ) {}

  async sweep(
    pair?: { userId: string; companionId: string },
    now = new Date(),
  ): Promise<number> {
    const since = new Date(now.getTime() - OUTCOME_WINDOW_MS);
    const ended = await this.db
      .select({
        id: companionConcerns.id,
        userId: companionConcerns.userId,
        companionId: companionConcerns.companionId,
        description: companionConcerns.description,
        status: companionConcerns.status,
        endedAt: companionConcerns.lastChangedAt,
        name: companions.name,
      })
      .from(companionConcerns)
      .innerJoin(companions, eq(companions.id, companionConcerns.companionId))
      .where(
        and(
          inArray(companionConcerns.status, ['achieved', 'failed']),
          gt(companionConcerns.lastChangedAt, since),
          ...(pair
            ? [
                eq(companionConcerns.userId, pair.userId),
                eq(companionConcerns.companionId, pair.companionId),
              ]
            : []),
        ),
      );

    let changed = 0;
    for (const concern of ended) {
      try {
        if (await this.follow(concern)) changed += 1;
      } catch (err) {
        this.logger.warn(
          `Concern ${concern.id} outcome could not be followed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
    return changed;
  }

  private async follow(concern: {
    id: string;
    userId: string;
    companionId: string;
    description: string;
    status: string;
    endedAt: Date | null;
    name: string;
  }): Promise<boolean> {
    const outcome = concern.status as ConcernOutcome;
    const dedupeKey = `concern:${concern.id}:${outcome}`;

    const life = await this.life.load(concern.userId, concern.companionId);

    if (life.applied.some((a) => a.key === dedupeKey)) return false;

    const [last] = await this.db
      .select({ description: concernEvents.description })
      .from(concernEvents)
      .where(eq(concernEvents.concernId, concern.id))
      .orderBy(desc(concernEvents.createdAt))
      .limit(1);

    const shown = currentAt(life, new Date());
    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: buildConcernOutcomePrompt({
            name: concern.name,
            concern: concern.description,
            outcome,
            how: last?.description ?? null,
            life: shown,
          }),
        },
      ],
      {
        temperature: 0.3,
        max_tokens: 3000,
        profile: 'appraisal' as const,
        structured: true,
      },
    );

    const record = asRecord(extractJson(raw, 'object'));
    if (record?.lifeChanged !== true) return false;
    const change = toProposedChange(record.lifeChange, shown.length);
    if (!change) return false;

    return this.arcs.landLifeChange(
      concern.userId,
      concern.companionId,
      change,
      life,
      shown,
      {
        source: 'event',
        sourceId: concern.id,
        dedupeKey,
        label: `Concern ${concern.id} (${outcome})`,

        happenedAt: concern.endedAt,
      },
    );
  }
}
