import { circumstancesOf } from '../../companions/companion-persona';
import { Injectable, Logger, Inject } from '@nestjs/common';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, and, gte, lt } from 'drizzle-orm';
import { DB_TOKEN } from '../../database/database.tokens';
import * as schema from '../../../db/schema';
import { dailyEvents, companions } from '../../../db/schema';
import { LlmService } from '../../llm/llm.service';
import {
  asClockTime,
  asInt,
  asRecord,
  asString,
  extractJson,
} from '../../common/untrusted';
import {
  dayPlan,
  inHerVoice,
  RECENT_DAYS,
  recentDaysBlock,
  viceLine,
  viceToday,
  weekdayOf,
} from '../daily-events';
import { ArcRow } from '../story-director.service';
import { currentAt } from '../../life/life';
import { LifeRepository } from '../../life/life.repository';
import { PeopleRepository } from '../../people/people.repository';
import {
  PersonMention,
  peopleLines,
  toPersonMention,
} from '../../people/people';
import { dayBounds, meetingConstraint } from '../../meetings/meetings';
import { MeetingsRepository } from '../../meetings/meetings.repository';
import { ScheduleService } from '../../schedule/schedule.service';
import { tripDayLine } from '../../trips/trips';
import { bodyDayLine, bodyOf, DAY_READ_AT } from '../../body/body';
import { BodyService } from '../../body/body.service';
import { TripsRepository } from '../../trips/trips.repository';
import { SESSION_WEIGHT, sessionEvent } from '../../making/making';
import { MakingService } from '../../making/making.service';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(utc);
dayjs.extend(timezone);

export type GeneratedEvent = {
  activity: string;
  blockContext: string | null;

  from: string | null;
  until: string | null;
  emotionalWeight: number;

  people: PersonMention[];

  showsFlaw: boolean;
};

const DEFAULT_EMOTIONAL_WEIGHT = 3;

export function toGeneratedEvent(value: unknown): GeneratedEvent | null {
  const record = asRecord(value);
  if (!record) return null;

  const activity = asString(record.activity, 500);
  if (!activity) return null;

  if (!inHerVoice(activity)) return null;

  const from = asClockTime(record.from);
  return {
    activity,
    blockContext: asString(record.blockContext, 200),
    from,
    until: from ? asClockTime(record.until) : null,
    emotionalWeight:
      asInt(record.emotionalWeight, 1, 10) ?? DEFAULT_EMOTIONAL_WEIGHT,
    people: Array.isArray(record.people)
      ? record.people
          .map(toPersonMention)
          .filter((p): p is PersonMention => p !== null)
          .slice(0, 3)
      : [],

    showsFlaw: record.showsFlaw === true,
  };
}

export function startsAt(
  date: string,
  event: Pick<GeneratedEvent, 'from'>,
  zone: string,
): Date | null {
  if (!event.from) return null;
  const when = dayjs.tz(`${date} ${event.from}`, zone);
  return when.isValid() ? when.toDate() : null;
}

export function consequenceAt(
  date: string,
  event: Pick<GeneratedEvent, 'from' | 'until'>,
  zone: string,
): Date | null {
  const at = event.until ?? event.from;
  if (!at) return null;
  const when = dayjs.tz(`${date} ${at}`, zone);
  if (!when.isValid()) return null;
  const overnight = event.from && event.until && event.until < event.from;
  return (overnight ? when.add(1, 'day') : when).toDate();
}

@Injectable()
export class DailyEventGenerator {
  private readonly logger = new Logger(DailyEventGenerator.name);

  constructor(
    @Inject(DB_TOKEN) private db: NodePgDatabase<typeof schema>,
    private llm: LlmService,
    private life: LifeRepository,
    private people: PeopleRepository,

    private meetings: MeetingsRepository,

    private schedule: ScheduleService,
    private trips: TripsRepository,

    private body?: BodyService,

    private making?: MakingService,
  ) {}

  async generateAndStore(
    userId: string,
    companionId: string,
    tz: string,
    date: string,
    arcs: ArcRow[] = [],
  ): Promise<(typeof dailyEvents.$inferSelect)[]> {
    const since = dayjs(date).subtract(RECENT_DAYS, 'day').format('YYYY-MM-DD');
    const [dayStart, dayEnd] = dayBounds(date, tz);
    const [clock, travel, companion, previous] = await Promise.all([
      this.schedule
        .clockAt(userId, companionId, dayjs.tz(`${date} 12:00`, tz).toDate())
        .catch(() => null),
      this.trips
        .touching(userId, companionId, dayStart, dayEnd)
        .catch(() => []),
      this.db
        .select()
        .from(companions)
        .where(eq(companions.id, companionId))
        .limit(1),

      this.db
        .select({ date: dailyEvents.date, activity: dailyEvents.activity })
        .from(dailyEvents)
        .where(
          and(
            eq(dailyEvents.userId, userId),
            eq(dailyEvents.companionId, companionId),
            gte(dailyEvents.date, since),
            lt(dailyEvents.date, date),
          ),
        )
        .catch(() => []),
    ]);

    if (!companion[0]) return [];

    const life = await this.life
      .ensureSeeded(userId, companionId, companion[0].persona?.life ?? [])
      .catch(() => null);

    const readAt = dayjs.tz(`${date} ${DAY_READ_AT}`, tz).toDate();
    const reading = this.body
      ? await this.body.readingAt(userId, companionId, readAt).catch(() => null)
      : null;

    const taken = await this.meetings
      .storiesBetween(userId, companionId, dayStart, dayEnd)
      .catch((): Date[] => []);

    const vice = viceToday(companionId, date, companion[0].persona?.vices);
    const planZone = clock?.timezone ?? tz;
    const herNow = {
      ...companion[0],
      life: life ? currentAt(life, new Date()).map((f) => f.detail) : undefined,
    };

    const making = this.making
      ? await this.making
          .planFor(
            { userId, companionId },
            date,
            companion[0].persona?.makes,
            clock,
            taken.map((at) => {
              const there = dayjs(at).tz(planZone);
              return there.hour() * 60 + there.minute();
            }),
            new Date(),
          )
          .catch(() => null)
      : null;

    const prompt = this.buildPrompt(
      herNow,
      dayPlan(clock?.blocks ?? [], weekdayOf(date)),
      previous,
      arcs,
      tz,
      date,
      peopleLines(await this.people.known(userId, companionId).catch(() => [])),

      meetingConstraint(
        taken.map((at) =>
          dayjs(at)
            .tz(clock?.timezone ?? tz)
            .format('HH:mm'),
        ),
      ),

      (clock?.trip ?? travel[0])
        ? tripDayLine(clock?.trip ?? travel[0], date, tz)
        : '',

      viceLine(vice),

      reading ? bodyDayLine(bodyOf(reading, readAt, { wholeDay: true })) : '',

      making?.line ?? '',
    );

    const raw = await this.llm.chat('', [{ role: 'user', content: prompt }], {
      temperature: 0.8,
      max_tokens: 600,

      profile: 'appraisal' as const,
      structured: true,
    });

    const parsed = extractJson(raw, 'array');
    const events = Array.isArray(parsed)
      ? parsed
          .map(toGeneratedEvent)
          .filter((event): event is GeneratedEvent => event !== null)
      : [];

    if (!events.length) {
      this.logger.warn(
        `DailyEventGenerator: no usable events for ${companionId}`,
      );
      return [];
    }

    const kept = events.slice(0, 4);
    const flawAt = vice ? kept.findIndex((e) => e.showsFlaw) : -1;

    const inserted = await this.db
      .insert(dailyEvents)
      .values([
        ...kept.map((e, i) => ({
          userId,
          companionId,
          date,
          activity: e.activity,
          blockContext: e.blockContext,
          fromTime: e.from,
          untilTime: e.until,
          startsAt: startsAt(date, e, planZone),
          emotionalWeight: e.emotionalWeight,
          ...(vice && i === flawAt
            ? {
                viceId: vice.id,
                viceFeels: vice.feels ?? 'regret',
                consequenceAt: consequenceAt(date, e, planZone),
              }
            : {}),
        })),

        ...(making?.slot
          ? [
              {
                userId,
                companionId,
                date,
                activity: sessionEvent(making.craft, making.slot),
                blockContext: null,
                fromTime: making.slot.from,
                untilTime: making.slot.until,
                startsAt: dayjs
                  .tz(`${date} ${making.slot.until}`, planZone)
                  .toDate(),
                emotionalWeight: SESSION_WEIGHT,
                craftId: making.craft.id,
              },
            ]
          : []),
      ])
      .returning();

    if (this.making && making?.slot) {
      const event = inserted.find((row) => row.craftId === making.craft.id);
      const persona = companion[0].persona;
      this.making.begin(
        { userId, companionId },
        date,
        making.craft,
        making.slot,
        planZone,
        event?.id ?? null,
        {
          circumstances: circumstancesOf(herNow),
          voice: {
            inOneLine: persona?.voice?.inOneLine ?? '',
            soundsLike: persona?.voice?.soundsLike,
          },
        },
      );
    }

    await this.people
      .remember(
        userId,
        companionId,
        events.slice(0, 4).flatMap((e) => e.people),
        'day',
        new Date(`${date}T12:00:00Z`),
      )
      .catch((err: unknown) =>
        this.logger.warn(
          `DailyEventGenerator: could not remember people: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );

    this.logger.log(
      `DailyEventGenerator: generated ${inserted.length} events for ${companionId} on ${date}`,
    );

    return inserted;
  }

  async hasGeneratedToday(
    userId: string,
    companionId: string,
    date: string,
  ): Promise<boolean> {
    const existing = await this.db
      .select()
      .from(dailyEvents)
      .where(
        and(
          eq(dailyEvents.userId, userId),
          eq(dailyEvents.companionId, companionId),
          eq(dailyEvents.date, date),
        ),
      )
      .limit(1);

    return existing.length > 0;
  }

  async fetchForDate(
    userId: string,
    companionId: string,
    date: string,
  ): Promise<(typeof dailyEvents.$inferSelect)[]> {
    return this.db
      .select()
      .from(dailyEvents)
      .where(
        and(
          eq(dailyEvents.userId, userId),
          eq(dailyEvents.companionId, companionId),
          eq(dailyEvents.date, date),
        ),
      );
  }

  private buildPrompt(
    companion: typeof companions.$inferSelect & {
      life: readonly string[] | undefined;
    },
    plan: string[],
    previous: readonly { date: string; activity: string }[],
    arcs: ArcRow[],
    tz: string,
    date: string,

    people: string[] = [],

    accountedFor = '',

    travel = '',

    vice = '',

    body = '',

    making = '',
  ): string {
    const dayOfWeek = dayjs(date).format('dddd');
    const planContext = plan.length
      ? plan.map((p) => `  ${p}`).join('\n')
      : '  (nothing planned)';

    const flawField = vice
      ? `,\n    "showsFlaw": true for the one event that shows the flaw above, false for every other event`
      : '';

    const arcContext = arcs.length
      ? `Active story arcs:\n${arcs.map((a) => `- ${a.description}`).join('\n')}`
      : '';

    return `You are generating small realistic daily life events for a companion character.

CHARACTER:
${circumstancesOf(companion)}

TODAY: ${dayOfWeek} ${date} (${tz})
${travel}
Their plan for today:
${planContext}

THE LAST FEW DAYS (already happened -- today is not a rerun of them):
${recentDaysBlock(previous)}

PEOPLE IN THEIR LIFE (anyone here keeps this name and who they are; somebody new is fine):
${people.length ? people.join('\n') : '- (nobody named yet)'}

${arcContext}

${vice}

${body}

${making}

${accountedFor}

Generate 2-4 small realistic events from this companion's day. Mix of things that happened during the plan above and the free time around it.

Return JSON array only:
[
  {
    "activity": "what happened, past tense, starting with You",
    "blockContext": "which planned activity this happened during, or null if free time",
    "from": "HH:MM, roughly when it began, by the plan's clock",
    "until": "HH:MM, roughly when it was over",
    "emotionalWeight": <1-10>,
    "people": [{ "name": "a first name", "relation": "who they are to the companion, e.g. coworker" }]${flawField}
  }
]

Rules:
- Write every activity in the second person, addressed to the companion, starting with "You": "You burned lunch while texting a friend." Never "I" or "my", never their name, never the third person about them.
- Must fit the companion's character, location, and today's plan: on a workday, work happens.
- They are at home unless TRAVEL says otherwise: never invent a trip, a flight or a day out of town.
- Not a rerun of the last few days. If something happened lately -- a brunch, laundry, a call with family -- today is something else, unless it is a genuine routine.
- Somebody already named -- in PEOPLE or the last few days -- keeps the same name and stays who they are.
- "people" lists anybody the event names, by first name; leave it empty when nobody is named. Never the person they talk to.
- emotionalWeight above 6 only if genuinely significant
- If active arcs exist, one event can subtly reflect them
- Never generate the same type of event twice
- No drama for drama's sake — mundane is good`;
  }
}
