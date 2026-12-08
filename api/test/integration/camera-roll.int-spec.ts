import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { DailyEventGenerator } from '../../src/director/generators/daily-event.generator';
import { StoryDirectorService } from '../../src/director/story-director.service';
import { couldPhotograph } from '../../src/images/plausible-photo';
import { whenTaken } from '../../src/images/taken';
import { whereSheWas } from '../../src/images/taken-where';
import { LifeRepository } from '../../src/life/life.repository';
import { MeetingsRepository } from '../../src/meetings/meetings.repository';
import { PeopleRepository } from '../../src/people/people.repository';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { weekDrawnFor } from '../../src/schedule/schedule.time';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

dayjs.extend(utc);
dayjs.extend(timezone);

let h: Harness;
let trips: TripsRepository;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const DAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;

function memoryRedis() {
  const store = new Map<string, string>();
  return {
    get: (key: string) =>
      Promise.resolve(store.has(key) ? JSON.parse(store.get(key)!) : null),
    set: (key: string, value: unknown) => {
      store.set(key, JSON.stringify(value));
      return Promise.resolve();
    },
    del: (key: string) => {
      store.delete(key);
      return Promise.resolve();
    },
  };
}

beforeAll(async () => {
  h = await harness();
  trips = new TripsRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

async function her() {
  const { userId, companionId } = await h.somebody();
  const [profile] = await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId, companionId, timezone: 'America/Denver' })
    .returning({ id: schema.scheduleProfiles.id });
  await h.db.insert(schema.scheduleTimeBlocks).values(
    DAYS.flatMap((dayOfWeek) => [
      {
        profileId: profile.id,
        dayOfWeek,
        startTime: '00:00',
        endTime: '08:00',
        activity: 'Asleep',
        energyLevel: 1,
        adherence: 1,
        isRecurring: true,
        isDynamic: false,
      },
      {
        profileId: profile.id,
        dayOfWeek,
        startTime: '08:00',
        endTime: '00:00',
        activity: 'At the store',
        energyLevel: 3,
        adherence: 1,
        isRecurring: true,
        isDynamic: false,
      },
    ]),
  );
  return { userId, companionId };
}

function sources(schedule: ScheduleService) {
  const life = new LifeRepository(h.db);
  const days = new DailyEventGenerator(
    h.db,
    {} as never,
    life,
    new PeopleRepository(h.db),
    new MeetingsRepository(h.db),
    schedule,
    trips,
  );

  const director = new StoryDirectorService(h.db, {} as never, days, schedule);
  return {
    lifeAt: () => Promise.resolve([] as string[]),
    eventsAt: (u: string, c: string, at: Date) => director.eventsAt(u, c, at),
    doingAt: (u: string, c: string, at: Date) => schedule.doingAt(u, c, at),
    tripsTouching: (u: string, c: string, from: Date, to: Date) =>
      trips.touching(u, c, from, to),
  };
}

const WED_2PM = new Date('2026-10-14T20:00:00.000Z');
const WED_3AM = new Date('2026-10-14T09:00:00.000Z');
const THU_6PM = new Date('2026-10-16T00:00:00.000Z');

describe('what her week had her doing then', () => {
  it('is the block she was in', async () => {
    const at = await her();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);

    expect(await schedule.doingAt(at.userId, at.companionId, WED_2PM)).toBe(
      'At the store',
    );
  });

  it('is nothing while she was asleep', async () => {
    const at = await her();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);

    expect(
      await schedule.doingAt(at.userId, at.companionId, WED_3AM),
    ).toBeNull();
  });

  it("has this week's appointment this week, and not the week before", async () => {
    const at = await her();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const monday = weekDrawnFor(new Date());
    await h.db
      .update(schema.scheduleProfiles)
      .set({ drawnFor: monday })
      .where(eq(schema.scheduleProfiles.userId, at.userId));
    const [profile] = await h.db
      .select({ id: schema.scheduleProfiles.id })
      .from(schema.scheduleProfiles)
      .where(eq(schema.scheduleProfiles.userId, at.userId));
    await h.db.insert(schema.scheduleTimeBlocks).values({
      profileId: profile.id,
      dayOfWeek: 'WEDNESDAY',
      startTime: '10:00',
      endTime: '12:00',
      activity: 'Dentist appointment',
      energyLevel: 3,
      adherence: 1,
      isRecurring: true,
      isDynamic: true,
    });
    const wednesday = dayjs.utc(monday).add(2, 'day').format('YYYY-MM-DD');
    const thisWeek = dayjs.tz(`${wednesday} 11:00`, 'America/Denver').toDate();
    const weekBefore = new Date(thisWeek.getTime() - 7 * DAY);

    expect(await schedule.doingAt(at.userId, at.companionId, thisWeek)).toBe(
      'Dentist appointment',
    );
    expect(await schedule.doingAt(at.userId, at.companionId, weekBefore)).toBe(
      'At the store',
    );
  });

  it('is nothing for somebody with no week', async () => {
    const { userId, companionId } = await h.somebody();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);

    expect(await schedule.doingAt(userId, companionId, WED_2PM)).toBeNull();
  });
});

describe('a picture from yesterday, through the gate', () => {
  it('passes for what she did that day, and not for what she did not', async () => {
    const at = await her();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    await h.db.insert(schema.dailyEvents).values({
      id: 'ev-beach',
      userId: at.userId,
      companionId: at.companionId,
      date: '2026-10-14',
      activity: 'Spent the afternoon at the reservoir with Maya',
      emotionalWeight: 5,
    });
    const taken = whenTaken('yesterday afternoon', THU_6PM, 'America/Denver')!;
    expect(taken.date).toBe('2026-10-14');

    const where = await whereSheWas(sources(schedule), at, taken, THU_6PM);

    expect(couldPhotograph('a pic at the reservoir', where)).toMatchObject({
      kind: 'doing',
    });
    expect(couldPhotograph('a pic at the beach in Malibu', where)).toBeNull();
  });

  it('passes for where she was on a trip then', async () => {
    const at = await her();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    await h.db.insert(schema.companionTrips).values({
      userId: at.userId,
      companionId: at.companionId,
      place: 'Lisbon, Portugal',
      timezone: 'Europe/Lisbon',
      why: 'a friend’s wedding',
      departsAt: new Date(WED_2PM.getTime() - 2 * DAY),
      returnsAt: new Date(WED_2PM.getTime() + 2 * HOUR),
      source: 'life',
    });
    const taken = whenTaken('yesterday afternoon', THU_6PM, 'America/Denver')!;

    const where = await whereSheWas(sources(schedule), at, taken, THU_6PM);

    expect(couldPhotograph('a photo of Lisbon', where)).not.toBeNull();
  });
});
