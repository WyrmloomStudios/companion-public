import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import * as schema from '../../db/schema';
import { DailyEventGenerator } from '../../src/director/generators/daily-event.generator';
import { StoryDirectorService } from '../../src/director/story-director.service';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

dayjs.extend(utc);
dayjs.extend(timezone);

let h: Harness;
const HOUR = 60 * 60 * 1000;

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
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

function director() {
  const trips = new TripsRepository(h.db);
  const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
  return new StoryDirectorService(
    h.db,
    { getActiveArcs: () => Promise.resolve([]) } as never,

    new DailyEventGenerator(
      h.db,
      {} as never,
      null as never,
      null as never,
      null as never,
      schedule,
      trips,
    ),
    schedule,
  );
}

async function today() {
  const { userId, companionId } = await h.somebody();
  await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId, companionId, timezone: 'America/Denver' });
  const date = dayjs().tz('America/Denver').format('YYYY-MM-DD');
  const event = (activity: string, startsAt: Date | null) => ({
    userId,
    companionId,
    date,
    activity,
    emotionalWeight: 3,
    startsAt,
  });
  await h.db
    .insert(schema.dailyEvents)
    .values([
      event('You burned the toast.', new Date(Date.now() - 2 * HOUR)),
      event('You went to pottery class.', new Date(Date.now() + 3 * HOUR)),
      event('You found a twenty in your coat.', null),
    ]);
  return { userId, companionId };
}

const told = (rows: { activity: string }[]) =>
  rows.map((r) => r.activity).sort();

describe('her day, as far as it has gone', () => {
  it('is all the chat is handed, and so all that is spent as offered', async () => {
    const { userId, companionId } = await today();
    const { dailyEvents } = await director().getLifeContext(
      userId,
      companionId,
    );
    expect(told(dailyEvents)).toEqual([
      'You burned the toast.',
      'You found a twenty in your coat.',
    ]);
  });

  it('is all she can text about first', async () => {
    const { userId, companionId } = await today();
    expect(told(await director().untoldEvents(userId, companionId))).toEqual([
      'You burned the toast.',
      'You found a twenty in your coat.',
    ]);
  });

  it('is all a picture of today can be of', async () => {
    const { userId, companionId } = await today();
    const activities = await director().eventsAt(
      userId,
      companionId,
      new Date(),
    );
    expect([...activities].sort()).toEqual([
      'You burned the toast.',
      'You found a twenty in your coat.',
    ]);
  });
});
