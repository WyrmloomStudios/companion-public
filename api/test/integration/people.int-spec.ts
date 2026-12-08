jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import { eq } from 'drizzle-orm';

import { companionPeople, dailyEvents } from '../../db/schema';
import { DailyEventGenerator } from '../../src/director/generators/daily-event.generator';
import { LifeRepository } from '../../src/life/life.repository';
import { MeetingsRepository } from '../../src/meetings/meetings.repository';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { PeopleRepository } from '../../src/people/people.repository';
import { Harness, harness } from './harness';

let h: Harness;
let userId: string;
let companionId: string;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
});

const person = (
  name: string,
  relation: string | null = null,
  about: string | null = null,
) => ({
  name,
  relation,
  about,
});

describe('people she knows', () => {
  it('is one person however often, and however it is typed', async () => {
    const people = new PeopleRepository(h.db as never);
    await people.remember(
      userId,
      companionId,
      [person('Dani', 'friend')],
      'day',
    );
    await people.remember(userId, companionId, [person('dani')], 'day');
    await people.remember(
      userId,
      companionId,
      [person('Dani'), person('Dani')],
      'day',
    );

    const rows = await h.db.select().from(companionPeople);
    expect(rows).toHaveLength(1);

    expect(rows[0]).toMatchObject({
      name: 'Dani',
      relation: 'friend',
      source: 'day',
    });
  });

  it('fills in what was missing, without overwriting what was said', async () => {
    const people = new PeopleRepository(h.db as never);
    await people.remember(userId, companionId, [person('Marty')], 'day');
    await people.remember(
      userId,
      companionId,
      [person('Marty', 'old shift lead', 'retired')],
      'chat',
    );
    await people.remember(
      userId,
      companionId,
      [person('Marty', 'manager', 'something else')],
      'day',
    );

    const [row] = await h.db.select().from(companionPeople);
    expect(row).toMatchObject({ relation: 'old shift lead', about: 'retired' });
  });

  it('moves somebody seen again to the front', async () => {
    const people = new PeopleRepository(h.db as never);
    await people.remember(
      userId,
      companionId,
      [person('Dani')],
      'day',
      new Date('2026-10-01'),
    );
    await people.remember(
      userId,
      companionId,
      [person('Marcus')],
      'day',
      new Date('2026-10-02'),
    );
    await people.remember(
      userId,
      companionId,
      [person('Dani')],
      'day',
      new Date('2026-10-03'),
    );

    expect(
      (await people.known(userId, companionId)).map((p) => p.name),
    ).toEqual(['Dani', 'Marcus']);
  });

  it("never shares a person between two users' versions of her", async () => {
    const people = new PeopleRepository(h.db as never);
    const other = (await h.somebody()).userId;
    await people.remember(
      userId,
      companionId,
      [person('Dani', 'friend')],
      'day',
    );
    await people.remember(
      other,
      companionId,
      [person('Dani', 'sister')],
      'day',
    );

    expect((await people.known(userId, companionId))[0].relation).toBe(
      'friend',
    );
    expect((await people.known(other, companionId))[0].relation).toBe('sister');
  });
});

describe('her day, and the people in it', () => {
  it('is shown who she knows, and remembers who it named', async () => {
    const people = new PeopleRepository(h.db as never);
    await people.remember(
      userId,
      companionId,
      [person('Dani', 'friend')],
      'day',
    );

    let prompt = '';
    const llm = {
      chat: (_s: string, m: { content: string }[]) => {
        prompt = m[0].content;
        return Promise.resolve(
          JSON.stringify([
            {
              activity: 'You got coffee with Dani before your shift.',
              emotionalWeight: 3,
              people: [{ name: 'Dani', relation: 'friend' }],
            },
            {
              activity:
                'You covered the register while Priya took a long lunch.',
              emotionalWeight: 2,
              people: [
                { name: 'Priya', relation: 'coworker' },
                { name: 'Manager' },
              ],
            },
          ]),
        );
      },
    };
    const days = new DailyEventGenerator(
      h.db as never,
      llm as never,
      new LifeRepository(h.db as never),
      people,
      new MeetingsRepository(h.db as never),
      new ScheduleService(
        h.db as never,
        {} as never,
        new TripsRepository(h.db as never),
      ),
      new TripsRepository(h.db as never),
    );

    const stored = await days.generateAndStore(
      userId,
      companionId,
      'America/Denver',
      '2026-10-05',
    );
    expect(stored).toHaveLength(2);
    expect(prompt).toContain('PEOPLE IN THEIR LIFE');
    expect(prompt).toContain('- Dani (friend)');

    const rows = await h.db
      .select()
      .from(companionPeople)
      .where(eq(companionPeople.companionId, companionId));
    expect(rows.map((r) => `${r.name}:${r.relation}`).sort()).toEqual([
      'Dani:friend',
      'Priya:coworker',
    ]);
    expect(await h.db.select().from(dailyEvents)).toHaveLength(2);
  });
});
