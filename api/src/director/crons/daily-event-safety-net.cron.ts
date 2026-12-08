import { Injectable, Logger, Inject } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB_TOKEN } from '../../database/database.tokens';
import * as schema from '../../../db/schema';
import { conversations, scheduleProfiles } from '../../../db/schema';
import { spokeSince } from '../../database/message.repository';
import { DailyEventGenerator } from '../generators/daily-event.generator';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(utc);
dayjs.extend(timezone);

const ACTIVE_WITHIN_MS = 14 * 24 * 60 * 60 * 1000;

@Injectable()
export class DailyEventSafetyNetCron {
  private readonly logger = new Logger(DailyEventSafetyNetCron.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private dailyEventGenerator: DailyEventGenerator,
  ) {}

  @Cron('30 23 * * *')
  async run(): Promise<void> {
    this.logger.log('DailyEventSafetyNetCron: starting');

    const since = new Date(Date.now() - ACTIVE_WITHIN_MS);

    const pairs = await this.db
      .selectDistinct({
        userId: scheduleProfiles.userId,
        companionId: scheduleProfiles.companionId,
        timezone: scheduleProfiles.timezone,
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

    this.logger.log(`DailyEventSafetyNetCron: ${pairs.length} active pair(s)`);

    for (const pair of pairs) {
      const zone = pair.timezone;
      const today = dayjs().tz(zone).format('YYYY-MM-DD');
      const hasEvents = await this.dailyEventGenerator.hasGeneratedToday(
        pair.userId,
        pair.companionId,
        today,
      );
      if (hasEvents) continue;

      await this.dailyEventGenerator
        .generateAndStore(pair.userId, pair.companionId, zone, today)
        .catch((err) =>
          this.logger.error(
            `Safety net failed for ${pair.userId}/${pair.companionId}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }

    this.logger.log('DailyEventSafetyNetCron: complete');
  }
}
