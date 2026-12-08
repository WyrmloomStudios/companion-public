import { and, eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { PairResetRepository } from '../../src/conversations/reset.repository';
import { randomUUID } from 'crypto';

import { LifeChange } from '../../src/life/life';
import { LifeRepository } from '../../src/life/life.repository';
import { WeekSeeder } from '../../src/director/week-seeder';
import { WeeklyScheduleGenerator } from '../../src/director/generators/weekly-schedule.generator';
import { MeetingGenerator } from '../../src/meetings/meeting.generator';
import { LOOK_BUDGET_MS } from '../../src/meetings/meetings';
import {
  groupContact,
  MeetingsRepository,
} from '../../src/meetings/meetings.repository';
import { GroupsRepository } from '../../src/groups/groups.repository';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let h: Harness;
let meetings: MeetingsRepository;

beforeAll(async () => {
  h = await harness();
  meetings = new MeetingsRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

let n = 0;

async function world(name = 'Earth'): Promise<string> {
  const [row] = await h.db
    .insert(schema.worlds)
    .values({
      name: `${name}-${++n}`,
      description: 'The ordinary world.',
      worldRules: 'Nothing supernatural.',
      eventGuidelines: 'Everyday life.',
      arcGuidelines: 'Ordinary arcs.',
    })
    .returning({ id: schema.worlds.id });
  return row.id;
}

async function user(): Promise<string> {
  const [row] = await h.db
    .insert(schema.users)
    .values({
      email: `meet-${++n}-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
      timezone: 'UTC',
    })
    .returning({ id: schema.users.id });
  return row.id;
}

async function companion(name: string, worldId: string): Promise<string> {
  const [row] = await h.db
    .insert(schema.companions)
    .values({
      name: `${name}`,
      description: 'Somebody to test against.',
      whoIs: `${name} is a person. Lives nearby.`,
      imageUrl: 'https://example.test/none.png',
      messageExampleCTA: 'Say something.',
      gender: 'female',
      worldId,
    })
    .returning({ id: schema.companions.id });
  return row.id;
}

async function relationship(
  userId: string,
  companionId: string,
  fact: string,
  now: Date,
): Promise<string> {
  const [conversation] = await h.db
    .insert(schema.conversations)
    .values({
      userId,
      companionId,
      createdAt: new Date(now.getTime() - 30 * DAY),
    })
    .returning({ id: schema.conversations.id });
  await h.db.insert(schema.messages).values({
    conversationId: conversation.id,
    role: 'user',
    content: 'hey you',
    createdAt: new Date(now.getTime() - 2 * HOUR),
  });
  await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId, companionId, timezone: 'UTC' });
  await new LifeRepository(h.db).ensureSeeded(userId, companionId, [fact]);
  return conversation.id;
}

function model(reply: (prompt: string) => Promise<string> | string) {
  const prompts: string[] = [];
  return {
    prompts,
    llm: {
      chat: async (_system: string, messages: { content: string }[]) => {
        prompts.push(messages[0].content);
        return reply(messages[0].content);
      },
    },
  };
}

function yes(a: string, b: string, hoursAgo = 5): string {
  const side = (other: string) => ({
    knows_as: 'someone from the climbing gym',
    took_to: 'a little',
    trust: 'inclined',
    friction: 'none',
    take: `You liked how calmly ${other} worked the problem.`,
  });
  return JSON.stringify({
    met: true,
    hours_ago: hoursAgo,
    grounds: { [a]: ['F1'], [b]: ['F1'] },
    summary: `${a} and ${b} were on the same bouldering problem at Summit Gym and swapped beta for a few minutes.`,
    [a]: side(b),
    [b]: side(a),
  });
}

function generator(llm: unknown): MeetingGenerator {
  const looks = new MeetingGenerator(
    h.db,
    meetings,
    llm as never,
    new LifeRepository(h.db),
    new ScheduleService(h.db, {} as never, new TripsRepository(h.db)),
    new WeekSeeder(
      h.db,
      new WeeklyScheduleGenerator(h.db, {
        forget: () => Promise.resolve(),
      } as never),
    ),
  );

  looks.drawn = () => [new Date(0), new Date(8.64e15)];
  return looks;
}

async function placed(
  userId: string,
  companionId: string,
  fact: string,
  now: Date,
  daysAgo = 3,
): Promise<void> {
  await h.db.insert(schema.scheduleProfiles).values({
    userId,
    companionId,
    timezone: 'UTC',
    createdAt: new Date(now.getTime() - daysAgo * DAY),
  });
  await new LifeRepository(h.db).ensureSeeded(userId, companionId, [fact]);
}

async function setup(now: Date) {
  const earth = await world();
  const u = await user();
  const sap = await companion('Sap', earth);
  const dawn = await companion('Dawn', earth);
  const sapConversation = await relationship(
    u,
    sap,
    'You climb at Summit Gym in Denver.',
    now,
  );
  const dawnConversation = await relationship(
    u,
    dawn,
    'You boulder at Summit Gym when you are in Denver for work.',
    now,
  );
  return { earth, u, sap, dawn, sapConversation, dawnConversation };
}

const NOW = new Date();

describe('a meeting', () => {
  it('is written once, read by both, with each read kept to its own side', async () => {
    const { u, sap, dawn } = await setup(NOW);
    const { llm, prompts } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap'),
    );

    expect(await generator(llm).lookFor(u, NOW)).toBe('met');
    expect(prompts).toHaveLength(1);

    expect(prompts[0]).toContain('You climb at Summit Gym in Denver.');

    const stories = await h.db.select().from(schema.companionStories);
    expect(stories).toHaveLength(1);
    expect(stories[0].kind).toBe('met');
    expect(
      Math.abs(stories[0].happenedAt.getTime() - (NOW.getTime() - 5 * HOUR)),
    ).toBeLessThan(1000);

    const regard = await h.db.select().from(schema.companionRegard);
    expect(regard).toHaveLength(2);
    for (const r of regard) {
      expect(r.closeness).toBeCloseTo(0.05);
      expect(r.trust).toBeCloseTo(0.15);
      expect(r.tension).toBe(0);
    }

    const sapSees = await meetings.metBy(u, sap);
    const dawnSees = await meetings.metBy(u, dawn);
    expect(sapSees.map((m) => m.name)).toEqual(['Dawn']);
    expect(dawnSees.map((m) => m.name)).toEqual(['Sap']);
    expect(sapSees[0].summary).toBe(dawnSees[0].summary);

    expect(sapSees[0].take).toBe(
      'You liked how calmly Dawn worked the problem.',
    );
    expect(dawnSees[0].take).toBe(
      'You liked how calmly Sap worked the problem.',
    );
  });

  it('is one look a night, however many instances try', async () => {
    const { u } = await setup(NOW);
    const { llm, prompts } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap'),
    );
    const results = await Promise.all([
      generator(llm).lookFor(u, NOW),
      generator(llm).lookFor(u, NOW),
    ]);
    expect(results.sort()).toEqual(['met', 'none']);
    expect(prompts).toHaveLength(1);
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(1);
  });

  it("is nothing in another user's world", async () => {
    const { u, sap } = await setup(NOW);
    const other = await user();
    const { llm } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap'),
    );
    expect(await generator(llm).lookFor(u, NOW)).toBe('met');
    expect(await meetings.metBy(other, sap)).toEqual([]);
  });
});

describe('somebody the user never talked to', () => {
  async function scene() {
    const earth = await world();
    const u = await user();
    const sap = await companion('Sap', earth);
    const akiko = await companion('Akiko', earth);
    await relationship(u, sap, 'You climb at Summit Gym in Denver.', NOW);
    return { earth, u, sap, akiko };
  }
  const either = (prompt: string) =>
    prompt.indexOf('SAP') < prompt.indexOf('AKIKO')
      ? yes('Sap', 'Akiko')
      : yes('Akiko', 'Sap');
  const conversationsOf = (userId: string, companionId: string) =>
    h.db
      .select()
      .from(schema.conversations)
      .where(
        and(
          eq(schema.conversations.userId, userId),
          eq(schema.conversations.companionId, companionId),
        ),
      );

  it('is given a place in the world a night before they can meet anybody', async () => {
    const { u, sap, akiko, earth } = await scene();

    const zed = await companion('Zed', earth);
    const { llm, prompts } = model(either);

    expect(await meetings.usersToLook(NOW)).toEqual([u]);
    expect(await generator(llm).lookFor(u, NOW)).toBe('none');
    expect(prompts).toHaveLength(0);

    const weeks = await h.db
      .select({ companionId: schema.scheduleProfiles.companionId })
      .from(schema.scheduleProfiles)
      .where(eq(schema.scheduleProfiles.userId, u));

    expect(weeks.map((w) => w.companionId).sort()).toEqual([akiko, sap].sort());
    expect(weeks.some((w) => w.companionId === zed)).toBe(false);

    expect(await conversationsOf(u, akiko)).toHaveLength(0);
    expect(
      (await meetings.strangers(u, NOW))
        .map((x) => `${x.companionId === zed ? 'Zed' : 'Akiko'} ${x.placed}`)
        .sort(),
    ).toEqual(['Akiko true', 'Zed false']);
  });

  it('is never somebody with no week to read their days by', async () => {
    const { u, earth, akiko } = await scene();
    await placed(u, akiko, 'You boulder at Summit Gym after work.', NOW);

    const zed = await companion('Zed', earth);
    await h.db.insert(schema.conversations).values({
      userId: u,
      companionId: zed,
      createdAt: new Date(NOW.getTime() - 60 * DAY),
    });
    for (const r of [0, 0.99]) {
      const claim = await meetings.claim(u, NOW, () => r);
      expect([claim!.first.name, claim!.second.name].sort()).toEqual([
        'Akiko',
        'Sap',
      ]);

      await h.db.delete(schema.worldLookBudget);
      await h.db.delete(schema.companionPairLooks);
    }
  });

  it('is given the life they start with, even when that failed the night their week was made', async () => {
    const { u, akiko } = await scene();
    await h.db
      .update(schema.companions)
      .set({
        persona: {
          identity: '31, a climbing instructor',
          summary: [],
          origin: { place: 'Denver', formed: [] },
          life: ['You teach climbing at Summit Gym.'],
        } as never,
      })
      .where(eq(schema.companions.id, akiko));

    await h.db.insert(schema.scheduleProfiles).values({
      userId: u,
      companionId: akiko,
      timezone: 'UTC',
      createdAt: new Date(NOW.getTime() - 3 * DAY),
    });
    const { llm } = model(() => '{"met": false, "why": "no"}');
    await generator(llm).lookFor(u, NOW);
    const life = await new LifeRepository(h.db).load(u, akiko);
    expect(life.facts.map((f) => f.detail)).toEqual([
      'You teach climbing at Summit Gym.',
    ]);
  });

  it('meets somebody the user talks to, within the time they have been there', async () => {
    const { u, sap, akiko } = await scene();
    await placed(u, akiko, 'You boulder at Summit Gym after work.', NOW, 1);
    const { llm, prompts } = model(either);

    expect(await generator(llm).lookFor(u, NOW)).toBe('met');

    expect(prompts[0]).toContain('between 1 and 23 hours ago');
    expect((await meetings.metBy(u, sap)).map((m) => m.name)).toEqual([
      'Akiko',
    ]);
    expect((await meetings.metBy(u, akiko)).map((m) => m.name)).toEqual([
      'Sap',
    ]);
    expect(await conversationsOf(u, akiko)).toHaveLength(0);
  });

  it('is never met by somebody the user has not heard from lately either', async () => {
    const earth = await world();
    const u = await user();
    const akiko = await companion('Akiko', earth);
    const nour = await companion('Nour', earth);
    await placed(u, akiko, 'You boulder at Summit Gym.', NOW);
    await placed(u, nour, 'You climb at Summit Gym.', NOW);
    const { llm, prompts } = model(() => yes('Akiko', 'Nour'));
    expect(await meetings.usersToLook(NOW)).toEqual([]);
    expect(await generator(llm).lookFor(u, NOW)).toBe('none');
    expect(prompts).toHaveLength(0);
  });

  it('reset while the model is thinking leaves nothing behind', async () => {
    const { u, sap, akiko } = await scene();
    await placed(u, akiko, 'You boulder at Summit Gym after work.', NOW);
    const { llm } = model(async (prompt) => {
      await new PairResetRepository(h.db).wipe(u, akiko);
      return either(prompt);
    });
    expect(await generator(llm).lookFor(u, NOW)).toBe('stale');
    expect(await meetings.metBy(u, sap)).toEqual([]);
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
  });

  it('is held back by a reset of them under way, and then is gone', async () => {
    const { u, sap, akiko } = await scene();
    await placed(u, akiko, 'You boulder at Summit Gym after work.', NOW);
    const claim = await meetings.claim(u, NOW);
    if (!claim) throw new Error('expected a claim');

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let deleted!: () => void;
    const underWay = new Promise<void>((resolve) => (deleted = resolve));
    const reset = h.other.transaction(async (tx) => {
      await tx
        .delete(schema.scheduleProfiles)
        .where(
          and(
            eq(schema.scheduleProfiles.userId, u),
            eq(schema.scheduleProfiles.companionId, akiko),
          ),
        );
      deleted();
      await held;
      await tx
        .delete(schema.companionPairLooks)
        .where(eq(schema.companionPairLooks.userId, u));
    });
    await underWay;

    const side = {
      knowsAs: 'someone from the gym',
      take: 'You liked them.',
      regard: { closeness: 0.05, trust: 0, tension: 0 },
    };
    const committing = meetings.commit(
      claim,
      {
        happenedAt: new Date(NOW.getTime() - 5 * HOUR),
        summary: 'Sap and Akiko were on the same wall at Summit Gym.',
        first: side,
        second: side,
      },
      NOW,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    const [result] = await Promise.all([committing, reset]);

    expect(result).toBe('stale');
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
    expect(await meetings.metBy(u, sap)).toEqual([]);
  });

  it('is gone with a reset of them between the claim and the commit', async () => {
    const { u, sap, akiko } = await scene();
    await placed(u, akiko, 'You boulder at Summit Gym after work.', NOW);
    const claim = await meetings.claim(u, NOW);
    expect(claim).not.toBeNull();
    const theirs = [claim!.first, claim!.second].find(
      (p) => p.companionId === akiko,
    )!;
    expect(theirs).toMatchObject({ conversationId: null, lately: false });
    expect(theirs.profileId).not.toBeNull();

    await new PairResetRepository(h.db).wipe(u, akiko);
    const side = {
      knowsAs: 'someone from the gym',
      take: 'You liked them.',
      regard: { closeness: 0.05, trust: 0.15, tension: 0 },
    };
    expect(
      await meetings.commit(
        claim!,
        {
          happenedAt: new Date(NOW.getTime() - 5 * HOUR),
          summary: 'Sap and Akiko were on the same wall at Summit Gym.',
          first: side,
          second: side,
        },
        NOW,
      ),
    ).toBe('stale');
    expect(await meetings.metBy(u, sap)).toEqual([]);
  });
});

describe('what their days already say', () => {
  async function busy(userId: string, sap: string) {
    const at = (minutes: number) =>
      new Date(NOW.getTime() - 5 * HOUR + minutes * 60_000);
    const hhmm = (d: Date) => d.toISOString().slice(11, 16);
    await h.db.insert(schema.dailyEvents).values({
      userId,
      companionId: sap,
      date: at(-30).toISOString().slice(0, 10),
      activity: 'You worked the register through the evening rush.',
      emotionalWeight: 3,
      fromTime: hhmm(at(-30)),
      untilTime: hhmm(at(30)),
    });
  }

  it('is never a meeting on top of it', async () => {
    const { u, sap } = await setup(NOW);
    await busy(u, sap);
    const { llm, prompts } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap'),
    );
    expect(await generator(llm).lookFor(u, NOW)).toBe('failed');

    expect(prompts[0]).toMatch(
      /D1\. (today|yesterday) \d\d:\d\d-\d\d:\d\d: You worked the register/,
    );
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
  });

  it('is a meeting there, when that is where it happened', async () => {
    const { u, sap } = await setup(NOW);
    await busy(u, sap);
    const { llm } = model((prompt) => {
      const answer = JSON.parse(
        prompt.indexOf('SAP') < prompt.indexOf('DAWN')
          ? yes('Sap', 'Dawn')
          : yes('Dawn', 'Sap'),
      ) as { grounds: Record<string, string[]> };
      answer.grounds.Sap = ['D1'];
      return JSON.stringify(answer);
    });
    expect(await generator(llm).lookFor(u, NOW)).toBe('met');
  });
});

describe('what their days already say, read as they were', () => {
  it('in the clock she kept that day, though she is somewhere else now', async () => {
    const { u, sap } = await setup(NOW);

    await h.db
      .update(schema.scheduleProfiles)
      .set({ timezone: 'America/Denver' })
      .where(eq(schema.scheduleProfiles.companionId, sap));
    await new TripsRepository(h.db).plan(
      u,
      sap,
      {
        place: 'Tokyo, Japan',
        timezone: 'Asia/Tokyo',
        why: 'a climbing trip',
        departsAt: new Date(NOW.getTime() - 3 * HOUR),
        returnsAt: new Date(NOW.getTime() + 5 * DAY),
      },
      'life',
    );

    const then = new Date(NOW.getTime() - 20 * HOUR);
    const denver = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Denver',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      })
        .format(d)
        .replace(',', '');
    const [date, from] = denver(new Date(then.getTime() - 30 * 60_000)).split(
      ' ',
    );
    const [, until] = denver(new Date(then.getTime() + 30 * 60_000)).split(' ');
    await h.db.insert(schema.dailyEvents).values({
      userId: u,
      companionId: sap,
      date,
      activity: 'You covered the front desk for a sick coworker.',
      emotionalWeight: 3,
      fromTime: from,
      untilTime: until,
    });
    const { llm } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn', 20)
        : yes('Dawn', 'Sap', 20),
    );
    expect(await generator(llm).lookFor(u, NOW)).toBe('failed');
  });

  it('and a night that began the day before yesterday', async () => {
    const tomorrow = new Date(NOW.getTime() + DAY);
    const at = new Date(`${tomorrow.toISOString().slice(0, 10)}T00:50:00Z`);
    const { u, sap } = await setup(at);
    const twoBack = new Date(at.getTime() - 2 * DAY).toISOString().slice(0, 10);
    await h.db.insert(schema.dailyEvents).values({
      userId: u,
      companionId: sap,
      date: twoBack,
      activity: 'You closed the bar with your coworkers.',
      emotionalWeight: 3,
      fromTime: '23:00',
      untilTime: '01:00',
    });

    const { llm } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn', 24)
        : yes('Dawn', 'Sap', 24),
    );
    expect(await generator(llm).lookFor(u, at)).toBe('failed');
  });
});

describe('the week redrawn while the model thinks', () => {
  it('is not checked against the new week', async () => {
    const { u, sap } = await setup(NOW);
    const { llm } = model(async (prompt) => {
      await h.db
        .update(schema.scheduleProfiles)
        .set({ drawnFor: '2026-01-05' })
        .where(eq(schema.scheduleProfiles.companionId, sap));
      return prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap');
    });
    expect(await generator(llm).lookFor(u, NOW)).toBe('failed');
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
  });
});

describe('the week their blocks describe', () => {
  it('bounds how long ago a meeting may have been', async () => {
    const { u } = await setup(NOW);
    const { llm, prompts } = model(() => '{"met": false, "why": "no"}');
    const looks = generator(llm);

    looks.drawn = () => [new Date(0), new Date(NOW.getTime() - 3 * HOUR)];
    expect(await looks.lookFor(u, NOW)).toBe('no');
    expect(prompts[0]).toContain('between 4 and');
  });

  it('shows no plan for a day whose blocks are another week’s', async () => {
    const { u, sap } = await setup(NOW);
    const [profile] = await h.db
      .select({ id: schema.scheduleProfiles.id })
      .from(schema.scheduleProfiles)
      .where(
        and(
          eq(schema.scheduleProfiles.userId, u),
          eq(schema.scheduleProfiles.companionId, sap),
        ),
      );
    await h.db.insert(schema.scheduleTimeBlocks).values(
      (
        [
          'MONDAY',
          'TUESDAY',
          'WEDNESDAY',
          'THURSDAY',
          'FRIDAY',
          'SATURDAY',
          'SUNDAY',
        ] as const
      ).map((dayOfWeek) => ({
        profileId: profile.id,
        dayOfWeek,
        startTime: '09:00',
        endTime: '17:00',
        activity: 'Work shift',
        energyLevel: 5,
        isRecurring: true,
        adherence: 0.9,
      })),
    );
    const { llm, prompts } = model(() => '{"met": false, "why": "no"}');
    const looks = generator(llm);

    const today = NOW.toISOString().slice(0, 10);
    const yesterdayStart = new Date(`${today}T00:00:00Z`).getTime() - 24 * HOUR;
    looks.drawn = () => [new Date(yesterdayStart + 1), new Date(8.64e15)];
    expect(await looks.lookFor(u, NOW)).toBe('no');
    expect(prompts[0]).toMatch(/today \(\w+\) 09:00-17:00 Work shift/);
    expect(prompts[0]).not.toMatch(/yesterday \(\w+\) 09:00-17:00/);
  });

  it('asks nothing when no hour is left in it', async () => {
    const { u } = await setup(NOW);
    const { llm, prompts } = model(() => yes('Sap', 'Dawn'));
    const looks = generator(llm);
    looks.drawn = () => [new Date(0), new Date(NOW.getTime() - 40 * HOUR)];
    expect(await looks.lookFor(u, NOW)).toBe('none');
    expect(prompts).toHaveLength(0);
  });
});

describe('keeping in touch', () => {
  async function meet(u: string, at: Date) {
    const claim = await meetings.claim(u, at);
    if (!claim || claim.kind !== 'meet') throw new Error('expected a meeting');
    const side = {
      knowsAs: 'someone from the climbing gym',
      take: 'You liked them.',
      regard: { closeness: 0.05, trust: 0.15, tension: 0 },
    };
    expect(
      await meetings.commit(
        claim,
        {
          happenedAt: new Date(at.getTime() - 5 * HOUR),
          summary: 'Sap and Dawn swapped beta at Summit Gym.',
          first: side,
          second: side,
        },
        at,
      ),
    ).toBe('met');
  }

  function caughtUp(_prompt: string, sapCloser = 'closer') {
    const side = (other: string, closer: string) => ({
      knows_as: 'a friend from the gym',
      closer,
      trust: 'same',
      friction: 'same',
      take: `You ran into ${other} at the wall and climbed a few routes together.`,
    });
    return JSON.stringify({
      kept: true,
      how: 'in person',
      hours_ago: 5,
      grounds: { Sap: ['F1'], Dawn: ['F1'] },
      summary:
        'Sap and Dawn ran into each other at Summit Gym and climbed together.',
      Sap: side('Dawn', sapCloser),
      Dawn: side('Sap', 'same'),
    });
  }

  const regardOf = async (u: string, from: string, to: string) => {
    const [row] = await h.db
      .select()
      .from(schema.companionRegard)
      .where(
        and(
          eq(schema.companionRegard.userId, u),
          eq(schema.companionRegard.companionId, from),
          eq(schema.companionRegard.otherId, to),
        ),
      );
    return row;
  };

  it('looks at two who met again once due, and writes what happened once', async () => {
    const { u, sap, dawn } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const before = await regardOf(u, sap, dawn);

    const { llm, prompts } = model((prompt) => caughtUp(prompt));
    expect(await generator(llm).lookFor(u, NOW, () => 0)).toBe('caught');
    expect(prompts[0]).toContain('THEIR HISTORY');
    expect(prompts[0]).toContain(
      '- 3 weeks ago: Sap and Dawn swapped beta at Summit Gym.',
    );

    expect(prompts[0]).not.toContain('You liked them.');

    const stories = await h.db
      .select()
      .from(schema.companionStories)
      .where(eq(schema.companionStories.kind, 'caught_up'));
    expect(stories).toHaveLength(1);
    expect(stories[0].medium).toBe('in_person');

    const after = await regardOf(u, sap, dawn);
    expect(after.closeness).toBeGreaterThan(before.closeness);
    expect(after.metAt).toEqual(before.metAt);
    expect(after.knowsAs).toBe('a friend from the gym');
    expect(
      Math.abs(after.lastContactAt!.getTime() - (NOW.getTime() - 5 * HOUR)),
    ).toBeLessThan(1000);

    expect((await regardOf(u, dawn, sap)).closeness).toBeCloseTo(0.05);

    const [seen] = await meetings.metBy(u, sap);
    expect(seen.lately).toMatchObject({
      medium: 'in_person',
      take: 'You ran into Dawn at the wall and climbed a few routes together.',
    });
  });

  it('is a week of waiting after a quiet look, and how they feel left alone', async () => {
    const { u, sap, dawn } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const { llm } = model(() => '{"kept": false, "why": "busy weeks"}');
    expect(await generator(llm).lookFor(u, NOW, () => 0)).toBe('no');
    const [look] = await h.db.select().from(schema.companionPairLooks);
    expect(look.quiet).toBe(1);
    expect(look.nextLookAt!.getTime()).toBeCloseTo(NOW.getTime() + 7 * DAY, -4);
    expect((await regardOf(u, sap, dawn)).closeness).toBeCloseTo(0.05);
  });

  it('is most often not in touch at all, with nobody asked', async () => {
    const { u } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const { llm, prompts } = model((prompt) => caughtUp(prompt));

    expect(await generator(llm).lookFor(u, NOW, () => 0.5)).toBe('no');
    expect(prompts).toHaveLength(0);
    const [look] = await h.db.select().from(schema.companionPairLooks);
    expect(look.quiet).toBe(1);
  });

  it('spends a claim with its answer: a second one writes nothing', async () => {
    const { u } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const claim = await meetings.claim(u, NOW);
    expect(claim?.kind).toBe('catch_up');
    const side = {
      knowsAs: 'a friend',
      take: 'You laughed.',
      change: {
        knowsAs: 'a friend',
        closer: 'closer' as const,
        trust: 'same' as const,
        friction: 'same' as const,
        take: 'You laughed.',
      },
    };
    const write = () =>
      meetings.commitCatchUp(
        claim!,
        {
          happenedAt: new Date(NOW.getTime() - 5 * HOUR),
          summary: 'Sap and Dawn laughed about the new wall.',
          medium: 'in_person',
          first: side,
          second: side,
        },
        NOW,
      );
    expect(await write()).toBe('met');
    expect(await write()).toBe('stale');
    expect(await meetings.saidNo(claim!, NOW)).toBe(false);
    expect(
      await h.db
        .select()
        .from(schema.companionStories)
        .where(eq(schema.companionStories.kind, 'caught_up')),
    ).toHaveLength(1);
  });

  it('takes turns with first meetings while both can happen', async () => {
    const { u, earth } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const ember = await companion('Ember', earth);
    await relationship(u, ember, 'You climb at Summit Gym too.', NOW);
    const kinds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const claim = await meetings.claim(u, NOW);
      kinds.push(claim!.kind);

      await h.db
        .update(schema.worldLookBudget)
        .set({ lastLookAt: new Date(0) });
      await h.db.delete(schema.companionPairLooks);
    }
    expect(kinds).toEqual(['catch_up', 'meet', 'catch_up']);
  });

  it('counts talking in a group they are both in as being in touch', async () => {
    const { u, sap, dawn } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const groups = new GroupsRepository(h.db);
    const id = await groups.create(u, [sap, dawn], null);
    for (const companionId of [sap, dawn]) {
      await groups.insert(id, u, {
        companionId,
        kind: 'text',
        content: 'see you at the wall',
      });
    }
    const { llm, prompts } = model((prompt) => caughtUp(prompt));
    expect(await generator(llm).lookFor(u, NOW, () => 0)).toBe('none');
    expect(prompts).toHaveLength(0);
  });

  it('is due for two who met in a group, who never had a look', async () => {
    const { u, sap, dawn } = await setup(NOW);
    await new GroupsRepository(h.db).create(u, [sap, dawn], null);
    expect(await h.db.select().from(schema.companionPairLooks)).toHaveLength(0);

    const month = new Date(NOW.getTime() - 30 * DAY);
    await h.db
      .update(schema.companionRegard)
      .set({ metAt: month, lastContactAt: month })
      .where(eq(schema.companionRegard.userId, u));
    const claim = await meetings.claim(u, NOW);
    expect(claim?.kind).toBe('catch_up');
  });

  it('is not held back by an old no once they meet in a group', async () => {
    const { u, sap, dawn } = await setup(NOW);
    const [firstId, secondId] = [sap, dawn].sort();

    await h.db.insert(schema.companionPairLooks).values({
      userId: u,
      firstId,
      secondId,
      looks: 2,
      nextLookAt: new Date(NOW.getTime() + 60 * DAY),
      lastLookedAt: new Date(NOW.getTime() - 20 * DAY),
      answeredAt: new Date(NOW.getTime() - 20 * DAY),
    });
    await new GroupsRepository(h.db).create(u, [sap, dawn], null);
    const month = new Date(NOW.getTime() - 30 * DAY);
    await h.db
      .update(schema.companionRegard)
      .set({ metAt: month, lastContactAt: month })
      .where(eq(schema.companionRegard.userId, u));
    expect((await meetings.claim(u, NOW))?.kind).toBe('catch_up');
  });

  it('is never in person on top of another story of theirs', async () => {
    const { u, sap, earth } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));

    const ember = await companion('Ember', earth);
    const [story] = await h.db
      .insert(schema.companionStories)
      .values({
        userId: u,
        kind: 'met',
        happenedAt: new Date(NOW.getTime() - 5 * HOUR),
        summary: 'Sap and Ember met at a gallery opening.',
      })
      .returning({ id: schema.companionStories.id });
    await h.db.insert(schema.companionStoryParticipants).values([
      {
        storyId: story.id,
        userId: u,
        companionId: sap,
        take: 'You met Ember.',
      },
      {
        storyId: story.id,
        userId: u,
        companionId: ember,
        take: 'You met Sap.',
      },
    ]);
    const { llm } = model((prompt) => caughtUp(prompt));
    expect(await generator(llm).lookFor(u, NOW, () => 0)).toBe('failed');
    expect(
      await h.db
        .select()
        .from(schema.companionStories)
        .where(eq(schema.companionStories.kind, 'caught_up')),
    ).toHaveLength(0);
  });

  it('counts a group only after both are in it, and keeps it when one leaves', async () => {
    const { u, sap, dawn, earth } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const blue = await companion('Blue', earth);
    await relationship(u, blue, 'You climb at Summit Gym.', NOW);
    const groups = new GroupsRepository(h.db);
    const id = await groups.create(u, [sap, blue], null);
    const say = (companionId: string) =>
      groups.insert(id, u, { companionId, kind: 'text', content: 'hey' });

    await say(sap);
    await groups.addMember(u, id, dawn);
    await say(dawn);
    expect(
      (await groupContact(h.db, u)).has([sap, dawn].sort().join(':')),
    ).toBe(false);

    await say(sap);
    const talked = (await groupContact(h.db, u)).get(
      [sap, dawn].sort().join(':'),
    );
    expect(talked).toBeDefined();

    await groups.removeMember(u, id, dawn);
    const [row] = await h.db
      .select()
      .from(schema.companionRegard)
      .where(
        and(
          eq(schema.companionRegard.companionId, sap),
          eq(schema.companionRegard.otherId, dawn),
        ),
      );
    expect(row.lastContactAt!.getTime()).toBe(talked!.getTime());
  });

  it('takes no time out of her day for a text', async () => {
    const { u, sap, dawn } = await setup(NOW);
    const [story] = await h.db
      .insert(schema.companionStories)
      .values({
        userId: u,
        kind: 'caught_up',
        medium: 'text',
        happenedAt: new Date(NOW.getTime() - 5 * HOUR),
        summary: 'Sap texted Dawn.',
      })
      .returning({ id: schema.companionStories.id });
    await h.db.insert(schema.companionStoryParticipants).values([
      { storyId: story.id, userId: u, companionId: sap, take: 'You texted.' },
      {
        storyId: story.id,
        userId: u,
        companionId: dawn,
        take: 'You answered.',
      },
    ]);
    expect(
      await meetings.storiesBetween(u, sap, new Date(NOW.getTime() - DAY), NOW),
    ).toEqual([]);
  });

  it('writes nothing when one of them was reset since the claim', async () => {
    const { u, sap, dawn } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const claim = await meetings.claim(u, NOW);
    await new PairResetRepository(h.db).wipe(u, dawn);
    const side = {
      knowsAs: 'a friend',
      take: 'You laughed.',
      change: {
        knowsAs: 'a friend',
        closer: 'same' as const,
        trust: 'same' as const,
        friction: 'same' as const,
        take: 'You laughed.',
      },
    };
    expect(
      await meetings.commitCatchUp(
        claim!,
        {
          happenedAt: new Date(NOW.getTime() - 5 * HOUR),
          summary: 'Sap and Dawn laughed about the new wall.',
          medium: 'in_person',
          first: side,
          second: side,
        },
        NOW,
      ),
    ).toBe('stale');
    expect(await meetings.metBy(u, sap)).toEqual([]);
  });

  it('starts from how it sat after the silence, not before it', async () => {
    const { u, sap, dawn } = await setup(NOW);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));

    const quiet = new Date(NOW.getTime() - 150 * DAY);
    await h.db
      .update(schema.companionRegard)
      .set({ closeness: 0.4, lastContactAt: quiet })
      .where(eq(schema.companionRegard.userId, u));
    const { llm } = model((prompt) => caughtUp(prompt, 'same'));
    expect(await generator(llm).lookFor(u, NOW, () => 0)).toBe('caught');

    expect((await regardOf(u, sap, dawn)).closeness).toBeCloseTo(0.2, 2);
  });

  it('knows who she knows, whose lives are not hers to settle', async () => {
    const { u, sap, dawn, earth } = await setup(NOW);
    expect(await meetings.knownNames(u, sap)).toEqual([]);
    await meet(u, new Date(NOW.getTime() - 20 * DAY));
    const nour = await companion('Nour', earth);
    await h.db.insert(schema.companionContacts).values({
      userId: u,
      companionId: sap,
      contactId: nour,
      how: 'given',
      learnedAt: NOW,
    });
    expect((await meetings.knownNames(u, sap)).sort()).toEqual([
      'Dawn',
      'Nour',
    ]);
    void dawn;
  });
});

describe('a no', () => {
  it('spends the night and waits three weeks for the pair', async () => {
    const { u, sap, dawn } = await setup(NOW);
    const { llm, prompts } = model(() => '{"met": false, "why": "no reason"}');

    expect(await generator(llm).lookFor(u, NOW)).toBe('no');
    const [look] = await h.db.select().from(schema.companionPairLooks);
    expect(look.looks).toBe(1);
    expect(
      (look.nextLookAt as Date).getTime() - NOW.getTime(),
    ).toBeGreaterThanOrEqual(20 * DAY);
    expect([look.firstId, look.secondId].sort()).toEqual([sap, dawn].sort());

    const tomorrow = new Date(NOW.getTime() + LOOK_BUDGET_MS + HOUR);
    expect(await generator(llm).lookFor(u, tomorrow)).toBe('none');
    expect(prompts).toHaveLength(1);
  });

  it('is a short wait, not a no, when the answer could not be read', async () => {
    const { u } = await setup(NOW);
    const { llm } = model(() => 'they probably met?');
    expect(await generator(llm).lookFor(u, NOW)).toBe('failed');
    const [look] = await h.db.select().from(schema.companionPairLooks);
    expect(look.looks).toBe(0);
    expect((look.nextLookAt as Date).getTime() - NOW.getTime()).toBeLessThan(
      4 * DAY,
    );
  });
});

describe('the night', () => {
  it('is one look however many pairs could meet', async () => {
    const { earth, u } = await setup(NOW);
    const ember = await companion('Ember', earth);
    await relationship(u, ember, 'You run along the river most mornings.', NOW);
    const { llm, prompts } = model(() => '{"met": false}');

    const results = await Promise.all([
      generator(llm).lookFor(u, NOW),
      generator(llm).lookFor(u, NOW),
    ]);
    expect(results.sort()).toEqual(['no', 'none']);
    expect(prompts).toHaveLength(1);
  });
});

describe('a namesake', () => {
  it('defers the meeting rather than merging two people', async () => {
    const { u, sap } = await setup(NOW);
    await h.db.insert(schema.companionPeople).values({
      userId: u,
      companionId: sap,
      name: 'Dawn',
      nameKey: 'dawn',
      relation: 'cousin',
      source: 'chat',
    });
    const { llm, prompts } = model(() => yes('Sap', 'Dawn'));
    expect(await generator(llm).lookFor(u, NOW)).toBe('none');
    expect(prompts).toHaveLength(0);
  });
});

describe('a reset', () => {
  it('of either side removes the meeting for both, and keeps the night spent', async () => {
    const { u, sap, dawn } = await setup(NOW);
    const { llm } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap'),
    );
    expect(await generator(llm).lookFor(u, NOW)).toBe('met');

    await new PairResetRepository(h.db).wipe(u, sap);

    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
    expect(
      await h.db.select().from(schema.companionStoryParticipants),
    ).toHaveLength(0);
    expect(await h.db.select().from(schema.companionRegard)).toHaveLength(0);
    expect(await h.db.select().from(schema.companionPairLooks)).toHaveLength(0);
    expect(await meetings.metBy(u, dawn)).toEqual([]);

    expect(await h.db.select().from(schema.worldLookBudget)).toHaveLength(1);
  });

  it('while the model is thinking leaves nothing behind', async () => {
    const { u, sap } = await setup(NOW);
    const { llm } = model(async (prompt) => {
      await new PairResetRepository(h.db).wipe(u, sap);
      return prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap');
    });
    expect(await generator(llm).lookFor(u, NOW)).toBe('stale');
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
    expect(await h.db.select().from(schema.companionRegard)).toHaveLength(0);
  });

  it('while the model is thinking leaves a no with nothing to write to', async () => {
    const { u, sap } = await setup(NOW);
    const { llm } = model(async () => {
      await new PairResetRepository(h.db).wipe(u, sap);
      return '{"met": false}';
    });
    expect(await generator(llm).lookFor(u, NOW)).toBe('no');

    expect(await h.db.select().from(schema.companionPairLooks)).toHaveLength(0);
  });
});

describe('a meeting that could not have happened', () => {
  it('is not kept when either was asleep then', async () => {
    const { u, sap } = await setup(NOW);
    const [profile] = await h.db
      .select()
      .from(schema.scheduleProfiles)
      .where(
        and(
          eq(schema.scheduleProfiles.userId, u),
          eq(schema.scheduleProfiles.companionId, sap),
        ),
      );
    const days = [
      'SUNDAY',
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
    ] as const;

    await h.db.insert(schema.scheduleTimeBlocks).values(
      days.flatMap((dayOfWeek) =>
        (
          [
            ['00:00', '12:00'],
            ['12:00', '00:00'],
          ] as const
        ).map(([startTime, endTime]) => ({
          profileId: profile.id,
          dayOfWeek,
          startTime,
          endTime,
          activity: 'Asleep',
          energyLevel: 1,
          adherence: 1,
          isRecurring: true,
          isDynamic: false,
        })),
      ),
    );
    const { llm } = model((prompt) =>
      prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap'),
    );
    expect(await generator(llm).lookFor(u, NOW)).toBe('failed');
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
  });

  it('is not kept when it stood on a fact that ended meanwhile', async () => {
    const { u, sap } = await setup(NOW);
    const life = new LifeRepository(h.db);
    const { llm } = model(async (prompt) => {
      const current = await life.load(u, sap);
      await h.db
        .update(schema.companionLife)
        .set({ endedAt: new Date(NOW.getTime() - HOUR) })
        .where(eq(schema.companionLife.id, current.facts[0].id));
      return prompt.indexOf('SAP') < prompt.indexOf('DAWN')
        ? yes('Sap', 'Dawn')
        : yes('Dawn', 'Sap');
    });
    expect(await generator(llm).lookFor(u, NOW)).toBe('stale');
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
  });
});

describe('a reset already under way', () => {
  it('holds the meeting back until it is done, and then the meeting is gone', async () => {
    const { u, dawn, sapConversation } = await setup(NOW);
    const claim = await meetings.claim(u, NOW);
    if (!claim) throw new Error('expected a claim');

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let deleted!: () => void;
    const underWay = new Promise<void>((resolve) => (deleted = resolve));
    const reset = h.db.transaction(async (tx) => {
      await tx
        .delete(schema.conversations)
        .where(eq(schema.conversations.id, sapConversation));
      deleted();
      await held;
      await tx
        .delete(schema.companionPairLooks)
        .where(eq(schema.companionPairLooks.userId, u));
    });
    await underWay;

    const side = {
      knowsAs: 'someone from the climbing gym',
      take: 'You liked them.',
      regard: { closeness: 0.05, trust: 0, tension: 0 },
    };
    const committing = meetings.commit(
      claim,
      {
        happenedAt: new Date(NOW.getTime() - 5 * HOUR),
        summary: 'Sap and Dawn swapped beta at Summit Gym.',
        first: side,
        second: side,
      },
      NOW,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    release();
    const [result] = await Promise.all([committing, reset]);

    expect(result).toBe('stale');
    expect(await h.db.select().from(schema.companionStories)).toHaveLength(0);
    expect(await meetings.metBy(u, dawn)).toEqual([]);
  });
});

describe('what the look sees', () => {
  it('is the life she has built and her days, and nothing of the user', async () => {
    const { u, sap } = await setup(NOW);
    await h.db
      .update(schema.users)
      .set({ displayName: 'Robin' })
      .where(eq(schema.users.id, u));

    const life = new LifeRepository(h.db);
    const arc = async (origin: 'life' | 'relationship') => {
      const [row] = await h.db
        .insert(schema.lifeArcs)
        .values({
          userId: u,
          companionId: sap,
          origin,
          title: `${origin} arc`,
          description: 'Something started.',
          emotionalWeight: 4,
        })
        .returning({ id: schema.lifeArcs.id });
      return row.id;
    };
    const lifeArc = await arc('life');
    const relationshipArc = await arc('relationship');
    const land = async (
      source: LifeChange['source'],
      sourceId: string | null,
      detail: string,
    ) => {
      const { version } = await life.load(u, sap);
      const result = await life.apply(
        u,
        sap,
        {
          id: `life_${randomUUID()}`,
          at: new Date(NOW.getTime() - DAY),
          reason: detail,
          source,
          sourceId,
          dedupeKey: `${source}:${detail}`,
          basedOnVersion: version,
          starts: [{ kind: 'test', subject: detail, detail, startedAt: null }],
          ends: [],
        },
        { most: 100, windowMs: 1 },
      );
      expect(result.ok).toBe(true);
    };
    await land(
      'filled',
      null,
      'You started going to the Saturday market on Larimer.',
    );
    await land(
      'arc',
      lifeArc,
      'You took a second job at the climbing gym front desk.',
    );
    await land(
      'arc',
      relationshipArc,
      'You have been thinking about moving closer to someone.',
    );
    await land('filled', null, 'You bought Robin a birthday card.');

    const [profile] = await h.db
      .select()
      .from(schema.scheduleProfiles)
      .where(
        and(
          eq(schema.scheduleProfiles.userId, u),
          eq(schema.scheduleProfiles.companionId, sap),
        ),
      );
    const today = NOW.toISOString().slice(0, 10);
    await h.db.insert(schema.dailyEvents).values([
      {
        userId: u,
        companionId: sap,
        date: today,
        activity: 'You went to a party in LoDo.',
        emotionalWeight: 3,
      },
      {
        userId: u,
        companionId: sap,
        date: today,
        activity: 'You texted Robin about dinner.',
        emotionalWeight: 3,
      },
    ]);
    const weekday = NOW.toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    }).toUpperCase() as 'MONDAY';
    await h.db.insert(schema.scheduleTimeBlocks).values({
      profileId: profile.id,
      dayOfWeek: weekday,
      startTime: '00:00',
      endTime: '00:30',
      activity: 'Late call with Robin',
      energyLevel: 3,
      adherence: 1,
      isRecurring: true,
      isDynamic: false,
    });

    const { llm, prompts } = model(() => '{"met": false}');
    expect(await generator(llm).lookFor(u, NOW)).toBe('no');
    const [prompt] = prompts;

    expect(prompt).toContain('You climb at Summit Gym in Denver.');
    expect(prompt).toContain(
      'You started going to the Saturday market on Larimer.',
    );
    expect(prompt).toContain(
      'You took a second job at the climbing gym front desk.',
    );
    expect(prompt).toContain('today: You went to a party in LoDo.');
    expect(prompt).toContain('00:00-00:30 busy');

    expect(prompt).not.toContain('moving closer to someone');
    expect(prompt).not.toMatch(/Robin/);
  });
});

describe('a companion on a trip', () => {
  it('is looked at where the trip has taken them', async () => {
    const { u, dawn } = await setup(NOW);
    await new TripsRepository(h.db).plan(
      u,
      dawn,
      {
        place: 'Denver, USA',
        timezone: 'America/Denver',
        why: 'a nursing conference',
        departsAt: new Date(NOW.getTime() - DAY),
        returnsAt: new Date(NOW.getTime() + 2 * DAY),
      },
      'life',
    );
    const { llm, prompts } = model(() => '{"met": false}');
    expect(await generator(llm).lookFor(u, NOW)).toBe('no');
    expect(prompts[0]).toContain(
      'Where they are: away from home in Denver, USA, for a nursing conference -- the America/Denver time zone',
    );
  });
});
