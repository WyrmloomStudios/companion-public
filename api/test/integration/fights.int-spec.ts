import { and, asc, eq } from 'drizzle-orm';

import {
  companionGrudges,
  companionHurts,
  emotionalState,
  pairArguments,
  pairFights,
} from '../../db/schema';
import { Appraisal, unappraised } from '../../src/appraisal/appraisal.types';
import { EmotionService } from '../../src/emotion/emotion.service';
import { FightsRepository } from '../../src/fights/fights.repository';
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
const hurtBy = (words: string) =>
  read({ register: 'sincere', repair: 'hurt', repairEvidence: words });
const accepted = read({ register: 'sincere', repair: 'accepted' });
const apology = read({
  bid: 'apology',
  register: 'sincere',
  apologyFor: 'g1',
});

let lastAppraise: jest.Mock;

const forced = (): unknown => (lastAppraise.mock.calls[0] as unknown[])[4];

function service(appraisal: Appraisal) {
  const appraise = jest.fn(() => Promise.resolve(appraisal));
  lastAppraise = appraise;
  const emotion = new EmotionService(
    h.db,
    {
      analyze: () => Promise.resolve({ ...neutralResult(), confidence: 0.8 }),
      remember: () => undefined,
    } as never,
    { appraise } as never,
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
    new GrudgesRepository(h.db),
    new FightsRepository(h.db),
  );
  (
    emotion as unknown as { companionName: () => Promise<string> }
  ).companionName = () => Promise.resolve('Blue');
  return emotion;
}

async function turn(
  appraisal: Appraisal,
  content: string,
  seq: number,
  options: { decide?: 'commit' | 'discard'; group?: boolean } = {},
) {
  const draft = await service(appraisal).prepareMessage(
    userId,
    companionId,
    content,
    [],
    new AbortController().signal,
    { batch: [{ seq, content }], group: options.group },
  );
  if ((options.decide ?? 'commit') === 'commit') await draft.commit();
  else await draft.discard();
  return draft.value;
}

const pair = <T extends { userId: unknown; companionId: unknown }>(t: T) =>
  and(eq(t.userId as never, userId), eq(t.companionId as never, companionId));
const fights = () =>
  h.db
    .select()
    .from(pairFights)
    .where(pair(pairFights))
    .orderBy(asc(pairFights.createdAt));
const hurts = () =>
  h.db.select().from(companionHurts).where(pair(companionHurts));
const grudges = () =>
  h.db.select().from(companionGrudges).where(pair(companionGrudges));

describe('a fight, through real turns', () => {
  it('opens on an insult, and a hurt she causes soon after is part of it', async () => {
    await turn(insult, "you're pathetic", 42);
    const value = await turn(
      hurtBy('what you said about my job really hurt'),
      'what you said about my job really hurt',
      43,
    );

    expect(value.hurt?.open?.cause).toBe(
      'what you said about my job really hurt',
    );
    const [fight, ...more] = await fights();
    expect(more).toEqual([]);
    expect((await grudges())[0].fightId).toBe(fight.id);
    const [hurt] = await hurts();
    expect(hurt).toMatchObject({
      cause: 'what you said about my job really hurt',
      sourceKey: 'message:43',
      fightId: fight.id,
      closedAt: null,
    });
  });

  it('is made up by the apology and the acceptance together, not either alone', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(hurtBy('that hurt'), 'that hurt', 43);

    await turn(apology, "i'm sorry about what i said", 44);
    expect((await fights())[0].madeUpAt).toBeNull();

    await turn(accepted, "it's okay, i forgive you", 45);
    const [fight] = await fights();
    expect(fight.madeUpAt).toBeInstanceOf(Date);
    expect(fight.madeUpSource).toBe('message:45');
    expect((await hurts())[0]).toMatchObject({ closedBy: 'accepted' });
  });

  it('starts a new fight with an insult after making up', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(apology, "i'm sorry about what i said", 43);
    expect((await fights())[0].madeUpAt).toBeInstanceOf(Date);

    await turn(
      read({ bid: 'attack', register: 'sincere', evidence: ['shut up'] }),
      'shut up',
      44,
    );

    const all = await fights();
    expect(all).toHaveLength(2);
    expect(all[1].madeUpAt).toBeNull();
  });

  it('keeps one hurt when they come back to it, its clock moved on', async () => {
    await turn(hurtBy('that hurt'), 'that hurt', 42);
    await turn(hurtBy('it still hurts'), 'it still hurts', 43);

    const [hurt, ...more] = await hurts();
    expect(more).toEqual([]);
    expect(hurt.cause).toBe('that hurt');
    expect(hurt.lastReproachedAt.getTime()).toBeGreaterThanOrEqual(
      hurt.openedAt.getTime(),
    );
  });

  it('records a hurt in a room without words, and in no fight', async () => {
    await turn(hurtBy('that hurt'), 'that hurt', 42, { group: true });

    const [hurt] = await hurts();
    expect(hurt).toMatchObject({ cause: null, fightId: null });
    expect(await fights()).toEqual([]);
  });

  it('records nothing for a turn thrown away', async () => {
    await turn(insult, "you're pathetic", 42, { decide: 'discard' });
    await turn(hurtBy('that hurt'), 'that hurt', 43, { decide: 'discard' });
    expect(await fights()).toEqual([]);
    expect(await hurts()).toEqual([]);
  });
});
describe('a review of fights', () => {
  const feel = (over: Partial<typeof emotionalState.$inferInsert>) =>
    h.db.update(emotionalState).set(over).where(pair(emotionalState));
  const ordinary = read({ register: 'sincere' });

  it('makes up on a later turn, once she is no longer sore', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(hurtBy('that hurt'), 'that hurt', 43);

    await feel({ trustScore: 0, interactionCount: 30, guard: 100, warmth: 0 });
    await turn(apology, "i'm sorry about what i said", 44);
    await turn(accepted, "it's okay, i forgive you", 45);
    expect((await fights())[0].madeUpAt).toBeNull();

    await feel({ trustScore: 0.9, guard: 20, warmth: 70 });
    await turn(ordinary, 'how was your day', 46);
    const [fight] = await fights();
    expect(fight.madeUpAt).toBeInstanceOf(Date);
    expect(fight.madeUpSource).toBe('message:46');
  });

  it('is never made up when a part placed in it is gone', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(hurtBy('that hurt'), 'that hurt', 43);
    expect((await fights())[0].parts).toBe(2);

    await h.db.delete(companionGrudges).where(pair(companionGrudges));
    await turn(accepted, "it's okay, i forgive you", 44);
    expect((await fights())[0].madeUpAt).toBeNull();
  });

  it('makes no fight when nothing it was given is there to place', async () => {
    const store = new FightsRepository(h.db);
    const placed = await h.db.transaction((tx) =>
      store.place(
        tx,
        { userId, companionId },
        { grudgeSource: 'message:999', hurtId: null },
        new Date(),
        7,
      ),
    );
    expect(placed).toBeNull();
    expect(await fights()).toEqual([]);
  });

  it('marks a fight begun this turn shown through its incident', async () => {
    await turn(insult, "you're pathetic", 42);
    await turn(hurtBy('that hurt'), 'that hurt', 43);
    const at = new Date();
    await new FightsRepository(h.db).markShown(
      { userId, companionId },
      'draft:message:42',
      at,
    );
    expect((await fights())[0].shownAt?.getTime()).toBe(at.getTime());
  });
});

describe("a reviewer's third pass, through real turns", () => {
  it('places a hurt from a room in a fight when it is raised one-to-one', async () => {
    await turn(hurtBy('that hurt'), 'that hurt', 42, { group: true });
    expect((await hurts())[0].fightId).toBeNull();

    await turn(hurtBy('it still hurts'), 'it still hurts', 43);

    const [fight] = await fights();
    const [hurt] = await hurts();
    expect(hurt.fightId).toBe(fight.id);
    expect(fight.parts).toBe(1);
  });

  it('reads a fight still live however many newer ones came after', async () => {
    await turn(hurtBy('that hurt'), 'that hurt', 42);
    const [first] = await fights();
    const store = new FightsRepository(h.db);

    for (let i = 0; i < 6; i++)
      await h.db.insert(pairFights).values({
        userId,
        companionId,
        openedAt: new Date(Date.now() + (i + 1) * 1000),
        madeUpAt: new Date(),
      });
    const ids = (
      await store.recent({ userId, companionId }, new Date(), 7)
    ).map((v) => v.fight.id);
    expect(ids).toContain(first.id);
  });
});

describe('an argument, through real turns', () => {
  const conflict = (words: string) =>
    read({
      register: 'sincere',
      contest: 'conflict',
      contestAbout: 'whether to take the job',
      contestEvidence: words,
    });
  const peace = read({ register: 'sincere', contest: 'peace' });
  const argued = () =>
    h.db
      .select()
      .from(pairArguments)
      .where(pair(pairArguments))
      .orderBy(asc(pairArguments.createdAt));

  it('is a disagreement after one push, and an argument after a second', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42);
    expect(await argued()).toHaveLength(1);
    expect(await fights()).toEqual([]);

    const value = await turn(
      conflict("it's my decision"),
      "it's my decision",
      43,
    );
    expect(value.argument?.promotes?.firstSource).toBe('message:42');

    const [row] = await argued();
    expect(row).toMatchObject({
      pushes: 2,
      secondSource: 'message:43',
      quote: "you're not listening",
      about: 'whether to take the job',
    });
    const [fight] = await fights();
    expect(row.fightId).toBe(fight.id);
    expect(fight.parts).toBe(1);
  });

  it('counts the same message once, however often it is read', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42);
    await turn(conflict("it's my decision"), "it's my decision", 43);
    await turn(conflict("it's my decision"), "it's my decision", 43);
    expect((await argued())[0].pushes).toBe(2);
    expect((await fights())[0].parts).toBe(1);
  });

  it('is put down by peace, and that makes it up', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42);
    await turn(conflict("it's my decision"), "it's my decision", 43);
    await turn(peace, 'okay, truce', 44);

    expect((await argued())[0]).toMatchObject({
      settledBy: 'peace',
      settledSource: 'message:44',
    });
    const [fight] = await fights();
    expect(fight.madeUpAt).toBeInstanceOf(Date);
    expect(fight.madeUpSource).toBe('message:44');
  });

  it('lets a disagreement go once put down, so a later push starts again', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42);
    await turn(peace, 'okay, truce', 43);
    await turn(conflict('ugh, whatever'), 'ugh, whatever', 44);

    const rows = await argued();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ pushes: 1, settledAt: null });
    expect(await fights()).toEqual([]);
  });

  it('reads every turn while one is in play, and not otherwise', async () => {
    const flat = read({ register: 'sincere' });
    await turn(flat, 'how was your day', 41);
    expect(forced()).toBe(false);

    await turn(conflict("you're not listening"), "you're not listening", 42);
    await turn(flat, 'ok', 43);
    expect(forced()).toBe(true);
  });

  it('does not let a replayed peace settle a newer argument, nor an old push count again', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42);
    await turn(conflict("it's my decision"), "it's my decision", 43);
    await turn(peace, 'okay, truce', 44);
    await turn(conflict('here we go again'), 'here we go again', 45);
    await turn(conflict('you never listen'), 'you never listen', 46);

    await turn(peace, 'okay, truce', 44);

    await turn(conflict("you're not listening"), "you're not listening", 42);

    const rows = await argued();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ settledBy: 'peace', pushes: 2 });
    expect(rows[1]).toMatchObject({ settledAt: null, pushes: 2 });
  });

  it('does not tell the reply of an argument a lapsed disagreement cannot make', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42);
    await h.db
      .update(pairArguments)
      .set({ lastAt: new Date(Date.now() - 2 * 60 * 60 * 1000 - 60_000) })
      .where(pair(pairArguments));

    const value = await turn(
      conflict("it's my decision"),
      "it's my decision",
      43,
    );

    expect(value.argument?.promotes ?? null).toBeNull();
    const rows = await argued();
    expect(rows).toHaveLength(2);
    expect(await fights()).toEqual([]);
  });

  it('is nothing in a room', async () => {
    await turn(conflict("you're not listening"), "you're not listening", 42, {
      group: true,
    });
    await turn(conflict("it's my decision"), "it's my decision", 43, {
      group: true,
    });
    expect(await argued()).toEqual([]);
    expect(await fights()).toEqual([]);
  });
});
