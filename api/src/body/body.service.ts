import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema';
import { companions } from '../../db/schema';
import { DB_TOKEN } from '../database/database.tokens';
import { ScheduleService } from '../schedule/schedule.service';
import { TripsRepository } from '../trips/trips.repository';
import { Body, BodyAfter, bodyOf, BodyReading, JET_LAG_LONGEST } from './body';

const AWAY_LATELY_MS = 2 * 24 * 60 * 60 * 1000;

const TRIPS_BACK_MS = (JET_LAG_LONGEST + 2) * 24 * 60 * 60 * 1000;

const HABITS_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class BodyService {
  private habitsMemo = new Map<
    string,
    { after: BodyAfter[]; readAt: number }
  >();

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private schedule: ScheduleService,
    private trips: TripsRepository,
  ) {}

  async readingAt(
    userId: string,
    companionId: string,
    at: Date = new Date(),
  ): Promise<BodyReading | null> {
    const [clock, lately, after] = await Promise.all([
      this.schedule.clockAt(userId, companionId, at),
      this.trips.touching(
        userId,
        companionId,
        new Date(at.getTime() - TRIPS_BACK_MS),
        at,
      ),
      this.habits(companionId),
    ]);
    if (!clock) return null;
    return {
      key: `${userId}:${companionId}`,
      blocks: clock.blocks,
      timezone: clock.timezone,
      after,
      awayLately:
        clock.trip !== null ||
        lately.some(
          (t) => t.returnsAt.getTime() > at.getTime() - AWAY_LATELY_MS,
        ),
      onTrip: clock.trip !== null,
      homeTimezone: clock.homeTimezone,
      trips: lately,
    };
  }

  async now(
    userId: string,
    companionId: string,
    at: Date = new Date(),
  ): Promise<Body | null> {
    const reading = await this.readingAt(userId, companionId, at);
    return reading ? bodyOf(reading, at) : null;
  }

  private async habits(companionId: string): Promise<BodyAfter[]> {
    const memo = this.habitsMemo.get(companionId);
    if (memo && Date.now() - memo.readAt < HABITS_TTL_MS) return memo.after;
    const [row] = await this.db
      .select({ persona: companions.persona })
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);
    const after = row?.persona?.body ?? [];
    this.habitsMemo.set(companionId, { after, readAt: Date.now() });
    return after;
  }
}
