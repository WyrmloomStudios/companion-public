import { and, eq } from 'drizzle-orm';

import { companionGrudges } from '../../db/schema';
import { Appraisal, unappraised } from '../../src/appraisal/appraisal.types';
import { EmotionService } from '../../src/emotion/emotion.service';
import { GrudgesRepository } from '../../src/grudges/grudges.repository';
import { neutralResult } from '../../src/sentiment/sentiment.math';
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

const read = (over: Partial<Appraisal>): Appraisal => ({
  ...unappraised('skipped'),
  source: 'llm',
  target: 'companion',
  confidence: 0.9,
  ...over,
});
const insult = read({
  bid: 'attack',
  register: 'sincere',
  evidence: ["you're pathetic"],
});

function service(appraisal: Appraisal) {
  const appraise = jest.fn(() => Promise.resolve(appraisal));
  const emotion = new EmotionService(
    h.db,
    {
      analyze: () => Promise.resolve(neutralResult()),
      remember: () => undefined,
    } as never,
    { appraise } as never,
    {
      getScheduleState: () => Promise.reject(new Error('no schedule')),
      timezoneOf: () => Promise.resolve('America/Chicago'),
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
    new GrudgesRepository(h.db),
  );
  (
    emotion as unknown as { companionName: () => Promise<string> }
  ).companionName = () => Promise.resolve('Blue');
  return { emotion, appraise };
}

const batch = (seq: number, content: string) => [{ seq, content }];

async function turn(
  appraisal: Appraisal,
  content: string,
  seq: number,
  decide: 'commit' | 'discard' = 'commit',
  hints: { group?: boolean } = {},
) {
  const { emotion, appraise } = service(appraisal);
  const draft = await emotion.prepareMessage(
    userId,
    companionId,
    content,
    [],
    new AbortController().signal,
    { batch: batch(seq, content), ...hints },
  );
  if (decide === 'commit') await draft.commit();
  else await draft.discard();
  return { value: draft.value, appraise };
}

const rows = () =>
  h.db
    .select()
    .from(companionGrudges)
    .where(
      and(
        eq(companionGrudges.userId, userId),
        eq(companionGrudges.companionId, companionId),
      ),
    );

describe('a grudge, through a real turn', () => {
  it('opens on a sincere insult in their words, when the turn commits', async () => {
    const { value } = await turn(insult, "honestly you're PATHETIC", 42);

    expect(value.grudge?.open).toEqual({
      kind: 'cruel',
      cause: "you're PATHETIC",
      sourceKey: 'message:42',
    });
    const [row] = await rows();
    expect(row).toMatchObject({
      kind: 'cruel',
      cause: "you're PATHETIC",
      sourceKey: 'message:42',
      settledAt: null,
    });
  });

  it('opens nothing for a turn thrown away', async () => {
    await turn(insult, "you're pathetic", 42, 'discard');
    expect(await rows()).toEqual([]);
  });

  it('opens it once, however often the turn is read again', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(insult, "you're pathetic", 42);
    expect(await rows()).toHaveLength(1);
  });

  it('opens nothing in a room', async () => {
    await turn(insult, "you're pathetic", 42, 'commit', { group: true });
    expect(await rows()).toEqual([]);
  });

  it('is shown to the appraiser, and settled by the apology it names', async () => {
    await turn(insult, "you're pathetic", 42);

    const { appraise } = await turn(
      read({ bid: 'apology', register: 'sincere', apologyFor: 'g1' }),
      'sorry about what i said earlier',
      43,
    );

    const args = appraise.mock.calls[0] as unknown[];
    expect(args[4]).toBe(true);
    expect(args[6]).toEqual([
      expect.objectContaining({ key: 'g1', cause: "you're pathetic" }),
    ]);
    const [row] = await rows();
    expect(row.settledAt).toBeInstanceOf(Date);
    expect(row.settledBy).toBe('apology');
    expect(row.settledSource).toBe('message:43');
  });

  it('settles nothing on an apology it could not place', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(
      read({ bid: 'apology', register: 'sincere', apologyFor: null }),
      'sorry about tuesday',
      43,
    );
    const [row] = await rows();
    expect(row.settledAt).toBeNull();
  });

  it('opens nothing new, and shows nothing fresh, when a settled insult is read again', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(
      read({ bid: 'apology', register: 'sincere', apologyFor: 'g1' }),
      'sorry about that',
      43,
    );

    const { value } = await turn(insult, "you're pathetic", 42);

    expect(value.grudge ?? null).toBeNull();
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0].settledAt).toBeInstanceOf(Date);
  });

  it('settles one per apology, however often the apology is read', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(
      read({ bid: 'attack', register: 'sincere', evidence: ['shut up'] }),
      'shut up',
      44,
    );
    const sorry = read({
      bid: 'apology',
      register: 'sincere',
      apologyFor: 'g1',
    });

    await turn(sorry, 'sorry about earlier', 45);

    await turn(sorry, 'sorry about earlier', 45);

    const all = await rows();
    expect(all.filter((r) => r.settledAt !== null)).toHaveLength(1);
    expect(
      all.find((r) => r.sourceKey === 'message:44')?.settledAt,
    ).toBeInstanceOf(Date);
    expect(all.find((r) => r.sourceKey === 'message:42')?.settledAt).toBeNull();
  });

  it('marks what she was shown, on the row or by the turn that opened it', async () => {
    await turn(insult, "you're pathetic", 42);
    const repo = new GrudgesRepository(h.db);
    const at = new Date('2026-10-17T12:00:00Z');
    await repo.markShown(userId, companionId, ['draft:message:42'], at);
    const [row] = await rows();
    expect(row.shownAt?.getTime()).toBe(at.getTime());
  });
});
