import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte } from 'drizzle-orm';
import dayjs from 'dayjs';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companions, conversations, dailyEvents } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { LlmService } from '../llm/llm.service';
import { extractJson } from '../common/untrusted';
import { ConcernsService } from './concerns.service';
import { buildProgressPrompt, toMovement } from './concern.progress';

const RECENT_DAYS = 4;
const MAX_EVENTS = 12;

@Injectable()
export class ConcernProgressGenerator {
  private readonly logger = new Logger(ConcernProgressGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private llm: LlmService,
    private concerns: ConcernsService,
  ) {}

  async sweep(only?: { userId: string; companionId: string }): Promise<number> {
    const pairs = only
      ? (
          await this.db
            .select({
              companionName: companions.name,
            })
            .from(companions)
            .where(eq(companions.id, only.companionId))
        ).map((row) => ({ ...row, ...only }))
      : await this.db
          .select({
            userId: conversations.userId,
            companionId: conversations.companionId,
            companionName: companions.name,
          })
          .from(conversations)
          .innerJoin(companions, eq(companions.id, conversations.companionId));

    let moved = 0;

    for (const pair of pairs) {
      try {
        moved += await this.movePair(pair);
      } catch (err) {
        this.logger.error(
          `Concern progress failed for ${pair.userId}/${pair.companionId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return moved;
  }

  private async movePair(pair: {
    userId: string;
    companionId: string;
    companionName: string | null;
  }): Promise<number> {
    const { userId, companionId, companionName } = pair;

    const live = await this.concerns.live(userId, companionId);
    if (live.length === 0) return 0;

    const recent = await this.recentLife(userId, companionId);

    if (recent.length === 0) return 0;

    let moved = 0;

    for (const concern of live) {
      const raw = await this.llm.chat(
        buildProgressPrompt({
          companionName: companionName ?? 'the companion',
          concern: concern.description,
          status: concern.status,
          obstacle: concern.obstacle,
          recentEvents: recent,
        }),
        [],

        {
          max_tokens: 300,
          temperature: 0.4,

          profile: 'appraisal' as const,
          structured: true,
        },
      );

      const movement = toMovement(
        extractJson(raw, 'object'),
        companionName ?? undefined,
      );

      if (!movement) continue;

      await this.concerns.recordEvent(
        concern.id,
        movement.kind,
        movement.description,
        movement.statusAfter ?? undefined,
      );

      moved += 1;
      this.logger.log(
        `${companionName ?? companionId}: ${movement.kind} on "${concern.description}"`,
      );
    }

    return moved;
  }

  private async recentLife(
    userId: string,
    companionId: string,
  ): Promise<string[]> {
    const since = dayjs().subtract(RECENT_DAYS, 'day').format('YYYY-MM-DD');

    const rows = await this.db
      .select({ activity: dailyEvents.activity })
      .from(dailyEvents)
      .where(
        and(
          eq(dailyEvents.userId, userId),
          eq(dailyEvents.companionId, companionId),
          gte(dailyEvents.date, since),
        ),
      )
      .orderBy(desc(dailyEvents.date))
      .limit(MAX_EVENTS);

    return rows.map((row) => row.activity);
  }
}
