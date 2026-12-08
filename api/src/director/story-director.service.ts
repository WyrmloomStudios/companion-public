import { Injectable, Logger, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, inArray } from 'drizzle-orm';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { DB_TOKEN } from '../database/database.tokens';
import * as schema from '../../db/schema';
import { dailyEventDisclosures, dailyEvents } from '../../db/schema';
import { ArcProposalGenerator } from './generators/arc-proposal.generator';
import { DailyEventGenerator } from './generators/daily-event.generator';
import { begunBy } from './daily-events';
import { ScheduleService } from '../schedule/schedule.service';
import { EmotionState } from '../emotion/emotion.service';
import { SentimentResult } from '../sentiment/sentiment.service';

dayjs.extend(utc);
dayjs.extend(timezone);

export type ArcRow = typeof schema.lifeArcs.$inferSelect;
export type DailyEventRow = typeof dailyEvents.$inferSelect;

export type LifeContext = {
  arcs: ArcRow[];
  dailyEvents: DailyEventRow[];
};

@Injectable()
export class StoryDirectorService {
  private readonly logger = new Logger(StoryDirectorService.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private arcProposal: ArcProposalGenerator,
    private dailyEvent: DailyEventGenerator,
    private schedule: ScheduleService,
  ) {}

  async getLifeContext(
    userId: string,
    companionId: string,
  ): Promise<LifeContext> {
    const [arcs, todaysEvents] = await Promise.all([
      this.arcProposal.getActiveArcs(userId, companionId),
      this.getTodayEvents(userId, companionId),
    ]);

    return {
      arcs,
      dailyEvents: await this.undisclosed(
        userId,
        begunBy(todaysEvents, new Date()),
      ),
    };
  }

  private async undisclosed(
    userId: string,
    events: DailyEventRow[],
  ): Promise<DailyEventRow[]> {
    if (events.length === 0) return [];

    const already = await this.db
      .select({ eventId: dailyEventDisclosures.eventId })
      .from(dailyEventDisclosures)
      .where(
        and(
          eq(dailyEventDisclosures.userId, userId),
          inArray(
            dailyEventDisclosures.eventId,
            events.map((e) => e.id),
          ),
        ),
      );

    const seen = new Set(already.map((row) => row.eventId));
    return events.filter((event) => !seen.has(event.id));
  }

  async markEventsOffered(userId: string, eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;

    await this.db
      .insert(dailyEventDisclosures)
      .values(eventIds.map((eventId) => ({ eventId, userId })))
      .onConflictDoNothing();
  }

  async evaluateArcTriggers(
    userId: string,
    companionId: string,
    state: EmotionState,
    prev: EmotionState,
    sentiment: SentimentResult,
    worldId: string | null,
  ): Promise<void> {
    const shouldPropose = this.arcProposal.screenForProposal(
      state,
      prev,
      sentiment,
    );
    if (!shouldPropose) return;

    const existingArcs = await this.arcProposal.getActiveArcs(
      userId,
      companionId,
    );
    if (existingArcs.length >= 3) return;
    await this.arcProposal.propose(
      userId,
      companionId,
      state,
      existingArcs,
      worldId,
    );
  }

  async untoldEvents(
    userId: string,
    companionId: string,
  ): Promise<DailyEventRow[]> {
    const zone = await this.schedule.homeTimezoneOf(userId, companionId);
    if (!zone) return [];

    const today = dayjs().tz(zone).format('YYYY-MM-DD');
    const existing = await this.dailyEvent.fetchForDate(
      userId,
      companionId,
      today,
    );

    return this.undisclosed(userId, begunBy(existing, new Date()));
  }

  async eventsAt(
    userId: string,
    companionId: string,
    at: Date,
  ): Promise<string[]> {
    const zone = await this.schedule.homeTimezoneOf(userId, companionId);
    if (!zone) return [];
    const rows = await this.dailyEvent.fetchForDate(
      userId,
      companionId,
      dayjs(at).tz(zone).format('YYYY-MM-DD'),
    );

    return begunBy(rows, new Date()).map((row) => row.activity);
  }

  private async getTodayEvents(
    userId: string,
    companionId: string,
  ): Promise<DailyEventRow[]> {
    const zone = await this.schedule.homeTimezoneOf(userId, companionId);
    if (!zone) return [];

    const today = dayjs().tz(zone).format('YYYY-MM-DD');

    const existing = await this.dailyEvent.fetchForDate(
      userId,
      companionId,
      today,
    );
    if (existing.length > 0) return existing;

    const arcs = await this.arcProposal.getActiveArcs(userId, companionId);

    return this.dailyEvent.generateAndStore(
      userId,
      companionId,
      zone,
      today,
      arcs,
    );
  }
}
