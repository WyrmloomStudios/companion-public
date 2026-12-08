import { eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { DailyEventGenerator } from '../../src/director/generators/daily-event.generator';
import { LifeRepository } from '../../src/life/life.repository';
import { MeetingsRepository } from '../../src/meetings/meetings.repository';
import { PeopleRepository } from '../../src/people/people.repository';
import { dateOf, dayNumber, HOME_SICK, offSick } from '../../src/body/body';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { blockAt, ScheduleService } from '../../src/schedule/schedule.service';
import { TripDoor } from '../../src/trips/trip-door.generator';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

dayjs.extend(utc);
dayjs.extend(timezone);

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

let h: Harness;
let trips: TripsRepository;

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

let n = 0;

async function sap(displayName: string | null = null) {
  const [user] = await h.db
    .insert(schema.users)
    .values({
      email: `trip-${++n}-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
      timezone: 'UTC',
      displayName,
    })
    .returning({ id: schema.users.id });
  const [companion] = await h.db
    .insert(schema.companions)
    .values({
      name: 'Sap',
      description: 'Somebody to test against.',
      whoIs: 'Sap works retail in Denver.',
      imageUrl: 'https://example.test/none.png',
      messageExampleCTA: 'Say something.',
      gender: 'female',
    })
    .returning({ id: schema.companions.id });
  const [profile] = await h.db
    .insert(schema.scheduleProfiles)
    .values({
      userId: user.id,
      companionId: companion.id,
      timezone: 'America/Denver',
    })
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
  return { userId: user.id, companionId: companion.id, profileId: profile.id };
}

const tokyo = (now: Date, from = -2 * DAY, to = 3 * DAY) => ({
  place: 'Tokyo, Japan',
  timezone: 'Asia/Tokyo',
  why: 'a work conference',
  departsAt: new Date(now.getTime() + from),
  returnsAt: new Date(now.getTime() + to),
});

function hourIn(zone: string, at: Date): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(at),
  );
}

describe('a sick day', () => {
  function sickNoon(userId: string, companionId: string): Date {
    const today = dayNumber(new Date().toISOString().slice(0, 10));
    for (let day = today; day < today + 800; day++) {
      if (offSick(`${userId}:${companionId}`, day)) {
        return new Date(`${dateOf(day)}T19:00:00Z`);
      }
    }
    throw new Error('no sick day in eight hundred');
  }

  it('sends her home for the day, and leaves rest and the other days alone', async () => {
    const { userId, companionId } = await sap();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const noon = sickNoon(userId, companionId);

    const clock = await schedule.clockAt(userId, companionId, noon);
    expect(clock?.sick).toBe(true);
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Denver',
      weekday: 'long',
    })
      .format(noon)
      .toUpperCase();
    const today = clock!.blocks.filter((b) => b.dayOfWeek === weekday);
    expect(today.map((b) => b.activity).sort()).toEqual(['Asleep', HOME_SICK]);
    const other = clock!.blocks.filter((b) => b.dayOfWeek !== weekday);
    expect(other.map((b) => b.activity)).toContain('At the store');

    let weeks = 1;
    while (
      offSick(
        `${userId}:${companionId}`,
        dayNumber(
          new Date(noon.getTime() + weeks * 7 * DAY).toISOString().slice(0, 10),
        ),
      )
    ) {
      weeks += 1;
    }
    const next = await schedule.clockAt(
      userId,
      companionId,
      new Date(noon.getTime() + weeks * 7 * DAY),
    );
    expect(next?.blocks.map((b) => b.activity)).not.toContain(HOME_SICK);
  });

  it('carries a sick day through its overnight block, and not the day before', async () => {
    const { userId, companionId, profileId } = await sap();

    await h.db
      .delete(schema.scheduleTimeBlocks)
      .where(eq(schema.scheduleTimeBlocks.profileId, profileId));
    await h.db.insert(schema.scheduleTimeBlocks).values(
      DAYS.flatMap((dayOfWeek) => [
        {
          profileId,
          dayOfWeek,
          startTime: '22:00',
          endTime: '02:00',
          activity: 'Working the bar',
          energyLevel: 4,
          adherence: 1,
          isRecurring: true,
          isDynamic: false,
        },
        {
          profileId,
          dayOfWeek,
          startTime: '03:00',
          endTime: '08:00',
          activity: 'Asleep',
          energyLevel: 1,
          adherence: 1,
          isRecurring: true,
          isDynamic: false,
        },
      ]),
    );
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const key = `${userId}:${companionId}`;
    const today = dayNumber(new Date().toISOString().slice(0, 10));
    let sickDay = today;
    while (!(offSick(key, sickDay) && !offSick(key, sickDay - 1))) {
      sickDay += 1;
    }
    const at = (day: number, hhmm: string) =>
      dayjs.tz(`${dateOf(day)} ${hhmm}`, 'America/Denver');
    const doing = async (day: number, hhmm: string) => {
      const when = at(day, hhmm);
      const clock = await schedule.clockAt(userId, companionId, when.toDate());
      return blockAt(clock!.blocks, when)?.block.activity;
    };

    expect(await doing(sickDay, '01:00')).toBe('Working the bar');

    expect(await doing(sickDay, '23:00')).toBe(HOME_SICK);

    expect(await doing(sickDay + 1, '01:00')).toBe(HOME_SICK);
  });

  it('is not a sick day on a trip', async () => {
    const { userId, companionId } = await sap();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const noon = sickNoon(userId, companionId);
    await trips.plan(userId, companionId, tokyo(noon), 'life');

    const clock = await schedule.clockAt(userId, companionId, noon);
    expect(clock?.sick).toBe(false);
    expect(clock?.blocks.map((b) => b.activity)).not.toContain(HOME_SICK);
  });
});

describe('her clock and week on a trip', () => {
  it('are home before she leaves and the place while she is there', async () => {
    const { userId, companionId } = await sap();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const now = new Date();
    await trips.plan(userId, companionId, tokyo(now), 'life');

    const before = await schedule.clockAt(
      userId,
      companionId,
      new Date(now.getTime() - 3 * DAY),
    );
    expect(before?.timezone).toBe('America/Denver');
    expect(before?.trip).toBeNull();

    const during = await schedule.clockAt(userId, companionId, now);
    expect(during?.timezone).toBe('Asia/Tokyo');
    expect(during?.homeTimezone).toBe('America/Denver');
    expect(during?.blocks.map((b) => b.activity)).not.toContain('At the store');
    expect(during?.blocks.map((b) => b.activity)).toContain(
      'Away in Tokyo, Japan, for a work conference',
    );

    expect(await schedule.timezoneOf(userId, companionId)).toBe('Asia/Tokyo');

    expect(await schedule.homeTimezoneOf(userId, companionId)).toBe(
      'America/Denver',
    );
    const rest = await schedule.restingNow(userId, companionId);
    expect(rest.homeTimezone).toBe('America/Denver');
  });

  it('decide when she is asleep: by Tokyo hours, not Denver ones', async () => {
    const { userId, companionId } = await sap();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const now = new Date();
    await trips.plan(userId, companionId, tokyo(now), 'life');

    const rest = await schedule.restingNow(userId, companionId);
    const hour = hourIn('Asia/Tokyo', new Date());
    expect(rest.timezone).toBe('Asia/Tokyo');
    expect(rest.localHour).toBe(hour);
    expect(rest.resting).toBe(hour < 8);
  });

  it('reach the cached state the moment she leaves, with nothing written then', async () => {
    const { userId, companionId } = await sap();
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const now = new Date();

    const home = await schedule.getScheduleState(userId, companionId);
    expect(home.timezone).toBe('America/Denver');
    expect(home.away).toBeNull();

    const planned = await trips.plan(userId, companionId, tokyo(now), 'life');
    if (!planned.ok) throw new Error('expected a trip');

    const away = await schedule.getScheduleState(userId, companionId);
    expect(away.timezone).toBe('Asia/Tokyo');
    expect(away.away).toBe(planned.trip.id);
    if (away.current) {
      expect(away.current.activity).not.toBe('At the store');
    }
  });
});

describe('planning a trip', () => {
  it('will not put her in two places at once', async () => {
    const { userId, companionId } = await sap();
    const now = new Date();
    const first = await trips.plan(
      userId,
      companionId,
      tokyo(now, DAY, 4 * DAY),
      'life',
    );
    expect(first.ok).toBe(true);

    const clash = await trips.plan(
      userId,
      companionId,
      tokyo(now, 3 * DAY, 6 * DAY),
      'chat',
    );
    expect(clash).toMatchObject({ ok: false, reason: 'overlaps' });

    const after = await trips.plan(
      userId,
      companionId,
      tokyo(now, 4 * DAY, 6 * DAY),
      'chat',
    );
    expect(after.ok).toBe(true);
  });
});

describe('the overnight door', () => {
  const door = (reply: string) => {
    const prompts: string[] = [];
    const llm = {
      chat: (_s: string, messages: { content: string }[]) => {
        prompts.push(messages[0].content);
        return Promise.resolve(reply);
      },
    };
    return {
      prompts,
      door: new TripDoor(
        h.db,
        {} as never,
        new LifeRepository(h.db),
        llm as never,
        trips,
      ),
    };
  };
  const going = (why = "your cousin's wedding") =>
    JSON.stringify({
      going: true,
      place: 'Lisbon, Portugal',
      timezone: 'Europe/Lisbon',
      why,
      leaves_in_days: 5,
      nights: 3,
    });

  it('plans a trip from her life, then leaves her be while one is planned', async () => {
    const { userId, companionId } = await sap();
    const { door: d, prompts } = door(going());
    const now = new Date();

    expect(await d.knock(userId, companionId, now)).toBe('planned');
    const next = await trips.next(userId, companionId, now);
    expect(next).toMatchObject({
      place: 'Lisbon, Portugal',
      timezone: 'Europe/Lisbon',
      source: 'life',
    });
    expect(next!.departsAt.getTime() - now.getTime()).toBeGreaterThan(4 * DAY);

    expect(await d.knock(userId, companionId, now)).toBe('skipped');
    expect(prompts).toHaveLength(1);
  });

  it('keeps nothing that names the user', async () => {
    const { userId, companionId } = await sap('Robin');
    const { door: d } = door(going('a weekend visiting Robin'));
    expect(await d.knock(userId, companionId, new Date())).toBe('failed');
    expect(await trips.next(userId, companionId, new Date())).toBeNull();
  });

  it('takes no for an answer', async () => {
    const { userId, companionId } = await sap();
    const { door: d } = door('{"going": false}');
    expect(await d.knock(userId, companionId, new Date())).toBe('none');
  });

  it('does not ask a companion whose clock is the user’s', async () => {
    const { userId, companionId } = await sap();
    await h.db
      .update(schema.companions)
      .set({ name: 'Maze' })
      .where(eq(schema.companions.id, companionId));
    const { door: d, prompts } = door(going());
    expect(await d.knock(userId, companionId, new Date())).toBe('skipped');
    expect(prompts).toHaveLength(0);
  });
});

describe('a day while she is away', () => {
  it('happens there, on the trip week, and is told not to invent travel', async () => {
    const { userId, companionId } = await sap();
    const now = new Date();
    await trips.plan(userId, companionId, tokyo(now), 'life');

    const prompts: string[] = [];
    const llm = {
      chat: (_s: string, messages: { content: string }[]) => {
        prompts.push(messages[0].content);
        return Promise.resolve('[]');
      },
    };
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const days = new DailyEventGenerator(
      h.db,
      llm as never,
      new LifeRepository(h.db),
      new PeopleRepository(h.db),
      new MeetingsRepository(h.db),
      schedule,
      trips,
    );

    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Denver',
    }).format(now);
    await days.generateAndStore(userId, companionId, 'America/Denver', today);

    const [prompt] = prompts;
    expect(prompt).toContain(
      'TRAVEL: they are away in Tokyo, Japan, for a work conference',
    );
    expect(prompt).toContain('Away in Tokyo, Japan, for a work conference');
    expect(prompt).not.toContain('At the store');
    expect(prompt).toContain('never invent a trip');
  });

  it('starts each event on the trip clock, which only the day knows', async () => {
    const { userId, companionId } = await sap();
    const now = new Date();
    await trips.plan(userId, companionId, tokyo(now), 'life');
    const llm = {
      chat: () =>
        Promise.resolve(
          '[{"activity": "You found a ramen place near the venue.", "from": "19:30", "until": "20:30", "emotionalWeight": 3}, {"activity": "You slept badly in the hotel.", "emotionalWeight": 2}]',
        ),
    };
    const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
    const days = new DailyEventGenerator(
      h.db,
      llm as never,
      new LifeRepository(h.db),
      new PeopleRepository(h.db),
      new MeetingsRepository(h.db),
      schedule,
      trips,
    );
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Denver',
    }).format(now);
    const rows = await days.generateAndStore(
      userId,
      companionId,
      'America/Denver',
      today,
    );
    const ramen = rows.find((r) => r.activity.includes('ramen'));

    expect(ramen?.startsAt?.toISOString()).toBe(
      dayjs.tz(`${today} 19:30`, 'Asia/Tokyo').toISOString(),
    );
    expect(rows.find((r) => r.activity.includes('slept'))?.startsAt).toBeNull();
  });
});
