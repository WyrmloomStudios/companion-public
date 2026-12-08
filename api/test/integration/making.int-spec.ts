import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { and, eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { COMPANION_PERSONAS } from '../../src/companions/companion-persona';
import { DailyEventGenerator } from '../../src/director/generators/daily-event.generator';
import { LifeRepository } from '../../src/life/life.repository';
import { MakingRepository } from '../../src/making/making.repository';
import { MakingService } from '../../src/making/making.service';
import { MeetingsRepository } from '../../src/meetings/meetings.repository';
import { PeopleRepository } from '../../src/people/people.repository';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

dayjs.extend(utc);
dayjs.extend(timezone);

let h: Harness;
const ZONE = 'America/Denver';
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
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

const DRAFT_ONE = [
  'Open: Hollow (slow, let the drone sit)',
  'Ash Road',
  'The Lantern Song',
  'Mercy, cut the second verse',
  'Close: Long Water',
].join('\n');
const DRAFT_TWO = [
  'Open: Hollow (slow, let the drone sit)',
  'Ash Road',
  'Bitter Creek (new, for the sag)',
  'The Lantern Song',
  'Close: Long Water',
].join('\n');

async function margo() {
  const { userId, companionId } = await h.somebody();
  const persona = {
    ...COMPANION_PERSONAS.Margo,
    makes: (COMPANION_PERSONAS.Margo.makes ?? []).map((c) => ({
      ...c,
      perWeek: 7,
    })),
  };
  await h.db
    .update(schema.companions)
    .set({ name: 'Margo', persona })
    .where(eq(schema.companions.id, companionId));
  const [profile] = await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId, companionId, timezone: ZONE })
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
        startTime: '10:00',
        endTime: '17:00',
        activity: 'At the record store',
        energyLevel: 3,
        adherence: 1,
        isRecurring: true,
        isDynamic: false,
      },
    ]),
  );
  return { userId, companionId };
}

function world(sessions: string[]) {
  const prompts: string[] = [];
  const llm = {
    chat: (_s: string, messages: { content: string }[]) => {
      const content = messages[0].content;
      prompts.push(content);
      if (content.startsWith('You are writing the work of somebody')) {
        const body = sessions.shift() ?? DRAFT_TWO;
        return Promise.resolve(
          JSON.stringify({
            title: 'The set list for the Dante show',
            premise: 'Nine songs for Thursday',
            body,
            take: 'You think the middle still sags.',
            pride: 'unsure',
            done: false,
          }),
        );
      }
      return Promise.resolve(
        JSON.stringify([
          {
            activity: 'You sold a man three Townes Van Zandt records.',
            from: '12:00',
            until: '12:30',
            emotionalWeight: 3,
          },
        ]),
      );
    },
  };
  const trips = new TripsRepository(h.db);
  const schedule = new ScheduleService(h.db, memoryRedis() as never, trips);
  const repo = new MakingRepository(h.db);
  const making = new MakingService(repo, llm as never);
  const days = new DailyEventGenerator(
    h.db,
    llm as never,
    new LifeRepository(h.db),
    new PeopleRepository(h.db),
    new MeetingsRepository(h.db),
    schedule,
    trips,
    undefined,
    making,
  );
  return { days, making, repo, prompts };
}

const sessionsOf = (userId: string, companionId: string) =>
  h.db
    .select()
    .from(schema.makingSessions)
    .where(
      and(
        eq(schema.makingSessions.userId, userId),
        eq(schema.makingSessions.companionId, companionId),
      ),
    );

describe('a day with time on her work', () => {
  it('writes the session into the day, apart, and its draft off the turn', async () => {
    const { userId, companionId } = await margo();
    const w = world([DRAFT_ONE]);
    const date = dayjs().tz(ZONE).format('YYYY-MM-DD');

    const events = await w.days.generateAndStore(
      userId,
      companionId,
      ZONE,
      date,
    );
    const dayPrompt = w.prompts.find((p) =>
      p.startsWith('You are generating small realistic daily life events'),
    );
    expect(dayPrompt).toMatch(
      /From \d\d:\d\d to \d\d:\d\d you work on the set list/,
    );

    const session = events.find((e) => e.craftId === 'margo-setlist');
    expect(session?.activity).toMatch(
      /^You spent an hour.* on the set list\.$/,
    );
    expect(session?.emotionalWeight).toBe(3);

    expect(session?.startsAt?.toISOString()).toBe(
      dayjs.tz(`${date} ${session?.untilTime}`, ZONE).toISOString(),
    );

    await w.making.settled();
    const [row] = await sessionsOf(userId, companionId);
    expect(row).toMatchObject({
      status: 'written',
      version: 1,
      body: DRAFT_ONE,
      pride: 'unsure',
      eventId: session?.id,
    });
    const projects = await h.db
      .select()
      .from(schema.companionProjects)
      .where(eq(schema.companionProjects.companionId, companionId));
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      craftId: 'margo-setlist',
      title: 'The set list for the Dante show',
      status: 'active',
    });
  });

  it('writes one draft however many times the day is written', async () => {
    const { userId, companionId } = await margo();
    const w = world([DRAFT_ONE, DRAFT_TWO]);
    const date = dayjs().tz(ZONE).format('YYYY-MM-DD');
    await w.days.generateAndStore(userId, companionId, ZONE, date);
    await w.days.generateAndStore(userId, companionId, ZONE, date);
    await w.making.settled();
    expect(await sessionsOf(userId, companionId)).toHaveLength(1);
  });

  it('revises the last draft the next day, in the same project', async () => {
    const { userId, companionId } = await margo();
    const w = world([DRAFT_ONE, DRAFT_TWO]);
    const today = dayjs().tz(ZONE);
    await w.days.generateAndStore(
      userId,
      companionId,
      ZONE,
      today.subtract(1, 'day').format('YYYY-MM-DD'),
    );
    await w.making.settled();
    await w.days.generateAndStore(
      userId,
      companionId,
      ZONE,
      today.format('YYYY-MM-DD'),
    );
    await w.making.settled();

    const rows = (await sessionsOf(userId, companionId)).sort(
      (a, b) => (a.version ?? 0) - (b.version ?? 0),
    );
    expect(rows.map((r) => [r.status, r.version, r.body])).toEqual([
      ['written', 1, DRAFT_ONE],
      ['written', 2, DRAFT_TWO],
    ]);
    expect(rows[0].projectId).toBe(rows[1].projectId);
    const second = w.prompts.filter((p) =>
      p.startsWith('You are writing the work of somebody'),
    )[1];
    expect(second).toContain(DRAFT_ONE);
  });
});

describe('her work, as hers to show', () => {
  it('is nothing until a session is over, then the draft, shown once', async () => {
    const { userId, companionId } = await margo();
    const w = world([DRAFT_ONE]);
    const date = dayjs().tz(ZONE).format('YYYY-MM-DD');
    await w.days.generateAndStore(userId, companionId, ZONE, date);
    await w.making.settled();
    const [row] = await sessionsOf(userId, companionId);
    const pair = { userId, companionId };

    const before = new Date(row.endsAt.getTime() - 60_000);
    const after = new Date(row.endsAt.getTime() + 60_000);
    expect(await w.repo.view(pair, before)).toBeNull();
    expect(await w.repo.showable(pair, row.id, before)).toBeNull();

    const view = await w.repo.view(pair, after);
    expect(view).toMatchObject({
      sessionId: row.id,
      sessions: 1,
      visible: { pride: 'unsure', shownAt: null },
    });
    expect(await w.repo.showable(pair, row.id, after)).toEqual({
      id: row.id,
      body: DRAFT_ONE,
    });

    const other = await h.somebody();
    expect(await w.repo.showable(other, row.id, after)).toBeNull();

    await h.db.transaction((tx) => w.repo.markShown(tx, row.id, after));
    expect(await w.repo.showable(pair, row.id, after)).toBeNull();
    expect((await w.repo.view(pair, after))?.visible?.shownAt).toBeInstanceOf(
      Date,
    );
  });

  it('is never time on her work on a trip', async () => {
    const { userId, companionId } = await margo();
    const w = world([]);
    const plan = await w.making.planFor(
      { userId, companionId },
      dayjs().tz(ZONE).format('YYYY-MM-DD'),
      [{ ...COMPANION_PERSONAS.Margo.makes![0], perWeek: 7 }],
      { blocks: [], trip: { id: 'trip' } },
      [],
      new Date(),
    );
    expect(plan?.slot).toBeNull();
    expect(plan?.line).toContain('You do not work on the set list today');
  });
});
