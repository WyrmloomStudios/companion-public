import { and, eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { PairResetRepository } from '../../src/conversations/reset.repository';
import { LifeRepository } from '../../src/life/life.repository';
import { WeekSeeder } from '../../src/director/week-seeder';
import { WeeklyScheduleGenerator } from '../../src/director/generators/weekly-schedule.generator';
import { MeetingGenerator } from '../../src/meetings/meeting.generator';
import { MeetingsRepository } from '../../src/meetings/meetings.repository';
import { NumbersRepository } from '../../src/numbers/numbers.repository';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date();

let h: Harness;
let numbers: NumbersRepository;

beforeAll(async () => {
  h = await harness();
  numbers = new NumbersRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

let n = 0;

async function world(): Promise<string> {
  const [row] = await h.db
    .insert(schema.worlds)
    .values({
      name: `World-${++n}`,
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
      email: `numbers-${++n}-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
      timezone: 'UTC',
    })
    .returning({ id: schema.users.id });
  return row.id;
}

async function companion(
  name: string,
  worldId: string,
  phoneNumber: string | null,
): Promise<string> {
  const [row] = await h.db
    .insert(schema.companions)
    .values({
      name,
      description: 'Somebody to test against.',
      whoIs: `${name} is a person.`,
      imageUrl: 'https://example.test/none.png',
      messageExampleCTA: 'Say something.',
      gender: 'female',
      worldId,
      phoneNumber,
    })
    .returning({ id: schema.companions.id });
  return row.id;
}

async function relationship(userId: string, companionId: string, fact: string) {
  const [conversation] = await h.db
    .insert(schema.conversations)
    .values({
      userId,
      companionId,
      createdAt: new Date(NOW.getTime() - 30 * DAY),
    })
    .returning({ id: schema.conversations.id });
  await h.db.insert(schema.messages).values({
    conversationId: conversation.id,
    role: 'user',
    content: 'hey',
    createdAt: new Date(NOW.getTime() - 2 * HOUR),
  });
  await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId, companionId, timezone: 'UTC' });
  await new LifeRepository(h.db).ensureSeeded(userId, companionId, [fact]);
}

async function contacts(userId: string) {
  return h.db
    .select()
    .from(schema.companionContacts)
    .where(eq(schema.companionContacts.userId, userId));
}

function generator(reply: (prompt: string) => string) {
  const prompts: string[] = [];
  const llm = {
    chat: (_s: string, messages: { content: string }[]) => {
      prompts.push(messages[0].content);
      return Promise.resolve(reply(messages[0].content));
    },
  };
  const trips = new TripsRepository(h.db);
  const looks = new MeetingGenerator(
    h.db,
    new MeetingsRepository(h.db),
    llm as never,
    new LifeRepository(h.db),
    new ScheduleService(h.db, {} as never, trips),
    new WeekSeeder(
      h.db,
      new WeeklyScheduleGenerator(h.db, {
        forget: () => Promise.resolve(),
      } as never),
    ),
  );

  looks.drawn = () => [new Date(0), new Date(8.64e15)];
  return { prompts, looks };
}

const side = (other: string) => ({
  knows_as: 'someone they text now',
  took_to: 'a little',
  trust: 'neutral',
  friction: 'none',
  take: `You liked talking to ${other}.`,
});

describe('a number typed to her', () => {
  it('is one she has: another companion in her world, never herself', async () => {
    const earth = await world();
    const elsewhere = await world();
    const u = await user();
    const sap = await companion('Sap', earth, '+1 (720) 555-0142');
    await companion('Dawn', earth, '+1 (480) 555-0127');
    await companion('Maze', elsewhere, '+1 (555) 555-0199');

    const given = await numbers.rememberGiven(
      u,
      sap,
      "here's Dawn: 480.555.0127, and mine is 720-555-0142, and 555-555-0199",
    );
    expect(given).toEqual(['Dawn']);

    const has = await numbers.contactsOf(u, sap);
    expect(has).toEqual([
      expect.objectContaining({
        name: 'Dawn',
        number: '+1 (480) 555-0127',
        how: 'given',
      }),
    ]);

    await numbers.rememberGiven(u, sap, '(480) 555-0127');
    expect(await contacts(u)).toHaveLength(1);
    expect(await numbers.ownNumber(sap)).toBe('+1 (720) 555-0142');
  });
});

describe('a number between two companions', () => {
  it('lets them meet by text across the country, and hands back the sender’s number', async () => {
    const earth = await world();
    const u = await user();
    const sap = await companion('Sap', earth, '+1 (720) 555-0142');
    const dawn = await companion('Dawn', earth, '+1 (480) 555-0127');
    const ember = await companion('Ember', earth, '+1 (718) 555-0119');
    await relationship(u, sap, 'You work retail in Denver.');
    await relationship(u, dawn, 'You are a nurse in Scottsdale.');
    await relationship(u, ember, 'You keep house in Queens.');
    await numbers.rememberGiven(u, sap, 'Dawn is 480-555-0127');

    const { looks, prompts } = generator((prompt) => {
      if (!prompt.includes('NUMBERS:')) return '{"met": false}';
      const first =
        prompt.indexOf('SAP') < prompt.indexOf('DAWN') ? 'Sap' : 'Dawn';
      const second = first === 'Sap' ? 'Dawn' : 'Sap';
      return JSON.stringify({
        met: true,
        hours_ago: 3,
        by_text: true,
        swapped_numbers: false,
        grounds: { [first]: ['N1'], [second]: ['N1'] },
        summary:
          'Sap texted Dawn out of nowhere, and Dawn texted back about the desert heat.',
        [first]: side(second),
        [second]: side(first),
      });
    });

    expect(await looks.lookFor(u, NOW, () => 0.1)).toBe('met');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Sap has Dawn's number");

    const after = await contacts(u);
    const holds = (holder: string, whose: string) =>
      after.find((c) => c.companionId === holder && c.contactId === whose);

    expect(holds(sap, dawn)?.how).toBe('given');
    expect(holds(dawn, sap)?.how).toBe('swapped');
    expect(holds(sap, ember)).toBeUndefined();
  });

  it('is swapped when two who met took to each other', async () => {
    const earth = await world();
    const u = await user();
    const sap = await companion('Sap', earth, '+1 (720) 555-0142');
    const dawn = await companion('Dawn', earth, '+1 (480) 555-0127');
    await relationship(u, sap, 'You climb at Summit Gym in Denver.');
    await relationship(
      u,
      dawn,
      'You boulder at Summit Gym when you are in Denver.',
    );

    const { looks } = generator((prompt) => {
      const first =
        prompt.indexOf('SAP') < prompt.indexOf('DAWN') ? 'Sap' : 'Dawn';
      const second = first === 'Sap' ? 'Dawn' : 'Sap';
      return JSON.stringify({
        met: true,
        hours_ago: 4,
        swapped_numbers: true,
        grounds: { [first]: ['F1'], [second]: ['F1'] },
        summary:
          'Sap and Dawn were on the same problem at Summit Gym and swapped numbers after.',
        [first]: side(second),
        [second]: side(first),
      });
    });
    expect(await looks.lookFor(u, NOW)).toBe('met');
    const after = await contacts(u);
    expect(after.map((c) => c.how).sort()).toEqual(['swapped', 'swapped']);
    expect(new Set(after.map((c) => c.companionId))).toEqual(
      new Set([sap, dawn]),
    );
  });
});

describe('a reset', () => {
  it('takes back the numbers she had and everyone who had hers', async () => {
    const earth = await world();
    const u = await user();
    const sap = await companion('Sap', earth, '+1 (720) 555-0142');
    const dawn = await companion('Dawn', earth, '+1 (480) 555-0127');
    const ember = await companion('Ember', earth, '+1 (718) 555-0119');
    await numbers.rememberGiven(u, sap, '480-555-0127');
    await numbers.rememberGiven(u, dawn, '720-555-0142');
    await numbers.rememberGiven(u, ember, '480-555-0127');

    await new PairResetRepository(h.db).wipe(u, sap);

    const left = await contacts(u);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ companionId: ember, contactId: dawn });
    expect(
      await h.db
        .select()
        .from(schema.companionContacts)
        .where(
          and(
            eq(schema.companionContacts.userId, u),
            eq(schema.companionContacts.contactId, sap),
          ),
        ),
    ).toHaveLength(0);
  });
});
