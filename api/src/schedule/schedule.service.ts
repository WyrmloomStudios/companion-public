import { Inject, Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { scheduleProfiles, scheduleTimeBlocks } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { RedisService } from '../redis/redis.service';
import { Trip, tripWeek } from '../trips/trips';
import { TripsRepository } from '../trips/trips.repository';
import { dayNumber, homeSick, offSick, weekdayOfDay } from '../body/body';
import {
  blockCovers,
  blockNow,
  isOvernight,
  weekDrawnFor,
  minutesUntilEnd,
  RESTING_ENERGY,
  withoutDisplaced,
  secondsUntilTransition,
} from './schedule.time';

dayjs.extend(utc);
dayjs.extend(timezone);

type DayOfWeek =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

type TimeBlock = typeof scheduleTimeBlocks.$inferSelect;

export type ScheduleState = {
  current: TimeBlock | null;
  next: TimeBlock | null;
  minutesUntilNext: number | null;
  isFreeTime: boolean;

  timezone?: string;

  away?: string | null;
};

export interface Clock {
  profileId: string;

  timezone: string;
  homeTimezone: string;

  blocks: TimeBlock[];
  trip: Trip | null;

  sick: boolean;
}

export type RestState = {
  localHour: number;

  resting: boolean;

  unknown: boolean;

  timezone: string | null;

  homeTimezone: string | null;
};

export { RESTING_ENERGY };

const LONGEST_REST_MS = 16 * 60 * 60 * 1000;

const REST_HOPS = 4;

const CACHE_TTL = 60 * 30;

@Injectable()
export class ScheduleService {
  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private redis: RedisService,
    private trips: TripsRepository,
  ) {}

  async clockAt(
    userId: string,
    companionId: string,
    at: Date = new Date(),

    options: { withoutDrawn?: boolean } = {},
  ): Promise<Clock | null> {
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
    if (!profile) return null;

    const [rows, trip] = await Promise.all([
      this.db
        .select()
        .from(scheduleTimeBlocks)
        .where(eq(scheduleTimeBlocks.profileId, profile.id)),
      this.trips.at(userId, companionId, at),
    ]);

    const home = withoutDisplaced(
      options.withoutDrawn ? rows.filter((row) => !row.isDynamic) : rows,
    );

    const today = dayjs(at).tz(profile.timezone);
    const day = dayNumber(today.format('YYYY-MM-DD'));
    const key = `${userId}:${companionId}`;
    const sick = !trip && offSick(key, day);

    const sickYesterday = !trip && offSick(key, day - 1);
    let week = home;
    if (sickYesterday) week = homeSick(week, weekdayOfDay(day - 1));
    if (sick) week = homeSick(week, weekdayOfDay(day));
    return {
      profileId: profile.id,
      timezone: trip?.timezone ?? profile.timezone,
      homeTimezone: profile.timezone,
      blocks: trip ? tripWeek(home, trip) : week,
      trip,
      sick,
    };
  }

  async doingAt(
    userId: string,
    companionId: string,
    at: Date,
  ): Promise<string | null> {
    const [profile] = await this.db
      .select({ drawnFor: scheduleProfiles.drawnFor })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);
    const clock = await this.clockAt(userId, companionId, at, {
      withoutDrawn: profile?.drawnFor !== weekDrawnFor(at),
    });
    if (!clock) return null;
    const found = blockAt(clock.blocks, dayjs(at).tz(clock.timezone));
    return found ? blockNow(found.block) : null;
  }

  async restingNow(userId: string, companionId: string): Promise<RestState> {
    const clock = await this.clockAt(userId, companionId);

    if (!clock) {
      return {
        localHour: dayjs().hour(),
        resting: false,
        unknown: true,
        timezone: null,
        homeTimezone: null,
      };
    }

    const now = dayjs().tz(clock.timezone);
    const current = blockAt(clock.blocks, now);

    return {
      localHour: now.hour(),

      resting: current !== null && current.block.energyLevel <= RESTING_ENERGY,
      unknown: false,
      timezone: clock.timezone,
      homeTimezone: clock.homeTimezone,
    };
  }

  async wakesAt(
    userId: string,
    companionId: string,
    from: Date = new Date(),
  ): Promise<Date | null> {
    const clock = await this.clockAt(userId, companionId, from);
    if (!clock) return null;
    const { blocks } = clock;

    const now = dayjs(from).tz(clock.timezone);

    let wake = now;
    for (let hop = 0; hop < REST_HOPS; hop++) {
      const current = blockAt(blocks, wake);
      if (!current || current.block.energyLevel > RESTING_ENERGY) break;

      const minutes = minutesUntilEnd(
        current.block,
        wake.format('HH:mm'),
        current.row,
      );
      if (minutes <= 0) break;

      wake = wake.add(minutes, 'minute');
    }

    if (wake.isSame(now)) return null;

    return new Date(Math.min(wake.valueOf(), from.getTime() + LONGEST_REST_MS));
  }

  async timezoneOf(
    userId: string,
    companionId: string,
    at: Date = new Date(),
  ): Promise<string | null> {
    const [profile] = await this.db
      .select({ timezone: scheduleProfiles.timezone })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);
    if (!profile) return null;
    const trip = await this.trips.at(userId, companionId, at);
    return trip?.timezone ?? profile.timezone;
  }

  async homeTimezoneOf(
    userId: string,
    companionId: string,
  ): Promise<string | null> {
    const [profile] = await this.db
      .select({ timezone: scheduleProfiles.timezone })
      .from(scheduleProfiles)
      .where(
        and(
          eq(scheduleProfiles.userId, userId),
          eq(scheduleProfiles.companionId, companionId),
        ),
      )
      .limit(1);
    return profile?.timezone ?? null;
  }

  private cacheKey(userId: string, companionId: string): string {
    return `schedule:state:${userId}:${companionId}`;
  }

  async forget(userId: string, companionId: string): Promise<void> {
    await this.redis.del(this.cacheKey(userId, companionId));
  }

  async getScheduleState(
    userId: string,
    companionId: string,
  ): Promise<ScheduleState> {
    const cacheKey = this.cacheKey(userId, companionId);

    const instant = new Date();
    const [cached, trip] = await Promise.all([
      this.redis.get<ScheduleState>(cacheKey),
      this.trips.at(userId, companionId, instant),
    ]);

    if (cached?.timezone && (cached.away ?? null) === (trip?.id ?? null)) {
      return cached;
    }

    const clock = await this.clockAt(userId, companionId, instant);
    if (!clock) {
      throw new Error(`No schedule profile found for companion ${companionId}`);
    }
    const { blocks } = clock;
    const profile = { timezone: clock.timezone };

    const now = dayjs(instant).tz(profile.timezone);
    const currentDay = now.format('dddd').toUpperCase() as DayOfWeek;
    const yesterday = now
      .subtract(1, 'day')
      .format('dddd')
      .toUpperCase() as DayOfWeek;
    const currentTime = now.format('HH:mm');

    const todaysBlocks = blocks.filter(
      (b) => b.dayOfWeek === currentDay && b.isRecurring,
    );

    const yesterdaysOvernightBlocks = blocks.filter(
      (b) => b.dayOfWeek === yesterday && b.isRecurring && isOvernight(b),
    );

    const todays =
      todaysBlocks.find((b) => blockCovers(b, currentTime, 'today')) ?? null;
    const currentBlock =
      todays ??
      yesterdaysOvernightBlocks.find((b) =>
        blockCovers(b, currentTime, 'yesterday'),
      ) ??
      null;

    const isActuallyDoing = currentBlock
      ? Math.random() < currentBlock.adherence
      : false;

    const current = isActuallyDoing ? currentBlock : null;

    const next =
      todaysBlocks
        .filter((b) => b.startTime > currentTime)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
        .at(0) ?? null;

    const minutesUntilNext = next
      ? dayjs
          .tz(`${now.format('YYYY-MM-DD')} ${next.startTime}`, profile.timezone)
          .diff(now, 'minute')
      : null;

    const state: ScheduleState = {
      current,
      next,
      minutesUntilNext,
      isFreeTime: current === null,
      timezone: profile.timezone,
      away: clock.trip?.id ?? null,
    };

    const change =
      clock.trip?.returnsAt ??
      (await this.trips.next(userId, companionId, instant))?.departsAt ??
      null;
    const untilChange = change
      ? Math.ceil((change.getTime() - instant.getTime()) / 1000)
      : CACHE_TTL;

    const transition = secondsUntilTransition(
      currentTime,
      currentBlock
        ? { block: currentBlock, row: todays ? 'today' : 'yesterday' }
        : null,
      next?.startTime ?? null,
    );
    const untilBlock = Math.max(1, transition - now.second());
    await this.redis.set(cacheKey, state, {
      ex: Math.max(1, Math.min(CACHE_TTL, untilChange, untilBlock)),
    });

    return state;
  }
}

export function blockAt(
  blocks: readonly (typeof scheduleTimeBlocks.$inferSelect)[],
  now: dayjs.Dayjs,
): {
  block: typeof scheduleTimeBlocks.$inferSelect;
  row: 'today' | 'yesterday';
} | null {
  const today = now.format('dddd').toUpperCase() as DayOfWeek;
  const yesterday = now
    .subtract(1, 'day')
    .format('dddd')
    .toUpperCase() as DayOfWeek;
  const at = now.format('HH:mm');

  blocks = withoutDisplaced(blocks);

  const mine = blocks.find(
    (b) =>
      b.dayOfWeek === today && b.isRecurring && blockCovers(b, at, 'today'),
  );
  if (mine) return { block: mine, row: 'today' };

  const last = blocks.find(
    (b) =>
      b.dayOfWeek === yesterday &&
      b.isRecurring &&
      blockCovers(b, at, 'yesterday'),
  );
  if (last) return { block: last, row: 'yesterday' };

  return null;
}
