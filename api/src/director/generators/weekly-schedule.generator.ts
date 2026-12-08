import { Injectable, Logger, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, sql } from 'drizzle-orm';
import { DB_TOKEN } from '../../database/database.tokens';
import * as schema from '../../../db/schema';
import {
  scheduleProfiles,
  scheduleTimeBlocks,
  shiftConstraints,
  appointmentConstraints,
} from '../../../db/schema';
import { ScheduleService } from '../../schedule/schedule.service';
import { weekDrawnFor } from '../../schedule/schedule.time';

export type DayOfWeek =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

const MONDAY_TO_FRIDAY: readonly DayOfWeek[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
];

export function pickShiftDays(
  allowed: readonly DayOfWeek[] | null | undefined,
  min: number,
  max: number,
  random: () => number = Math.random,
): DayOfWeek[] {
  const pool = allowed?.length ? [...new Set(allowed)] : [...MONDAY_TO_FRIDAY];
  const low = Math.max(0, Math.min(min, pool.length));
  const high = Math.max(low, Math.min(max, pool.length));
  const count = low + Math.floor(random() * (high - low + 1));

  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export async function lockWeek(
  tx: Pick<NodePgDatabase<typeof schema>, 'execute'>,
  profileId: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'week-draw:' + profileId}, 0))`,
  );
}

@Injectable()
export class WeeklyScheduleGenerator {
  private readonly logger = new Logger(WeeklyScheduleGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private schedule: ScheduleService,
  ) {}

  async generateForPair(userId: string, companionId: string): Promise<void> {
    const [profile] = await this.db
      .select()
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);

    if (!profile) return;

    await this.db.transaction(async (tx) => {
      await lockWeek(tx, profile.id);
      await tx
        .delete(scheduleTimeBlocks)
        .where(
          and(
            eq(scheduleTimeBlocks.profileId, profile.id),
            eq(scheduleTimeBlocks.isDynamic, true),
          ),
        );
      await this.generateShiftBlocks(profile, tx);
      await this.generateAppointmentBlocks(profile, tx);

      await tx
        .update(scheduleProfiles)
        .set({ drawnFor: weekDrawnFor(new Date()) })
        .where(eq(scheduleProfiles.id, profile.id));
    });

    await this.schedule.forget(userId, companionId).catch(() => undefined);

    this.logger.log(
      `WeeklyScheduleGenerator: generated blocks for companion ${companionId}`,
    );
  }

  private async generateShiftBlocks(
    profile: typeof scheduleProfiles.$inferSelect,
    on: Pick<NodePgDatabase<typeof schema>, 'select' | 'insert'> = this.db,
  ): Promise<void> {
    const [constraints] = await on
      .select()
      .from(shiftConstraints)
      .where(eq(shiftConstraints.profileId, profile.id))
      .limit(1);

    if (!constraints) return;

    const workDays = pickShiftDays(
      constraints.days,
      constraints.minDaysPerWeek,
      constraints.maxDaysPerWeek,
    );
    if (!workDays.length) return;

    await on.insert(scheduleTimeBlocks).values(
      workDays.map((day) => ({
        profileId: profile.id,
        dayOfWeek: day,
        startTime: constraints.startTime,
        endTime: constraints.endTime,
        activity: 'Work shift',
        energyLevel: 3,
        adherence: 0.9,
        isRecurring: true,
        isDynamic: true,
      })),
    );

    this.logger.log(
      `WeeklyScheduleGenerator: ${workDays.length} shift blocks for profile ${profile.id}`,
    );
  }

  private async generateAppointmentBlocks(
    profile: typeof scheduleProfiles.$inferSelect,
    on: Pick<NodePgDatabase<typeof schema>, 'select' | 'insert'> = this.db,
  ): Promise<void> {
    const [constraints] = await on
      .select()
      .from(appointmentConstraints)
      .where(eq(appointmentConstraints.profileId, profile.id))
      .limit(1);

    if (!constraints) return;

    const ALL_DAYS: DayOfWeek[] = [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
      'SUNDAY',
    ];

    const blocks: (typeof scheduleTimeBlocks.$inferInsert)[] = [];

    for (const day of ALL_DAYS) {
      const count = Math.floor(Math.random() * (constraints.maxPerDay + 1));
      if (count === 0) continue;

      const slots = this.generateAppointmentSlots(
        constraints.earliestTime,
        constraints.latestTime,
        count,
      );

      for (const slot of slots) {
        blocks.push({
          profileId: profile.id,
          dayOfWeek: day,
          startTime: slot.startTime,
          endTime: slot.endTime,
          activity: 'Private training client',
          energyLevel: 4,
          adherence: 0.9,
          isRecurring: true,
          isDynamic: true,
        });
      }
    }

    if (!blocks.length) return;

    await on.insert(scheduleTimeBlocks).values(blocks);

    this.logger.log(
      `WeeklyScheduleGenerator: ${blocks.length} appointment blocks for profile ${profile.id}`,
    );
  }

  private generateAppointmentSlots(
    earliest: string,
    latest: string,
    count: number,
  ): { startTime: string; endTime: string }[] {
    const [earliestH] = earliest.split(':').map(Number);
    const [latestH] = latest.split(':').map(Number);

    const available = Array.from(
      { length: latestH - earliestH },
      (_, i) => earliestH + i,
    );

    const picked: number[] = [];

    for (const hour of available.sort(() => Math.random() - 0.5)) {
      const tooClose = picked.some((h) => Math.abs(h - hour) < 2);
      if (tooClose) continue;
      picked.push(hour);
      if (picked.length >= count) break;
    }

    return picked
      .sort((a, b) => a - b)
      .map((hour) => ({
        startTime: `${String(hour).padStart(2, '0')}:00`,
        endTime: `${String(hour + 1).padStart(2, '0')}:00`,
      }));
  }
}
