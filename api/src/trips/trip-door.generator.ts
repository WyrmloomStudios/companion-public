import { Inject, Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { companions, scheduleProfiles, users } from '../../db/schema';
import { extractJson } from '../common/untrusted';
import { DB_TOKEN } from '../database/database.tokens';
import { MessageRepository } from '../database/message.repository';
import { ownFacts } from '../life/own-life';
import { LifeRepository } from '../life/life.repository';
import { LlmService } from '../llm/llm.service';
import { mentionsUser } from '../meetings/meetings';
import { WEEK_TEMPLATES } from '../schedule/week-templates';
import { buildTripDoorPrompt, knocksTonight, mayPlan } from './trip-door';
import { toDoorTrip } from './trips';
import { TripsRepository } from './trips.repository';

dayjs.extend(utc);
dayjs.extend(timezone);

const ACTIVE_WITHIN_MS = 14 * 24 * 60 * 60 * 1000;

export type Knocked = 'planned' | 'none' | 'skipped' | 'failed';

@Injectable()
export class TripDoor {
  private readonly logger = new Logger(TripDoor.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private messages: MessageRepository,
    private life: LifeRepository,
    private llm: LlmService,
    private trips: TripsRepository,
  ) {}

  async sweep(
    now = new Date(),
    random: () => number = Math.random,
  ): Promise<Record<Knocked, number>> {
    const tally: Record<Knocked, number> = {
      planned: 0,
      none: 0,
      skipped: 0,
      failed: 0,
    };
    for (const pair of await this.messages.activePairs(ACTIVE_WITHIN_MS, now)) {
      if (!knocksTonight(random())) continue;
      const result = await this.knock(pair.userId, pair.companionId, now).catch(
        (err: unknown): Knocked => {
          this.logger.warn(
            `Trip door failed for ${pair.userId}/${pair.companionId}: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return 'failed';
        },
      );
      tally[result] += 1;
    }
    return tally;
  }

  async knock(
    userId: string,
    companionId: string,
    now = new Date(),
  ): Promise<Knocked> {
    const [companion] = await this.db
      .select()
      .from(companions)
      .where(eq(companions.id, companionId))
      .limit(1);

    if (!companion || !WEEK_TEMPLATES[companion.name]?.timezone) {
      return 'skipped';
    }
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
    if (!profile) return 'skipped';

    const [away, planned, lastHome] = await Promise.all([
      this.trips.at(userId, companionId, now),
      this.trips.next(userId, companionId, now),
      this.trips.lastHome(userId, companionId, now),
    ]);
    if (
      !mayPlan({
        away: away !== null,
        planned: planned !== null,
        lastHome,
        now,
      })
    ) {
      return 'skipped';
    }

    const [user] = await this.db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const userNames = user?.displayName ? [user.displayName] : [];

    const life = await this.life.load(userId, companionId);
    const facts = life.facts.length
      ? (await ownFacts(this.db, userId, companionId, life, now))
          .map((f) => f.detail)
          .filter((d) => !mentionsUser(d, userNames))
      : (companion.persona?.life ?? []);

    const raw = await this.llm.chat(
      '',
      [
        {
          role: 'user',
          content: buildTripDoorPrompt({
            name: companion.name,
            identity:
              companion.persona?.identity ??
              companion.whoIs.split(/(?<=\.)\s/)[0].slice(0, 200),
            from: companion.persona?.origin.place ?? null,
            homeZone: profile.timezone,
            today: dayjs(now).tz(profile.timezone).format('dddd D MMMM YYYY'),
            life: facts,
          }),
        },
      ],
      {
        temperature: 0.8,
        max_tokens: 400,
        profile: 'appraisal',
        structured: true,
      },
    );

    const answer = extractJson(raw, 'object');
    if (
      answer &&
      typeof answer === 'object' &&
      (answer as { going?: unknown }).going === false
    ) {
      return 'none';
    }
    const trip = toDoorTrip(answer, profile.timezone, now);
    if (!trip || mentionsUser(`${trip.place} ${trip.why}`, userNames)) {
      return 'failed';
    }

    const result = await this.trips.plan(userId, companionId, trip, 'life');
    if (!result.ok) return 'skipped';
    this.logger.log(
      `${companion.name} (${userId}) is going to ${trip.place} for ${trip.why}`,
    );
    return 'planned';
  }
}
