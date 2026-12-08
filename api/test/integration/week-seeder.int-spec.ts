import { weekDrawnFor } from '../../src/schedule/schedule.time';
import { and, count, eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import { LifeAftermathGenerator } from '../../src/director/generators/life-aftermath.generator';
import {
  WeeklyScheduleGenerator,
  lockWeek,
} from '../../src/director/generators/weekly-schedule.generator';
import { WeekLine } from '../../src/director/life-aftermath';
import { WeekSeeder } from '../../src/director/week-seeder';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { WEEK_TEMPLATES } from '../../src/schedule/week-templates';
import { Harness, harness } from './harness';

let h: Harness;
let seeder: WeekSeeder;
let weekly: WeeklyScheduleGenerator;

beforeAll(async () => {
  h = await harness();
  weekly = new WeeklyScheduleGenerator(h.db, {
    forget: () => Promise.resolve(),
  } as never);
  seeder = new WeekSeeder(h.db, weekly);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

let n = 0;
async function user(timezone = 'UTC') {
  n += 1;
  const [row] = await h.db
    .insert(schema.users)
    .values({
      email: `week-${n}-${Date.now()}@example.test`,
      passwordHash: 'not-a-real-hash',
      timezone,
    })
    .returning({ id: schema.users.id });
  return row.id;
}

async function companion(name: string) {
  const [row] = await h.db
    .insert(schema.companions)
    .values({
      name,
      description: 'Somebody to test against.',
      whoIs: 'A person.',
      imageUrl: 'https://example.test/none.png',
      messageExampleCTA: 'Say something.',
      gender: 'female',
    })
    .returning({ id: schema.companions.id });
  return row.id;
}

async function profileOf(userId: string, companionId: string) {
  const [row] = await h.db
    .select()
    .from(schema.scheduleProfiles)
    .where(
      and(
        eq(schema.scheduleProfiles.userId, userId),
        eq(schema.scheduleProfiles.companionId, companionId),
      ),
    );
  return row;
}

async function blocksOf(profileId: string, dynamic?: boolean) {
  const rows = await h.db
    .select()
    .from(schema.scheduleTimeBlocks)
    .where(eq(schema.scheduleTimeBlocks.profileId, profileId));
  return dynamic === undefined
    ? rows
    : rows.filter((r) => r.isDynamic === dynamic);
}

const authored = (name: string) =>
  WEEK_TEMPLATES[name].blocks.reduce((sum, b) => sum + b.days.length, 0);

describe('a starting week', () => {
  it('is given once, in her own clock, as authored', async () => {
    const u = await user('America/Chicago');
    const akiko = await companion('Akiko');

    expect(await seeder.ensure(u, akiko)).toBe('created');
    const profile = await profileOf(u, akiko);
    expect(profile.timezone).toBe('Asia/Tokyo');
    expect(await blocksOf(profile.id)).toHaveLength(authored('Akiko'));

    expect(await seeder.ensure(u, akiko)).toBe('exists');
    expect(await blocksOf(profile.id)).toHaveLength(authored('Akiko'));
  });

  it("draws a shift job's first week at once, on the days it allows", async () => {
    const u = await user();
    const sap = await companion('Sap');

    expect(await seeder.ensure(u, sap)).toBe('created');
    const profile = await profileOf(u, sap);

    const [shift] = await h.db
      .select()
      .from(schema.shiftConstraints)
      .where(eq(schema.shiftConstraints.profileId, profile.id));
    expect(shift.days).toHaveLength(7);

    const drawn = await blocksOf(profile.id, true);
    expect(drawn.length).toBeGreaterThanOrEqual(4);
    expect(drawn.length).toBeLessThanOrEqual(5);
    expect(drawn.every((b) => b.activity === 'Work shift')).toBe(true);
    expect(await blocksOf(profile.id, false)).toHaveLength(authored('Sap'));
  });

  it("is each user's own, so a change in one world leaves the other alone", async () => {
    const first = await user();
    const second = await user();
    const akiko = await companion('Akiko');
    await seeder.ensure(first, akiko);
    await seeder.ensure(second, akiko);

    const mine = await profileOf(first, akiko);
    const theirs = await profileOf(second, akiko);
    await h.db
      .delete(schema.scheduleTimeBlocks)
      .where(
        and(
          eq(schema.scheduleTimeBlocks.profileId, mine.id),
          eq(
            schema.scheduleTimeBlocks.activity,
            'At work: firmware and board layout',
          ),
        ),
      );

    expect((await blocksOf(mine.id)).length).toBe(authored('Akiko') - 5);
    expect(await blocksOf(theirs.id)).toHaveLength(authored('Akiko'));
  });

  it("follows the user's clock in a world without one", async () => {
    const u = await user('Europe/London');
    const maze = await companion('Maze');
    await seeder.ensure(u, maze);
    expect((await profileOf(u, maze)).timezone).toBe('Europe/London');
  });

  it('is nothing for a companion with no starting week', async () => {
    const { userId, companionId } = await h.somebody();
    expect(await seeder.ensure(userId, companionId)).toBe('no_template');
    expect(await profileOf(userId, companionId)).toBeUndefined();
  });

  it('is one week when two first contacts race', async () => {
    const u = await user();
    const blue = await companion('Blue');
    const results = await Promise.all([
      seeder.ensure(u, blue),
      seeder.ensure(u, blue),
    ]);
    expect(results.sort()).toEqual(['created', 'exists']);
    const [profiles] = await h.db
      .select({ n: count() })
      .from(schema.scheduleProfiles)
      .where(eq(schema.scheduleProfiles.userId, u));
    expect(Number(profiles.n)).toBe(1);
    expect(await blocksOf((await profileOf(u, blue)).id)).toHaveLength(
      authored('Blue'),
    );
  });
});

describe('relationships that began before weeks were made for everybody', () => {
  it('are each given one, and one that already had a week is left as it is', async () => {
    const u = await user();
    const dawn = await companion('Dawn');
    const nour = await companion('Nour');
    const darek = await companion('Darek');
    for (const c of [dawn, nour, darek]) {
      await h.db
        .insert(schema.conversations)
        .values({ userId: u, companionId: c });
    }

    await seeder.ensure(u, darek);
    const changed = await profileOf(u, darek);
    await h.db
      .delete(schema.scheduleTimeBlocks)
      .where(eq(schema.scheduleTimeBlocks.profileId, changed.id));

    expect(await seeder.backfill()).toBe(2);
    expect(await profileOf(u, dawn)).toBeDefined();
    expect((await profileOf(u, nour)).timezone).toBe('Africa/Cairo');
    expect(await blocksOf(changed.id)).toHaveLength(0);

    expect(await seeder.backfill()).toBe(0);
  });
});

describe("the week's draw", () => {
  it('is one draw however many run at once', async () => {
    const u = await user();
    const sap = await companion('Sap');
    await seeder.ensure(u, sap);
    const profile = await profileOf(u, sap);

    await Promise.all([
      weekly.generateForPair(u, sap),
      weekly.generateForPair(u, sap),
      weekly.generateForPair(u, sap),
    ]);
    const drawn = await blocksOf(profile.id, true);
    expect(drawn.length).toBeGreaterThanOrEqual(4);
    expect(drawn.length).toBeLessThanOrEqual(5);
    expect(new Set(drawn.map((b) => b.dayOfWeek)).size).toBe(drawn.length);

    expect((await profileOf(u, sap)).drawnFor).toBe(weekDrawnFor(new Date()));
  });

  it('is made again by the next session when the first one failed', async () => {
    const u = await user();
    const sap = await companion('Sap');
    await seeder.ensure(u, sap);
    const profile = await profileOf(u, sap);

    await h.db
      .delete(schema.scheduleTimeBlocks)
      .where(
        and(
          eq(schema.scheduleTimeBlocks.profileId, profile.id),
          eq(schema.scheduleTimeBlocks.isDynamic, true),
        ),
      );

    expect(await seeder.ensure(u, sap)).toBe('exists');
    expect((await blocksOf(profile.id, true)).length).toBeGreaterThanOrEqual(4);
    expect(await blocksOf(profile.id, false)).toHaveLength(authored('Sap'));
  });

  it('is nothing for a week with no job to draw', async () => {
    const u = await user();
    const blue = await companion('Blue');
    await seeder.ensure(u, blue);
    expect(await seeder.ensure(u, blue)).toBe('exists');
    expect(await blocksOf((await profileOf(u, blue)).id, true)).toHaveLength(0);
  });

  it('is what she is doing, over the usual block it lands on', async () => {
    const u = await user();
    const [profile] = await h.db
      .insert(schema.scheduleProfiles)
      .values({
        userId: u,
        companionId: await companion('Somebody'),
        timezone: 'UTC',
      })
      .returning();

    const days = [
      'SUNDAY',
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
    ] as const;
    const halves = [
      ['00:00', '12:00'],
      ['12:00', '00:00'],
    ] as const;
    const row = (isDynamic: boolean) =>
      days.flatMap((dayOfWeek) =>
        halves.map(([startTime, endTime]) => ({
          profileId: profile.id,
          dayOfWeek,
          startTime,
          endTime,
          activity: isDynamic ? 'Work shift' : 'Asleep',
          energyLevel: isDynamic ? 4 : 1,
          adherence: 1,
          isRecurring: true,
          isDynamic,
        })),
      );
    await h.db.insert(schema.scheduleTimeBlocks).values(row(false));
    const schedule = new ScheduleService(
      h.db,
      {} as never,
      new TripsRepository(h.db),
    );
    expect((await schedule.restingNow(u, profile.companionId)).resting).toBe(
      true,
    );

    await h.db.insert(schema.scheduleTimeBlocks).values(row(true));
    expect((await schedule.restingNow(u, profile.companionId)).resting).toBe(
      false,
    );
  });
});

describe('a job stopped while the draw is in flight', () => {
  it('stays stopped', async () => {
    const u = await user();
    const sap = await companion('Sap');
    await seeder.ensure(u, sap);
    const profile = await profileOf(u, sap);
    const [shift] = await h.db
      .select()
      .from(schema.shiftConstraints)
      .where(eq(schema.shiftConstraints.profileId, profile.id));

    let commit!: () => void;
    const held = new Promise<void>((resolve) => (commit = resolve));
    let locked!: () => void;
    const inFlight = new Promise<void>((resolve) => (locked = resolve));
    const draw = h.db.transaction(async (tx) => {
      await lockWeek(tx, profile.id);
      await tx.insert(schema.scheduleTimeBlocks).values({
        profileId: profile.id,
        dayOfWeek: 'TUESDAY',
        startTime: '10:00',
        endTime: '18:00',
        activity: 'Work shift',
        energyLevel: 4,
        adherence: 0.95,
        isRecurring: true,
        isDynamic: true,
      });
      locked();
      await held;
    });
    await inFlight;

    const aftermath = new LifeAftermathGenerator(
      h.db,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const stopping = (
      aftermath as unknown as {
        applyWeek: (
          profileId: string,
          week: readonly WeekLine[],
          change: { weekStops: number[]; weekStarts: [] },
        ) => Promise<void>;
      }
    ).applyWeek(
      profile.id,
      [
        {
          kind: 'shifts',
          id: shift.id,
          start: shift.startTime,
          end: shift.endTime,
          minDays: shift.minDaysPerWeek,
          maxDays: shift.maxDaysPerWeek,
          days: shift.days,
        },
      ],
      { weekStops: [1], weekStarts: [] },
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    commit();
    await Promise.all([draw, stopping]);

    expect(
      (await blocksOf(profile.id, true)).filter(
        (b) => b.activity === 'Work shift',
      ),
    ).toHaveLength(0);
    expect(
      await h.db
        .select()
        .from(schema.shiftConstraints)
        .where(eq(schema.shiftConstraints.profileId, profile.id)),
    ).toHaveLength(0);
  });
});
