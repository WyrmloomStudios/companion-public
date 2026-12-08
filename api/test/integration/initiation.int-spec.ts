jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import { eq } from 'drizzle-orm';

import {
  conversations,
  expectationEvents,
  expectations,
  messages,
  scheduleProfiles,
  scheduleTimeBlocks,
} from '../../db/schema';
import { decideInitiation } from '../../src/initiation/initiation.decide';
import { ExpectationsRepository } from '../../src/expectations/expectations.repository';
import { ExpectationsService } from '../../src/expectations/expectations.service';
import { ScheduleService } from '../../src/schedule/schedule.service';
import { TripsRepository } from '../../src/trips/trips.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: ExpectationsRepository;

beforeAll(async () => {
  h = await harness();
  repo = new ExpectationsRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

const HOUR = 60 * 60 * 1000;

const closedWindow = (closesAt: number) => ({
  kind: 'window' as const,
  intent: {
    phrase: 'when I land',
    zone: 'America/Chicago',
    zoneBasis: 'assumed' as const,
    what: { kind: 'at' as const, time: '21:00' },
  },
  anchorAt: new Date(closesAt - 3 * HOUR).toISOString(),
  window: {
    opensAt: new Date(closesAt - HOUR).toISOString(),
    closesAt: new Date(closesAt).toISOString(),
    precision: 'minute' as const,
    zone: 'America/Chicago',
    zoneBasis: 'assumed' as const,
    local: '2026-10-07T21:00',
    phrase: 'when I land',
  },
});

async function talking() {
  const { userId, companionId } = await h.somebody();
  const [conversation] = await h.db
    .insert(conversations)
    .values({ userId, companionId })
    .returning({ id: conversations.id });

  const say = async (role: 'user' | 'assistant', content: string) => {
    const [row] = await h.db
      .insert(messages)
      .values({ conversationId: conversation.id, role, content })
      .returning({ id: messages.id, seq: messages.seq });
    return row;
  };

  return { userId, companionId, conversationId: conversation.id, say };
}

async function undertakingDue(now: number) {
  const { userId, companionId, say } = await talking();
  const asked = await say('assistant', 'text me when you land');
  const agreed = await say('user', 'yeah I will');

  const [row] = await h.db
    .insert(expectations)
    .values({
      userId,
      companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms: {
        version: 1,
        action: 'text me when you land',
        responsibleActor: 'user',
        conditions: [
          {
            id: 'landed',
            kind: 'reported',
            what: 'they said they had landed',

            when: closedWindow(now - 4 * HOUR),
          },
        ],
      },
      version: 1,
      basis: 'committed',
      weight: 0.6,
      originatedInMessageId: asked.id,
      acceptedInMessageId: agreed.id,
      acceptedVersion: 1,
    })
    .returning({ id: expectations.id });

  return { userId, companionId, expectationId: row.id, agreed };
}

const quiet = (over: Record<string, unknown> = {}) => ({
  companionIsResting: false,
  muted: false,
  companionHour: 14,
  hourForThem: 14,
  sinceLastMessageMs: 6 * HOUR,
  sinceLastInitiationMs: null,
  askedForSpaceMs: null,
  theirMessageUnanswered: false,
  todayForCompanion: '2026-10-07',
  theyApologised: false,
  estrangement: 0,
  untold: [],
  untoldLife: [],

  temperament: {
    dominance: 0.2,
    initiative: 0.8,
    trustBuildRate: 1,
    trustErodeRate: 1,
  },

  state: { energy: 70, warmth: 70, guard: 20, inhibition: 20 },
  ...over,
});

describe('a deadline that has gone by', () => {
  it('is offered by the supplier initiation actually reads', async () => {
    const now = Date.now();
    const { userId, companionId, expectationId } = await undertakingDue(now);

    const service = new ExpectationsService(h.db, {} as never, repo);
    const raisable = await service.toRaise(userId, companionId);

    expect(raisable).not.toBeNull();
    expect(raisable?.expectationId).toBe(expectationId);
    expect(raisable?.because).toBe('window_elapsed');

    expect(raisable?.mine).toBe(false);
    expect(raisable?.said).toBe('when I land');
  });

  it('becomes a follow-up she may reach out about', async () => {
    const now = Date.now();
    const { userId, companionId, expectationId } = await undertakingDue(now);

    const service = new ExpectationsService(h.db, {} as never, repo);
    const raisable = await service.toRaise(userId, companionId);
    const decision = decideInitiation(
      quiet({ raisable: raisable ?? undefined }) as never,
      () => 0,
    );

    expect(decision?.reason).toBe('follow_up');
    expect(decision?.raising?.expectationId).toBe(expectationId);
    expect(decision?.dedupeKey).toContain(expectationId);
  });

  it('can be claimed once and then not again', async () => {
    const now = Date.now();
    const { userId, companionId, agreed } = await undertakingDue(now);

    const service = new ExpectationsService(h.db, {} as never, repo);
    const raisable = await service.toRaise(userId, companionId);
    expect(raisable).not.toBeNull();

    await h.db.transaction(async (tx) => {
      expect(await service.canRaise(raisable!, tx)).toBe(true);
      await service.raised(raisable!, agreed.id, new Date(), tx);
    });

    await h.db.transaction(async (tx) => {
      expect(await service.canRaise(raisable!, tx)).toBe(false);
    });
  });

  it('is not offered a second time', async () => {
    const now = Date.now();
    const { userId, companionId, agreed } = await undertakingDue(now);

    const service = new ExpectationsService(h.db, {} as never, repo);
    const first = await service.toRaise(userId, companionId);
    expect(first).not.toBeNull();

    await h.db.transaction(async (tx) => {
      await service.raised(first!, agreed.id, new Date(), tx);
    });

    expect(await service.toRaise(userId, companionId)).toBeNull();
  });
});

describe('what is not a reason to reach out', () => {
  it('offers nothing while the deadline is still ahead', async () => {
    const { userId, companionId, say } = await talking();
    const asked = await say('assistant', 'text me when you land');
    const agreed = await say('user', 'yeah I will');

    await h.db.insert(expectations).values({
      userId,
      companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms: {
        version: 1,
        action: 'text me when you land',
        responsibleActor: 'user',
        conditions: [
          {
            id: 'landed',
            kind: 'reported',
            what: 'they said they had landed',
            when: closedWindow(Date.now() + 6 * HOUR),
          },
        ],
      },
      version: 1,
      basis: 'committed',
      weight: 0.6,
      originatedInMessageId: asked.id,
      acceptedInMessageId: agreed.id,
      acceptedVersion: 1,
    });

    const service = new ExpectationsService(h.db, {} as never, repo);
    expect(await service.toRaise(userId, companionId)).toBeNull();
  });

  it('offers the episode but will not act on it for two hours', async () => {
    const { userId, companionId, say } = await talking();
    const asked = await say('assistant', 'text me when you land');
    const agreed = await say('user', 'yeah I will');

    await h.db.insert(expectations).values({
      userId,
      companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms: {
        version: 1,
        action: 'text me when you land',
        responsibleActor: 'user',
        conditions: [
          {
            id: 'landed',
            kind: 'reported',
            what: 'they said they had landed',
            when: closedWindow(Date.now() - HOUR),
          },
        ],
      },
      version: 1,
      basis: 'committed',
      weight: 0.6,
      originatedInMessageId: asked.id,
      acceptedInMessageId: agreed.id,
      acceptedVersion: 1,
    });

    const service = new ExpectationsService(h.db, {} as never, repo);
    const raisable = await service.toRaise(userId, companionId);

    expect(raisable).not.toBeNull();

    const decision = decideInitiation(
      quiet({ raisable: raisable ?? undefined }) as never,
      () => 0,
    );
    expect(decision?.reason).not.toBe('follow_up');
  });

  it('does not invent a follow-up out of an empty record', () => {
    const decision = decideInitiation(quiet() as never, () => 0);

    expect(decision?.reason).not.toBe('follow_up');
  });
});

describe('a deadline that passes in the night', () => {
  async function asleepOvernight(userId: string, companionId: string) {
    const [profile] = await h.db
      .insert(scheduleProfiles)
      .values({ userId, companionId, timezone: 'America/Chicago' })
      .returning({ id: scheduleProfiles.id });

    const days: (
      | 'MONDAY'
      | 'TUESDAY'
      | 'WEDNESDAY'
      | 'THURSDAY'
      | 'FRIDAY'
      | 'SATURDAY'
      | 'SUNDAY'
    )[] = [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
      'SUNDAY',
    ];

    await h.db.insert(scheduleTimeBlocks).values(
      days.map((dayOfWeek) => ({
        profileId: profile.id,
        dayOfWeek,
        startTime: '23:00',
        endTime: '07:00',
        activity: 'asleep',
        energyLevel: 1,
        isRecurring: true,

        adherence: 1,
      })),
    );
  }

  const smallHours = new Date('2026-10-07T08:00:00Z');

  const afternoon = new Date('2026-10-07T19:00:00Z');

  it('is noticed when she wakes, not when the window closed', async () => {
    const { userId, companionId } = await h.somebody();
    await asleepOvernight(userId, companionId);

    const schedule = new ScheduleService(
      h.db as never,
      {} as never,
      new TripsRepository(h.db as never),
    );
    const wakes = await schedule.wakesAt(userId, companionId, smallHours);

    expect(wakes).not.toBeNull();

    expect(wakes!.getTime() - smallHours.getTime()).toBe(4 * 60 * 60 * 1000);
  });

  it('is noticed straight away when she is up', async () => {
    const { userId, companionId } = await h.somebody();
    await asleepOvernight(userId, companionId);

    const schedule = new ScheduleService(
      h.db as never,
      {} as never,
      new TripsRepository(h.db as never),
    );

    expect(await schedule.wakesAt(userId, companionId, afternoon)).toBeNull();
  });

  it('is noticed straight away while she is in a waking block', async () => {
    const { userId, companionId } = await h.somebody();
    const [profile] = await h.db
      .insert(scheduleProfiles)
      .values({ userId, companionId, timezone: 'America/Chicago' })
      .returning({ id: scheduleProfiles.id });

    await h.db.insert(scheduleTimeBlocks).values({
      profileId: profile.id,
      dayOfWeek: 'WEDNESDAY',
      startTime: '13:00',
      endTime: '17:00',
      activity: 'filming',
      energyLevel: 4,
      isRecurring: true,
      adherence: 1,
    });

    const schedule = new ScheduleService(
      h.db as never,
      {} as never,
      new TripsRepository(h.db as never),
    );

    expect(await schedule.wakesAt(userId, companionId, afternoon)).toBeNull();
  });

  it('is noticed straight away when there is no schedule at all', async () => {
    const { userId, companionId } = await h.somebody();
    const schedule = new ScheduleService(
      h.db as never,
      {} as never,
      new TripsRepository(h.db as never),
    );

    expect(await schedule.wakesAt(userId, companionId, smallHours)).toBeNull();
  });

  it('is withheld from the drain until the moment arrives', async () => {
    const { userId, companionId, say } = await talking();
    const asked = await say('assistant', 'text me when you land');
    const agreed = await say('user', 'yeah I will');

    const [row] = await h.db
      .insert(expectations)
      .values({
        userId,
        companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',
        terms: {
          version: 1,
          action: 'text me when you land',
          responsibleActor: 'user',
          conditions: [
            {
              id: 'landed',
              kind: 'reported',
              what: 'they said they had landed',
              when: closedWindow(smallHours.getTime() - HOUR),
            },
          ],
        },
        version: 1,
        basis: 'committed',
        weight: 0.6,
        originatedInMessageId: asked.id,
        acceptedInMessageId: agreed.id,
        acceptedVersion: 1,
      })
      .returning({ id: expectations.id });

    const wakes = new Date(smallHours.getTime() + 4 * 60 * 60 * 1000);
    await repo.evaluate(row.id, smallHours, {
      assess: true,
      wakesAt: () => Promise.resolve(wakes),
    });

    const written = await h.db
      .select({ noticedAt: expectationEvents.noticedAt })
      .from(expectationEvents)
      .where(eq(expectationEvents.expectationId, row.id));

    expect(written.length).toBeGreaterThan(0);
    for (const event of written) {
      expect(event.noticedAt?.getTime()).toBe(wakes.getTime());
    }

    expect(await repo.unfelt(userId, companionId, 20, smallHours)).toEqual([]);

    const atBreakfast = await repo.unfelt(userId, companionId, 20, wakes);
    expect(atBreakfast.length).toBeGreaterThan(0);
  });

  it('keeps the sweep instant for a companion who is up', async () => {
    const { userId, companionId, say } = await talking();
    const asked = await say('assistant', 'text me when you land');
    const agreed = await say('user', 'yeah I will');

    const [row] = await h.db
      .insert(expectations)
      .values({
        userId,
        companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',
        terms: {
          version: 1,
          action: 'text me when you land',
          responsibleActor: 'user',
          conditions: [
            {
              id: 'landed',
              kind: 'reported',
              what: 'they said they had landed',
              when: closedWindow(afternoon.getTime() - HOUR),
            },
          ],
        },
        version: 1,
        basis: 'committed',
        weight: 0.6,
        originatedInMessageId: asked.id,
        acceptedInMessageId: agreed.id,
        acceptedVersion: 1,
      })
      .returning({ id: expectations.id });

    await repo.evaluate(row.id, afternoon, {
      assess: true,
      wakesAt: () => Promise.resolve(null),
    });

    expect(
      (await repo.unfelt(userId, companionId, 20, afternoon)).length,
    ).toBeGreaterThan(0);
  });
});

describe('rest that spans more than one block', () => {
  const schedule = () =>
    new ScheduleService(
      h.db as never,
      {} as never,
      new TripsRepository(h.db as never),
    );

  const smallHours = new Date('2026-10-07T08:00:00Z');

  async function blocks(
    userId: string,
    companionId: string,
    rows: {
      dayOfWeek:
        | 'MONDAY'
        | 'TUESDAY'
        | 'WEDNESDAY'
        | 'THURSDAY'
        | 'FRIDAY'
        | 'SATURDAY'
        | 'SUNDAY';
      startTime: string;
      endTime: string;
      energyLevel: number;
    }[],
  ) {
    const [profile] = await h.db
      .insert(scheduleProfiles)
      .values({ userId, companionId, timezone: 'America/Chicago' })
      .returning({ id: scheduleProfiles.id });

    await h.db.insert(scheduleTimeBlocks).values(
      rows.map((row) => ({
        profileId: profile.id,
        dayOfWeek: row.dayOfWeek,
        startTime: row.startTime,
        endTime: row.endTime,
        activity: 'asleep',
        energyLevel: row.energyLevel,
        isRecurring: true,
        adherence: 1,
      })),
    );
  }

  it('follows a lie-in that starts where the night ends', async () => {
    const { userId, companionId } = await h.somebody();
    await blocks(userId, companionId, [
      {
        dayOfWeek: 'TUESDAY',
        startTime: '23:00',
        endTime: '07:00',
        energyLevel: 1,
      },

      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '07:00',
        endTime: '09:00',
        energyLevel: 2,
      },
    ]);

    const wakes = await schedule().wakesAt(userId, companionId, smallHours);

    expect(wakes!.getTime() - smallHours.getTime()).toBe(6 * 60 * 60 * 1000);
  });

  it('stops where she is actually up', async () => {
    const { userId, companionId } = await h.somebody();
    await blocks(userId, companionId, [
      {
        dayOfWeek: 'TUESDAY',
        startTime: '23:00',
        endTime: '07:00',
        energyLevel: 1,
      },

      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '07:00',
        endTime: '09:00',
        energyLevel: 5,
      },

      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '09:00',
        endTime: '11:00',
        energyLevel: 1,
      },
    ]);

    const wakes = await schedule().wakesAt(userId, companionId, smallHours);

    expect(wakes!.getTime() - smallHours.getTime()).toBe(4 * 60 * 60 * 1000);
  });

  it('does not jump a gap between two rests', async () => {
    const { userId, companionId } = await h.somebody();
    await blocks(userId, companionId, [
      {
        dayOfWeek: 'TUESDAY',
        startTime: '23:00',
        endTime: '07:00',
        energyLevel: 1,
      },

      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '08:00',
        endTime: '10:00',
        energyLevel: 1,
      },
    ]);

    const wakes = await schedule().wakesAt(userId, companionId, smallHours);

    expect(wakes!.getTime() - smallHours.getTime()).toBe(4 * 60 * 60 * 1000);
  });

  it('walks no more blocks than it promises to', async () => {
    const { userId, companionId } = await h.somebody();
    await blocks(
      userId,
      companionId,
      ['03:00', '04:00', '05:00', '06:00', '07:00', '08:00'].map(
        (startTime, i) => ({
          dayOfWeek: 'WEDNESDAY' as const,
          startTime,
          endTime: ['04:00', '05:00', '06:00', '07:00', '08:00', '09:00'][i],
          energyLevel: 1,
        }),
      ),
    );

    const wakes = await schedule().wakesAt(userId, companionId, smallHours);

    expect(wakes!.getTime() - smallHours.getTime()).toBe(4 * 60 * 60 * 1000);
  });

  it('refuses to follow rest for ever', async () => {
    const { userId, companionId } = await h.somebody();
    await blocks(userId, companionId, [
      {
        dayOfWeek: 'TUESDAY',
        startTime: '23:00',
        endTime: '07:00',
        energyLevel: 1,
      },
      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '07:00',
        endTime: '13:00',
        energyLevel: 1,
      },
      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '13:00',
        endTime: '19:00',
        energyLevel: 1,
      },
      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '19:00',
        endTime: '23:00',
        energyLevel: 1,
      },
      {
        dayOfWeek: 'WEDNESDAY',
        startTime: '23:00',
        endTime: '07:00',
        energyLevel: 1,
      },
    ]);

    const wakes = await schedule().wakesAt(userId, companionId, smallHours);

    expect(wakes!.getTime() - smallHours.getTime()).toBeLessThanOrEqual(
      16 * 60 * 60 * 1000,
    );
  });
});

describe('a promise of her own that comes due in the night', () => {
  const smallHours = new Date('2026-10-07T08:00:00Z');

  it('is hers to feel in the morning, not at three', async () => {
    const { userId, companionId, say } = await talking();
    const offered = await say('assistant', 'I will send you the photo tonight');
    const agreed = await say('user', 'yes please');

    const [row] = await h.db
      .insert(expectations)
      .values({
        userId,
        companionId,

        responsibleActor: 'companion',
        proposedBy: 'companion',
        terms: {
          version: 1,
          action: 'send the photo',
          responsibleActor: 'companion',
          conditions: [
            {
              id: 'photo',
              kind: 'reported',
              what: 'the photo was sent',
              when: closedWindow(smallHours.getTime() - HOUR),
            },
          ],
        },
        version: 1,
        basis: 'committed',
        weight: 0.6,
        originatedInMessageId: offered.id,
        acceptedInMessageId: agreed.id,
        acceptedVersion: 1,
      })
      .returning({ id: expectations.id });

    const wakes = new Date(smallHours.getTime() + 4 * 60 * 60 * 1000);
    await repo.evaluate(row.id, smallHours, {
      assess: true,
      wakesAt: () => Promise.resolve(wakes),
    });

    expect(await repo.unfelt(userId, companionId, 20, smallHours)).toEqual([]);
    expect(
      (await repo.unfelt(userId, companionId, 20, wakes)).length,
    ).toBeGreaterThan(0);
  });
});
