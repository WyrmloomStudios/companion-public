import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import {
  appointmentConstraints,
  companions,
  conversations,
  scheduleProfiles,
  scheduleTimeBlocks,
  shiftConstraints,
  users,
} from '../../db/schema';
import { asTimeZone } from '../common/untrusted';
import { DB_TOKEN } from '../database/database.tokens';
import { WEEK_TEMPLATES, WeekTemplate } from '../schedule/week-templates';
import { WeeklyScheduleGenerator } from './generators/weekly-schedule.generator';

export function rowsOf(
  template: WeekTemplate,
  profileId: string,
): (typeof scheduleTimeBlocks.$inferInsert)[] {
  return template.blocks.flatMap((b) =>
    b.days.map((day) => ({
      profileId,
      dayOfWeek: day,
      startTime: b.start,
      endTime: b.end,
      activity: b.activity,
      energyLevel: b.energy,
      adherence: b.adherence,
      isRecurring: true,
      isDynamic: false,
    })),
  );
}

export function zoneOf(
  template: WeekTemplate,
  userTimezone: string | null | undefined,
): string {
  return template.timezone ?? asTimeZone(userTimezone) ?? 'UTC';
}

export type Seeded = 'created' | 'exists' | 'no_template';

@Injectable()
export class WeekSeeder {
  private readonly logger = new Logger(WeekSeeder.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private weekly: WeeklyScheduleGenerator,
  ) {}

  async ensure(userId: string, companionId: string): Promise<Seeded> {
    const [existing] = await this.db
      .select({ id: scheduleProfiles.id })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);
    if (existing) {
      await this.repairDraw(existing.id, userId, companionId);
      return 'exists';
    }

    const [who] = await this.db
      .select({ name: companions.name })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    const template = who ? WEEK_TEMPLATES[who.name] : undefined;
    if (!template) return 'no_template';

    const [user] = await this.db
      .select({ timezone: users.timezone })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const created = await this.db.transaction(async (tx) => {
      const [profile] = await tx
        .insert(scheduleProfiles)
        .values({
          userId,
          companionId,
          timezone: zoneOf(template, user?.timezone),
        })
        .onConflictDoNothing()
        .returning({ id: scheduleProfiles.id });
      if (!profile) return false;

      const rows = rowsOf(template, profile.id);
      if (rows.length) await tx.insert(scheduleTimeBlocks).values(rows);
      if (template.shift) {
        await tx.insert(shiftConstraints).values({
          profileId: profile.id,
          startTime: template.shift.start,
          endTime: template.shift.end,
          minDaysPerWeek: template.shift.minDaysPerWeek,
          maxDaysPerWeek: template.shift.maxDaysPerWeek,
          days: template.shift.days ? [...template.shift.days] : null,
        });
      }
      if (template.appointments) {
        await tx.insert(appointmentConstraints).values({
          profileId: profile.id,
          earliestTime: template.appointments.earliestTime,
          latestTime: template.appointments.latestTime,
          maxPerDay: template.appointments.maxPerDay,
        });
      }
      return true;
    });
    if (!created) return 'exists';

    if (template.shift || template.appointments) {
      await this.weekly
        .generateForPair(userId, companionId)
        .catch((err: unknown) =>
          this.logger.warn(
            `First week's draw failed for ${userId}/${companionId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          ),
        );
    }

    this.logger.log(`Gave ${userId}/${companionId} a starting week`);
    return 'created';
  }

  private async repairDraw(
    profileId: string,
    userId: string,
    companionId: string,
  ): Promise<void> {
    const result = await this.db.execute<{ owed: boolean }>(sql`
      select (
        (exists (select 1 from ${shiftConstraints} where ${shiftConstraints.profileId} = ${profileId})
          or exists (select 1 from ${appointmentConstraints} where ${appointmentConstraints.profileId} = ${profileId}))
        and not exists (
          select 1 from ${scheduleTimeBlocks}
          where ${scheduleTimeBlocks.profileId} = ${profileId} and ${scheduleTimeBlocks.isDynamic}
        )
      ) as owed
    `);
    if (!result.rows[0]?.owed) return;
    await this.weekly.generateForPair(userId, companionId);
  }

  async backfill(): Promise<number> {
    const missing = await this.db
      .select({
        userId: conversations.userId,
        companionId: conversations.companionId,
      })
      .from(conversations)
      .leftJoin(
        scheduleProfiles,
        and(
          eq(scheduleProfiles.userId, conversations.userId),
          eq(scheduleProfiles.companionId, conversations.companionId),
        ),
      )
      .where(isNull(scheduleProfiles.id));

    let created = 0;
    for (const pair of missing) {
      const result = await this.ensure(pair.userId, pair.companionId).catch(
        (err: unknown): Seeded => {
          this.logger.warn(
            `Backfill failed for ${pair.userId}/${pair.companionId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return 'exists';
        },
      );
      if (result === 'created') created += 1;
    }
    if (missing.length) {
      this.logger.log(
        `Backfill: ${created} of ${missing.length} relationships given a starting week`,
      );
    }
    return created;
  }
}
