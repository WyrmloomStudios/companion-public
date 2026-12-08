import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { conversations, scheduleProfiles } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { spokeSince } from '../database/message.repository';
import { CuriosityService } from './curiosity.service';

const ACTIVE_WITHIN_MS = 14 * 24 * 60 * 60 * 1000;

@Injectable()
export class CuriosityCron {
  private readonly logger = new Logger(CuriosityCron.name);

  private running = false;

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private curiosity: CuriosityService,
  ) {}

  @Cron('15 4 * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous sweep still running; skipping this tick');
      return;
    }

    this.running = true;
    try {
      await this.sweep();
    } catch (err) {
      this.logger.error(
        `Curiosity sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async sweep(): Promise<void> {
    const since = new Date(Date.now() - ACTIVE_WITHIN_MS);

    const pairs = await this.db
      .selectDistinct({
        userId: scheduleProfiles.userId,
        companionId: scheduleProfiles.companionId,
      })
      .from(scheduleProfiles)
      .innerJoin(
        conversations,
        and(
          eq(conversations.userId, scheduleProfiles.userId),
          eq(conversations.companionId, scheduleProfiles.companionId),
        ),
      )
      .where(spokeSince(since));

    this.logger.log(`CuriosityCron: ${pairs.length} active pair(s)`);

    for (const pair of pairs) {
      await this.curiosity
        .tick(pair.userId, pair.companionId)
        .catch((err: unknown) =>
          this.logger.warn(
            `Curiosity tick failed for ${pair.userId}/${pair.companionId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
        );
    }
  }
}
