import { Injectable, Logger, Inject, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, isNotNull, or } from 'drizzle-orm';
import { DB_TOKEN } from '../../database/database.tokens';
import * as schema from '../../../db/schema';
import {
  appointmentConstraints,
  scheduleProfiles,
  scheduleTimeBlocks,
  shiftConstraints,
} from '../../../db/schema';
import { WEEKLY_REDRAW } from '../../schedule/schedule.time';
import { WeeklyScheduleGenerator } from '../generators/weekly-schedule.generator';
import { WeekSeeder } from '../week-seeder';

@Injectable()
export class WeeklyScheduleCron implements OnModuleInit {
  private readonly logger = new Logger(WeeklyScheduleCron.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private weeklySchedule: WeeklyScheduleGenerator,
    private weeks: WeekSeeder,
  ) {}

  @Cron(`0 ${WEEKLY_REDRAW.hour} * * ${WEEKLY_REDRAW.weekday}`)
  async run(): Promise<void> {
    this.logger.log('WeeklyScheduleCron: starting');
    await this.generateForAllPairs();
    this.logger.log('WeeklyScheduleCron: complete');
  }

  onModuleInit(): void {
    void this.startup().catch((err: unknown) =>
      this.logger.error(
        `Startup schedule pass failed: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  private async startup(): Promise<void> {
    await this.weeks.backfill();

    const constrained = await this.db
      .selectDistinct({
        id: scheduleProfiles.id,
        userId: scheduleProfiles.userId,
        companionId: scheduleProfiles.companionId,
      })
      .from(scheduleProfiles)
      .leftJoin(
        shiftConstraints,
        eq(shiftConstraints.profileId, scheduleProfiles.id),
      )
      .leftJoin(
        appointmentConstraints,
        eq(appointmentConstraints.profileId, scheduleProfiles.id),
      )
      .where(
        or(
          isNotNull(shiftConstraints.id),
          isNotNull(appointmentConstraints.id),
        ),
      );

    for (const profile of constrained) {
      const existing = await this.db
        .select({ id: scheduleTimeBlocks.id })
        .from(scheduleTimeBlocks)
        .where(
          and(
            eq(scheduleTimeBlocks.profileId, profile.id),
            eq(scheduleTimeBlocks.isDynamic, true),
          ),
        )
        .limit(1);

      if (existing.length > 0) continue;

      await this.weeklySchedule
        .generateForPair(profile.userId, profile.companionId)
        .catch((err) =>
          this.logger.error(
            `Startup schedule failed for ${profile.userId}/${profile.companionId}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }
  }

  private async generateForAllPairs(): Promise<void> {
    const profiles = await this.db
      .select({
        userId: scheduleProfiles.userId,
        companionId: scheduleProfiles.companionId,
      })
      .from(scheduleProfiles);

    for (const profile of profiles) {
      await this.weeklySchedule
        .generateForPair(profile.userId, profile.companionId)
        .catch((err) =>
          this.logger.error(
            `Weekly schedule failed for ${profile.userId}/${profile.companionId}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }
  }
}
