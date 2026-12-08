jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import {
  companionConcerns,
  companionLifeChanges,
  concernEvents,
  scheduleProfiles,
  scheduleTimeBlocks,
  shiftConstraints,
} from '../../db/schema';
import { ConcernsService } from '../../src/concerns/concerns.service';
import { ArcProposalGenerator } from '../../src/director/generators/arc-proposal.generator';
import { ConcernOutcomeGenerator } from '../../src/director/generators/concern-outcome.generator';
import { LifeAftermathGenerator } from '../../src/director/generators/life-aftermath.generator';
import { currentAt } from '../../src/life/life';
import { LifeRepository } from '../../src/life/life.repository';
import { ClaimsRepository } from '../../src/memory/claims.repository';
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

let answer: (prompt: string) => string;
const asked: string[] = [];
const llm = {
  chat: (system: string, messages: { content: string }[]) => {
    const prompt = String(messages[0]?.content ?? system);
    asked.push(prompt);
    return Promise.resolve(answer(prompt));
  },
};

const forget = jest.fn(() => Promise.resolve());

function build() {
  const life = new LifeRepository(h.db as never);
  const concerns = new ConcernsService(h.db as never);
  const aftermath = new LifeAftermathGenerator(
    h.db as never,
    llm as never,
    { forget } as never,
    concerns,
    life,
  );
  const arcs = new ArcProposalGenerator(
    h.db as never,
    llm as never,
    {} as never,
    {} as never,
    {} as never,
    life,
    new ClaimsRepository(h.db as never),
    aftermath,

    undefined as never,
  );
  const outcomes = new ConcernOutcomeGenerator(
    h.db as never,
    llm as never,
    life,
    arcs,
  );
  return { life, concerns, arcs, outcomes };
}

async function weekFor(user: string) {
  const [profile] = await h.db
    .insert(scheduleProfiles)
    .values({ userId: user, companionId, timezone: 'America/Denver' })
    .returning({ id: scheduleProfiles.id });
  const block = (dayOfWeek: string, activity: string, isDynamic = false) => ({
    profileId: profile.id,
    dayOfWeek: dayOfWeek as never,
    startTime: '18:00',
    endTime: '02:00',
    activity,
    energyLevel: 3,
    adherence: 0.9,
    isRecurring: true,
    isDynamic,
  });
  await h.db
    .insert(scheduleTimeBlocks)
    .values([
      block('WEDNESDAY', 'Working a shift behind the bar'),
      block('FRIDAY', 'Working a shift behind the bar'),
      block('MONDAY', 'Asleep'),
      block('TUESDAY', 'Work shift', true),
    ]);
  await h.db.insert(shiftConstraints).values({
    profileId: profile.id,
    startTime: '10:00',
    endTime: '18:00',
    minDaysPerWeek: 4,
    maxDaysPerWeek: 5,
  });
  return profile.id;
}

async function blocksOf(profileId: string) {
  return h.db
    .select()
    .from(scheduleTimeBlocks)
    .where(eq(scheduleTimeBlocks.profileId, profileId));
}

const lineOf = (prompt: string, section: string, text: string): number => {
  const lines = prompt.split(section)[1].split('\n');
  const line = lines.find((l) => /^\s+\d+\./.test(l) && l.includes(text));
  if (!line) throw new Error(`No line with "${text}" under ${section}`);
  return Number(line.trim().split('.')[0]);
};

beforeEach(async () => {
  await h.reset();
  asked.length = 0;
  forget.mockClear();
  ({ userId, companionId } = await h.somebody());
});

describe('a life change, and her week and concerns following it', () => {
  it('stops the job, starts what replaces it, and lets go of what it made pointless', async () => {
    const { life, concerns, arcs } = build();
    const profileId = await weekFor(userId);
    const seeded = await life.ensureSeeded(userId, companionId, [
      'You tend bar in Austin, mostly nights.',
      'You have a younger sister.',
    ]);
    const promotion = await concerns.create({
      userId,
      companionId,
      kind: 'personal',
      description: 'getting made head bartender before summer',
    });
    const sister = await concerns.create({
      userId,
      companionId,
      kind: 'relational',
      description: 'getting my sister to call our mom back',
    });

    answer = (prompt) => {
      if (prompt.includes('ordinary week')) {
        return JSON.stringify({
          weekStops: [
            lineOf(prompt, 'THEIR WEEK:', 'behind the bar'),
            lineOf(prompt, 'THEIR WEEK:', 'Work shift'),
          ],
          weekStarts: [
            {
              activity: 'Applying for jobs',
              days: ['MONDAY', 'WEDNESDAY'],
              start: '10:00',
              end: '12:00',
            },
          ],
          concernsMoot: [
            {
              index: lineOf(
                prompt,
                'WHAT THEY WERE TRYING TO DO',
                'head bartender',
              ),
              why: 'no bar to get promoted at now',
            },
          ],
        });
      }
      if (prompt.includes('one new open loop')) {
        return JSON.stringify({
          kind: 'personal',
          description: 'finding another bar job before rent is due',
          weight: 7,
        });
      }
      return '{}';
    };

    const shown = currentAt(seeded, new Date());
    const landed = await arcs.landLifeChange(
      userId,
      companionId,
      {
        reason: 'You were let go from the bar.',
        ends: [{ index: 1, reason: 'ended' }],
        starts: [
          {
            kind: 'work',
            subject: 'work',
            detail: 'You are out of work since the bar let you go.',
            startedAt: null,
          },
        ],
      },
      seeded,
      shown,
      {
        source: 'arc',
        sourceId: randomUUID(),
        dedupeKey: 'test:fired',
        label: 'test',
      },
    );
    expect(landed).toBe(true);

    const now = currentAt(await life.load(userId, companionId), new Date());
    expect(now.map((f) => f.detail)).toEqual([
      'You have a younger sister.',
      'You are out of work since the bar let you go.',
    ]);

    const week = await blocksOf(profileId);
    expect(
      week.map((b) => `${b.dayOfWeek} ${b.activity} ${b.isDynamic}`).sort(),
    ).toEqual([
      'MONDAY Applying for jobs false',
      'MONDAY Asleep false',
      'WEDNESDAY Applying for jobs false',
    ]);
    expect(
      await h.db
        .select()
        .from(shiftConstraints)
        .where(eq(shiftConstraints.profileId, profileId)),
    ).toHaveLength(0);
    expect(forget).toHaveBeenCalledWith(userId, companionId);

    const rows = await h.db
      .select()
      .from(companionConcerns)
      .where(eq(companionConcerns.companionId, companionId));
    const status = Object.fromEntries(
      rows.map((r) => [r.description, r.status]),
    );
    expect(status['getting made head bartender before summer']).toBe(
      'abandoned',
    );
    expect(status['getting my sister to call our mom back']).toBe('open');
    expect(status['finding another bar job before rent is due']).toBe('open');
    const [why] = await h.db
      .select()
      .from(concernEvents)
      .where(eq(concernEvents.concernId, promotion));
    expect(why.description).toBe('no bar to get promoted at now');
    expect(sister).toBeTruthy();
  });

  it('changes nothing in the week when the model points past the end of it', async () => {
    const { life, arcs } = build();
    const profileId = await weekFor(userId);
    const seeded = await life.ensureSeeded(userId, companionId, [
      'You tend bar.',
    ]);
    const before = await blocksOf(profileId);

    answer = (prompt) =>
      prompt.includes('ordinary week')
        ? JSON.stringify({
            weekStops: [40, 0, -1],
            weekStarts: [],
            concernsMoot: [],
          })
        : '{}';

    await arcs.landLifeChange(
      userId,
      companionId,
      {
        reason: 'x',
        ends: [],
        starts: [
          {
            kind: 'x',
            subject: 'x',
            detail: 'You took up running.',
            startedAt: null,
          },
        ],
      },
      seeded,
      currentAt(seeded, new Date()),
      {
        source: 'arc',
        sourceId: randomUUID(),
        dedupeKey: 'test:nothing',
        label: 'test',
      },
    );

    expect((await blocksOf(profileId)).length).toBe(before.length);
    expect(
      await h.db
        .select()
        .from(shiftConstraints)
        .where(eq(shiftConstraints.profileId, profileId)),
    ).toHaveLength(1);
  });

  it("never touches another user's week of the same companion", async () => {
    const { life, arcs } = build();
    const mine = await weekFor(userId);
    const someoneElse = (await h.somebody()).userId;
    const theirs = await weekFor(someoneElse);
    const theirsBefore = await blocksOf(theirs);
    const seeded = await life.ensureSeeded(userId, companionId, [
      'You tend bar.',
    ]);

    answer = (prompt) =>
      prompt.includes('ordinary week')
        ? JSON.stringify({
            weekStops: [1, 2, 3, 4],
            weekStarts: [],
            concernsMoot: [],
          })
        : '{}';

    await arcs.landLifeChange(
      userId,
      companionId,
      { reason: 'x', ends: [{ index: 1, reason: 'ended' }], starts: [] },
      seeded,
      currentAt(seeded, new Date()),
      {
        source: 'arc',
        sourceId: randomUUID(),
        dedupeKey: 'test:mine',
        label: 'test',
      },
    );

    expect((await blocksOf(mine)).length).toBeLessThan(theirsBefore.length);
    expect(await blocksOf(theirs)).toHaveLength(theirsBefore.length);
    expect(
      await h.db
        .select()
        .from(shiftConstraints)
        .where(eq(shiftConstraints.profileId, theirs)),
    ).toHaveLength(1);
  });
});

describe('a concern ending, changing her life', () => {
  async function training() {
    const { life, concerns, outcomes } = build();
    const seeded = await life.ensureSeeded(userId, companionId, [
      "You're training to become a shift lead at the store.",
    ]);

    await h.db
      .update(companionLifeChanges)
      .set({ at: new Date(Date.now() - 24 * 60 * 60 * 1000) })
      .where(eq(companionLifeChanges.companionId, companionId));
    const concern = await concerns.create({
      userId,
      companionId,
      kind: 'personal',
      description: 'getting signed off as shift lead',
    });
    answer = (prompt) =>
      prompt.includes('has just come to an end')
        ? JSON.stringify({
            lifeChanged: true,
            lifeChange: {
              reason: 'You were signed off as shift lead.',
              ends: [
                {
                  index: lineOf(prompt, 'THEIR LIFE RIGHT NOW:', 'training'),
                  reason: 'ended',
                },
              ],
              starts: [
                {
                  kind: 'role',
                  subject: 'role',
                  detail: "You're a shift lead at the store.",
                },
              ],
            },
          })
        : '{}';
    return { life, concerns, outcomes, seeded, concern };
  }

  it('turns "training" into the role, dated when the concern ended', async () => {
    const { life, concerns, outcomes, concern } = await training();
    await concerns.recordEvent(
      concern,
      'achieved',
      'signed off today',
      'achieved',
    );
    const endedAt = new Date(Date.now() - 10 * 60_000);
    await h.db
      .update(companionConcerns)
      .set({ lastChangedAt: endedAt })
      .where(eq(companionConcerns.id, concern));

    expect(await outcomes.sweep({ userId, companionId })).toBe(1);

    const now = currentAt(await life.load(userId, companionId), new Date());
    expect(now.map((f) => f.detail)).toEqual([
      "You're a shift lead at the store.",
    ]);

    const [row] = await h.db
      .select()
      .from(companionLifeChanges)
      .where(
        and(
          eq(companionLifeChanges.companionId, companionId),
          eq(companionLifeChanges.source, 'event'),
        ),
      );
    expect(row.dedupeKey).toBe(`concern:${concern}:achieved`);

    expect(Math.abs(row.at.getTime() - endedAt.getTime())).toBeLessThan(5);
  });

  it('is asked once: a rerun of the same night costs nothing', async () => {
    const { concerns, outcomes, concern } = await training();
    await concerns.recordEvent(concern, 'achieved', 'signed off', 'achieved');

    await outcomes.sweep({ userId, companionId });
    const calls = asked.filter((p) =>
      p.includes('has just come to an end'),
    ).length;
    expect(await outcomes.sweep({ userId, companionId })).toBe(0);
    expect(
      asked.filter((p) => p.includes('has just come to an end')).length,
    ).toBe(calls);
  });

  it('leaves alone a concern that ended before last night', async () => {
    const { concerns, outcomes, concern } = await training();
    await concerns.recordEvent(concern, 'achieved', 'signed off', 'achieved');
    await h.db
      .update(companionConcerns)
      .set({ lastChangedAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) })
      .where(eq(companionConcerns.id, concern));

    expect(await outcomes.sweep({ userId, companionId })).toBe(0);
    expect(asked).toHaveLength(0);
  });

  it('does nothing for an open concern', async () => {
    const { outcomes } = await training();
    expect(await outcomes.sweep({ userId, companionId })).toBe(0);
    expect(asked).toHaveLength(0);
  });
});
