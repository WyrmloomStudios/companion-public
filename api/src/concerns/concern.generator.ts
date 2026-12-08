import { circumstancesOf, Persona } from '../companions/companion-persona';
import { currentAt } from '../life/life';
import { LifeRepository } from '../life/life.repository';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import dayjs from 'dayjs';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  companionConcerns,
  companions,
  conversations,
  dailyEvents,
} from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { LlmService } from '../llm/llm.service';
import { extractJson } from '../common/untrusted';
import { ConcernsService } from './concerns.service';
import { buildConcernPrompt, toGeneratedConcern } from './concern.generate';

const FLOOR = 2;

const RECENT_DAYS = 7;
const MAX_EVENTS = 12;

const LIVE = ['open', 'progressing', 'blocked'] as const;

@Injectable()
export class ConcernGenerator {
  private readonly logger = new Logger(ConcernGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private llm: LlmService,
    private concerns: ConcernsService,
    private life: LifeRepository,
  ) {}

  async sweep(only?: { userId: string; companionId: string }): Promise<number> {
    const pairs = only
      ? (
          await this.db
            .select({
              companionName: companions.name,
              persona: companions.whoIs,
              personaParts: companions.persona,
              gender: companions.gender,
              pronouns: companions.pronouns,
            })
            .from(companions)
            .where(eq(companions.id, only.companionId))
        ).map((row) => ({ ...row, ...only }))
      : await this.db
          .select({
            userId: conversations.userId,
            companionId: conversations.companionId,
            companionName: companions.name,
            persona: companions.whoIs,
            personaParts: companions.persona,
            gender: companions.gender,
            pronouns: companions.pronouns,
          })
          .from(conversations)
          .innerJoin(companions, eq(companions.id, conversations.companionId));

    let added = 0;

    for (const pair of pairs) {
      try {
        if (await this.topUp(pair)) added += 1;
      } catch (err) {
        this.logger.error(
          `Concern generation failed for ${pair.userId}/${pair.companionId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return added;
  }

  private async topUp(pair: {
    userId: string;
    companionId: string;
    companionName: string | null;
    persona: string | null;
    personaParts?: Persona | null;
    gender?: string | null;
    pronouns?: string | null;
  }): Promise<boolean> {
    const { userId, companionId, companionName } = pair;

    const living = await this.life
      .ensureSeeded(userId, companionId, pair.personaParts?.life ?? [])
      .catch(() => null);

    const persona = circumstancesOf({
      name: companionName ?? '',
      whoIs: pair.persona ?? '',
      persona: pair.personaParts ?? null,
      gender: pair.gender,
      pronouns: pair.pronouns,
      life: living
        ? currentAt(living, new Date()).map((f) => f.detail)
        : undefined,
    });

    const live = await this.db
      .select({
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

    if (live.length >= FLOOR) return false;

    const recent = await this.recentLife(userId, companionId);

    if (recent.length === 0) {
      this.logger.debug(
        `No recent life for ${companionName ?? companionId}; not inventing a concern`,
      );
      return false;
    }

    const raw = await this.llm.chat(
      buildConcernPrompt({
        companionName: companionName ?? 'the companion',
        persona: persona || 'an ordinary person with an ordinary life',
        existing: live.map((c) => c.description),
        recentEvents: recent,
      }),
      [],
      {
        max_tokens: 500,
        temperature: 0.9,

        profile: 'appraisal',
        structured: true,
      },
    );

    const proposal = toGeneratedConcern(
      extractJson(raw, 'object'),
      companionName ?? undefined,
    );

    if (!proposal) {
      this.logger.debug(
        `Discarded concern proposal for ${companionName ?? companionId}`,
      );
      return false;
    }

    await this.concerns.create({ ...proposal, userId, companionId });

    this.logger.log(
      `${companionName ?? companionId} now also wants: ${proposal.description}`,
    );

    return true;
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
