import { and, eq } from 'drizzle-orm';

import { dailyEvents, emotionalState } from '../../db/schema';
import { Appraisal, unappraised } from '../../src/appraisal/appraisal.types';
import { EmotionService } from '../../src/emotion/emotion.service';
import { neutralResult } from '../../src/sentiment/sentiment.math';
import { VicesRepository } from '../../src/vices/vices.repository';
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

const plain: Appraisal = {
  ...unappraised('skipped'),
  source: 'llm',
  target: 'companion',
  confidence: 0.9,
  register: 'sincere',
};

function service(withVices = true) {
  const emotion = new EmotionService(
    h.db,
    {
      analyze: () => Promise.resolve({ ...neutralResult(), confidence: 0.8 }),
      remember: () => undefined,
    } as never,
    { appraise: () => Promise.resolve(plain) } as never,
    {
      getScheduleState: () => Promise.reject(new Error('no schedule')),
      timezoneOf: () => Promise.resolve('UTC'),
    } as never,
    {
      unfelt: () => Promise.resolve([]),
      markFelt: () => Promise.resolve(),
    } as never,
    {
      unfelt: () => Promise.resolve([]),
      markFelt: () => Promise.resolve(),
    } as never,
    undefined as never,
    undefined,
    undefined,
    undefined,
    withVices ? new VicesRepository(h.db) : undefined,
  );
  (
    emotion as unknown as { companionName: () => Promise<string> }
  ).companionName = () => Promise.resolve('Brielle');
  return emotion;
}

async function turn(
  content: string,
  seq: number,
  options: { decide?: 'commit' | 'discard'; withVices?: boolean } = {},
) {
  const draft = await service(options.withVices ?? true).prepareMessage(
    userId,
    companionId,
    content,
    [],
    new AbortController().signal,
    { batch: [{ seq, content }] },
  );
  if ((options.decide ?? 'commit') === 'commit') await draft.commit();
  else await draft.discard();
  return draft.value;
}

const HOUR = 60 * 60 * 1000;
async function flawDay(
  over: Partial<typeof dailyEvents.$inferInsert> = {},
): Promise<string> {
  const [row] = await h.db
    .insert(dailyEvents)
    .values({
      userId,
      companionId,
      date: new Date().toISOString().slice(0, 10),
      activity:
        'You booked two clients for the same hour and kept one waiting.',
      emotionalWeight: 4,
      viceId: 'brielle-late',
      viceFeels: 'regret',
      consequenceAt: new Date(Date.now() - HOUR),
      ...over,
    })
    .returning({ id: dailyEvents.id });
  return row.id;
}
const feltAt = async (id: string) =>
  (
    await h.db
      .select({ feltAt: dailyEvents.feltAt })
      .from(dailyEvents)
      .where(eq(dailyEvents.id, id))
  )[0].feltAt;
const valence = async () =>
  (
    await h.db
      .select({ valence: emotionalState.valence })
      .from(emotionalState)
      .where(
        and(
          eq(emotionalState.userId, userId),
          eq(emotionalState.companionId, companionId),
        ),
      )
  )[0].valence ?? 0;

describe("a flaw's cost, through a real turn", () => {
  it('is felt once its time has come, as a small regret, once', async () => {
    await turn('hey', 1, { withVices: false });
    const before = await valence();

    const id = await flawDay();
    await turn('how was your day', 2);
    expect(await feltAt(id)).toBeInstanceOf(Date);
    const after = await valence();
    expect(after).toBeLessThan(before);
    expect(before - after).toBeLessThan(5);

    await turn('what are you up to', 3);
    const again = await valence();
    expect(Math.abs(again - after)).toBeLessThan(1);
  });

  it('is not felt before it is due, nor when the flaw leaves nothing', async () => {
    const later = await flawDay({
      consequenceAt: new Date(Date.now() + 3 * HOUR),
    });
    const nothing = await flawDay({
      viceId: 'dawn-stirs',
      viceFeels: 'none',
    });
    const timeless = await flawDay({ consequenceAt: null });
    await turn('hey', 1);
    expect(await feltAt(later)).toBeNull();
    expect(await feltAt(nothing)).toBeNull();
    expect(await feltAt(timeless)).toBeNull();
  });

  it('is not spent by a turn thrown away', async () => {
    const id = await flawDay();
    await turn('hey', 1, { decide: 'discard' });
    expect(await feltAt(id)).toBeNull();
  });

  it('is written when it is all there is to settle, outside a turn', async () => {
    await turn('hey', 1, { withVices: false });
    const id = await flawDay();

    await service().settledState(userId, companionId);
    expect(await feltAt(id)).toBeInstanceOf(Date);
  });
});
