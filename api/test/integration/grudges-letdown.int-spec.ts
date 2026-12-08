import { and, asc, eq, sql } from 'drizzle-orm';

import {
  companionGrudges,
  conversations,
  expectationEvents,
  expectations,
  messages,
} from '../../db/schema';
import { ExpectationsRepository } from '../../src/expectations/expectations.repository';
import { ExpectationsService } from '../../src/expectations/expectations.service';
import { GrudgesRepository } from '../../src/grudges/grudges.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: ExpectationsRepository;

beforeAll(async () => {
  h = await harness();
  repo = new ExpectationsRepository(h.db, new GrudgesRepository(h.db));
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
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
      .returning({
        id: messages.id,
        seq: messages.seq,
        createdAt: messages.createdAt,
      });
    return row;
  };

  return { userId, companionId, conversationId: conversation.id, say };
}

const condition = (id: string, what: string) => ({
  id,
  what,
  kind: 'reported' as const,
  when: { kind: 'open' as const },
});

async function agreed(
  over: {
    basis?: 'requested' | 'committed';
    responsibleActor?: 'user' | 'companion';
    conditions?: ReturnType<typeof condition>[];
  } = {},
) {
  const pair = await talking();
  const from = await pair.say('user', 'yeah I will, tonight');
  const basis = over.basis ?? 'committed';
  const responsibleActor = over.responsibleActor ?? 'user';
  const [row] = await h.db
    .insert(expectations)
    .values({
      userId: pair.userId,
      companionId: pair.companionId,
      responsibleActor,
      proposedBy: 'companion',
      terms: {
        version: 1,
        action: 'call you tonight',
        responsibleActor,
        conditions: over.conditions ?? [condition('call', 'the call happens')],
      },
      version: 1,
      basis,
      weight: 1,
      resolution: 'pending',
      originatedInMessageId: from.id,
      ...(basis === 'committed'
        ? { acceptedInMessageId: from.id, acceptedVersion: 1 }
        : {}),
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never)
    .returning({ id: expectations.id });
  return { ...pair, expectationId: row.id };
}

const grudges = () =>
  h.db.select().from(companionGrudges).orderBy(asc(companionGrudges.createdAt));

const explanations = (expectationId: string) =>
  h.db
    .select({ payload: expectationEvents.payload })
    .from(expectationEvents)
    .where(
      and(
        eq(expectationEvents.expectationId, expectationId),
        eq(expectationEvents.kind, 'assessed'),
      ),
    );

describe('a missed agreement they say was their own doing', () => {
  it('is held, with what they undertook, from when they said it', async () => {
    const { say, expectationId } = await agreed();
    const owning = await say('user', 'ugh I forgot');

    await repo.explain({
      expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });

    const [held, ...rest] = await grudges();
    expect(rest).toEqual([]);
    expect(held).toMatchObject({
      kind: 'let_down',
      cause: 'call you tonight',
      expectationId,
      sourceKey: `agreement:${expectationId}:${owning.id}`,
      settledAt: null,
    });
    expect(held.openedAt.getTime()).toBe(owning.createdAt!.getTime());
  });

  it('is not held when the reason was not theirs', async () => {
    const { say, expectationId } = await agreed();
    const excusing = await say('user', 'my flight got cancelled');

    await repo.explain({
      expectationId,
      conditionId: 'call',
      attribution: 'circumstance',
      because: 'my flight got cancelled',
      inMessageId: excusing.id,
    });

    expect(await grudges()).toEqual([]);
  });

  it('is not held over a request they never agreed to, or over her own', async () => {
    const asked = await agreed({ basis: 'requested' });
    const forgot = await asked.say('user', 'I forgot');
    await repo.explain({
      expectationId: asked.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: forgot.id,
    });

    const hers = await agreed({ responsibleActor: 'companion' });
    const slipped = await hers.say('assistant', 'I forgot, sorry');
    await repo.explain({
      expectationId: hers.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: slipped.id,
    });

    expect(await grudges()).toEqual([]);
  });

  it('is one grudge, and one judgement, however often they say it', async () => {
    const { say, expectationId } = await agreed();
    for (const words of ['I forgot', 'yeah I just forgot']) {
      const owning = await say('user', words);
      await repo.explain({
        expectationId,
        conditionId: 'call',
        attribution: 'actor',
        because: words,
        inMessageId: owning.id,
      });
    }

    expect(await grudges()).toHaveLength(1);
    expect(await explanations(expectationId)).toHaveLength(1);
  });

  it('is one grudge for one admission about two parts, naming the part only when not all of it', async () => {
    const both = await agreed({
      conditions: [
        condition('dinner', 'dinner is cooked'),
        condition('photo', 'a picture of it arrives'),
      ],
    });
    const owning = await both.say('user', 'I forgot all of it');
    for (const conditionId of ['dinner', 'photo'])
      await repo.explain({
        expectationId: both.expectationId,
        conditionId,
        attribution: 'actor',
        because: 'I forgot',
        inMessageId: owning.id,
      });

    const [held, ...rest] = await grudges();
    expect(rest).toEqual([]);
    expect(held.cause).toBe('call you tonight');

    await h.reset();
    const part = await agreed({
      conditions: [
        condition('dinner', 'dinner is cooked'),
        condition('photo', 'a picture of it arrives'),
      ],
    });
    const forgot = await part.say('user', 'cooked, but I forgot the photo');
    await repo.explain({
      expectationId: part.expectationId,
      conditionId: 'photo',
      attribution: 'actor',
      because: 'I forgot the photo',
      inMessageId: forgot.id,
    });
    expect((await grudges())[0].cause).toBe(
      'call you tonight (the part not done: a picture of it arrives)',
    );
  });
});

describe('when the record changes its mind', () => {
  async function owned() {
    const pair = await agreed();
    const owning = await pair.say('user', 'I forgot');
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });
    return pair;
  }

  const explainAs = async (
    pair: Awaited<ReturnType<typeof agreed>>,
    attribution: 'actor' | 'circumstance',
    words: string,
  ) => {
    const said = await pair.say('user', words);
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution,
      because: words,
      inMessageId: said.id,
    });
  };

  it('settles as corrected when it turns out not to have been their doing', async () => {
    const pair = await owned();
    await explainAs(pair, 'circumstance', 'actually my flight was cancelled');

    const [held] = await grudges();
    expect(held).toMatchObject({ settledBy: 'corrected' });
    expect(held.settledAt).toBeInstanceOf(Date);
  });

  it('settles as corrected when it was done after all', async () => {
    const pair = await owned();
    const later = await pair.say('user', 'called you this morning');
    await repo.evidence({
      expectationId: pair.expectationId,
      conditionId: 'call',
      association: 'actor_report',
      certain: false,
      inMessageId: later.id,
    });

    expect((await grudges())[0]).toMatchObject({ settledBy: 'corrected' });
  });

  it('opens a new one when they own it again after an excuse', async () => {
    const pair = await owned();
    await explainAs(pair, 'circumstance', 'my flight was cancelled');

    await explainAs(pair, 'actor', 'ok honestly, I forgot');

    const rows = await grudges();
    expect(rows.map((r) => r.settledBy)).toEqual(['corrected', null]);
  });

  it('honours an excuse given a second time, after owning it in between', async () => {
    const pair = await agreed();
    await explainAs(pair, 'circumstance', 'my flight was cancelled');
    await explainAs(pair, 'actor', 'fine, I forgot');

    await explainAs(
      pair,
      'circumstance',
      'no really, the flight was cancelled',
    );

    const rows = await grudges();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ settledBy: 'corrected' });
  });

  it('keeps it when the rest of the agreement is withdrawn', async () => {
    const pair = await agreed({
      conditions: [
        condition('call', 'the call happens'),
        condition('photo', 'a picture arrives'),
      ],
    });
    await explainAs(pair, 'actor', 'I forgot to call');
    const dropping = await pair.say('user', "let's forget the photo");
    const closed = await repo.close({
      expectationId: pair.expectationId,
      as: 'declined',
      inMessageId: dropping.id,
    });
    expect(closed).toMatchObject({ ok: true });

    expect((await grudges())[0].settledAt).toBeNull();
  });
});

describe('an apology heard in the admission', () => {
  it('opens it already settled, by that message, outside the appraiser', async () => {
    const { say, expectationId } = await agreed();
    const sorry = await say('user', "I'm so sorry, I forgot");

    await repo.explain({
      expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      apologised: true,
      inMessageId: sorry.id,
    });

    const [held] = await grudges();
    expect(held).toMatchObject({
      kind: 'let_down',
      settledBy: 'apology',
      settledSource: `explained:${Number(sorry.seq)}`,
    });
  });

  it('settles one already held when a later admission brings the apology', async () => {
    const { say, expectationId } = await agreed();
    const owning = await say('user', 'I forgot');
    await repo.explain({
      expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });
    expect((await grudges())[0].settledAt).toBeNull();

    const sorry = await say('user', "sorry I forgot, that's on me");
    await repo.explain({
      expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      apologised: true,
      inMessageId: sorry.id,
    });

    const rows = await grudges();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceKey: `agreement:${expectationId}:${owning.id}`,
      settledBy: 'apology',
      settledSource: `explained:${Number(sorry.seq)}`,
    });
  });
});

describe('an agreement she is still holding against them', () => {
  const service = () =>
    new ExpectationsService(h.db, { chat: jest.fn() } as never, repo);

  async function heldFor(days: number) {
    const pair = await agreed();
    const owning = await pair.say('user', 'I forgot');
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });
    const then = new Date(Date.now() - days * 86_400_000);
    await h.db
      .update(expectations)
      .set({ updatedAt: then })
      .where(eq(expectations.id, pair.expectationId));
    await h.db.update(companionGrudges).set({ openedAt: then });
    return pair;
  }

  it('stays open to correction past the usual window while it is held', async () => {
    const { conversationId, expectationId } = await heldFor(5);
    const offered = await (
      service() as never as {
        openFor: (
          userId: string,
          companionId: string,
          now: Date,
        ) => Promise<{ id: string }[]>;
      }
    ).openFor(
      (await h.db.select().from(conversations))[0].userId,
      (await h.db.select().from(conversations))[0].companionId,
      new Date(),
    );
    expect(offered.map((one) => one.id)).toContain(expectationId);
    expect(
      await (
        service() as never as { hasOpen: (id: string) => Promise<boolean> }
      ).hasOpen(conversationId),
    ).toBe(true);
  });

  it('is out of reach once nothing is held over it', async () => {
    const { conversationId, expectationId } = await heldFor(5);
    await h.db
      .update(companionGrudges)
      .set({ settledAt: new Date(), settledBy: 'apology' });
    const [pair] = await h.db.select().from(conversations);

    const offered = await (
      service() as never as {
        openFor: (
          userId: string,
          companionId: string,
          now: Date,
        ) => Promise<{ id: string }[]>;
      }
    ).openFor(pair.userId, pair.companionId, new Date());
    expect(offered.map((one) => one.id)).not.toContain(expectationId);
    expect(
      await (
        service() as never as { hasOpen: (id: string) => Promise<boolean> }
      ).hasOpen(conversationId),
    ).toBe(false);

    const [{ n }] = await h.db
      .execute<{
        n: number;
      }>(sql`select count(*)::int as n from ${companionGrudges}`)
      .then((r) => r.rows);
    expect(n).toBe(1);
  });
});

describe('a grudge that cannot be written', () => {
  it('never costs the explanation it came from', async () => {
    const broken = new ExpectationsRepository(h.db, {
      keepLetDowns: (tx: { execute: (q: unknown) => Promise<unknown> }) =>
        tx.execute(sql`select * from no_such_table`),
    } as never);
    const { say, expectationId } = await agreed();
    const owning = await say('user', 'I forgot');

    const written = await broken.explain({
      expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });

    expect(written).toMatchObject({ ok: true });
    expect(await explanations(expectationId)).toHaveLength(1);
    expect(await grudges()).toEqual([]);
  });
});

describe('a second review', () => {
  const two = () =>
    agreed({
      conditions: [
        condition('dinner', 'dinner is cooked'),
        condition('photo', 'a picture of it arrives'),
      ],
    });
  const explainPart = async (
    pair: Awaited<ReturnType<typeof agreed>>,
    conditionId: string,
    attribution: 'actor' | 'circumstance',
    words: string,
    apologised = false,
  ) => {
    const said = await pair.say('user', words);
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId,
      attribution,
      because: words,
      apologised,
      inMessageId: said.id,
    });
    return said;
  };

  it('keeps one grudge, settled as it was, when one part is excused and another stands', async () => {
    const pair = await two();
    const first = await explainPart(pair, 'dinner', 'actor', 'forgot dinner');
    await explainPart(pair, 'photo', 'actor', 'and the photo');

    await h.db.update(companionGrudges).set({
      settledAt: new Date(),
      settledBy: 'apology',
      settledSource: 'message:99',
    });

    await explainPart(
      pair,
      'dinner',
      'circumstance',
      'actually the oven broke',
    );

    const rows = await grudges();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceKey: `agreement:${pair.expectationId}:${first.id}`,
      settledBy: 'apology',
    });
  });

  it('forgives a part only for the part apologised for', async () => {
    const pair = await two();
    await explainPart(pair, 'dinner', 'actor', 'sorry I forgot dinner', true);
    await explainPart(pair, 'photo', 'actor', 'not sorry about the photo');
    expect((await grudges())[0].settledAt).toBeNull();

    await explainPart(
      pair,
      'photo',
      'actor',
      'ok sorry about the photo too',
      true,
    );
    expect((await grudges())[0]).toMatchObject({ settledBy: 'apology' });
  });

  it('holds the part not apologised for when both are owned in one message', async () => {
    const pair = await two();
    const said = await pair.say(
      'user',
      "sorry I didn't cook dinner. not apologising for skipping the photo",
    );

    for (const [conditionId, apologised] of [
      ['dinner', true],
      ['photo', false],
    ] as const)
      await repo.explain({
        expectationId: pair.expectationId,
        conditionId,
        attribution: 'actor',
        because: 'skipped it',
        apologised,
        inMessageId: said.id,
      });

    const rows = await grudges();
    expect(rows).toHaveLength(1);
    expect(rows[0].settledAt).toBeNull();

    expect(rows[0].cause).toBe('call you tonight');
  });

  it('offers a closed agreement it is still held over, for corrections', async () => {
    const pair = await two();
    await explainPart(pair, 'dinner', 'actor', 'I forgot dinner');
    const dropping = await pair.say('user', "let's skip the photo");
    expect(
      await repo.close({
        expectationId: pair.expectationId,
        as: 'declined',
        inMessageId: dropping.id,
      }),
    ).toMatchObject({ ok: true });

    const svc = new ExpectationsService(
      h.db,
      { chat: jest.fn() } as never,
      repo,
    );
    const offered = await (
      svc as never as {
        openFor: (
          u: string,
          c: string,
          now: Date,
        ) => Promise<{ id: string; correctionsOnly: boolean }[]>;
      }
    ).openFor(pair.userId, pair.companionId, new Date());
    expect(offered).toEqual([
      expect.objectContaining({
        id: pair.expectationId,
        correctionsOnly: true,
      }),
    ]);
  });

  it("counts an apology the reader spent as that message's one", async () => {
    const pair = await agreed();
    const sorry = await explainPart(
      pair,
      'call',
      'actor',
      'sorry, forgot',
      true,
    );
    const store = new GrudgesRepository(h.db);

    expect(
      await store.spent(
        pair.userId,
        pair.companionId,
        `message:${Number(sorry.seq)}`,
      ),
    ).toMatchObject({ settled: true });
    expect(
      await store.spent(pair.userId, pair.companionId, 'message:9999'),
    ).toMatchObject({ settled: false });
  });

  it('repairs one a failed write left held after the record corrected it', async () => {
    const pair = await agreed();
    await explainPart(pair, 'call', 'actor', 'I forgot');

    const broken = new ExpectationsRepository(h.db, {
      keepLetDowns: () => Promise.reject(new Error('down')),
    } as never);
    const excuse = await pair.say('user', 'actually my flight was cancelled');
    await broken.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution: 'circumstance',
      because: 'my flight was cancelled',
      inMessageId: excuse.id,
    });
    expect((await grudges())[0].settledAt).toBeNull();

    await repo.repairLetDowns(pair.userId, pair.companionId);

    expect((await grudges())[0]).toMatchObject({ settledBy: 'corrected' });
  });
});

describe('work reported after a failure', () => {
  const evidenceRows = (expectationId: string) =>
    h.db
      .select({ id: expectationEvents.id })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'evidence'),
        ),
      );
  const report = async (
    pair: Awaited<ReturnType<typeof agreed>>,
    words: string,
  ) => {
    const said = await pair.say('user', words);
    return repo.evidence({
      expectationId: pair.expectationId,
      conditionId: 'call',
      association: 'actor_report',
      certain: false,
      inMessageId: said.id,
    });
  };

  it('counts the real thing after a report and an admission, and corrects the grudge', async () => {
    const pair = await agreed();
    await report(pair, 'called you');
    const owning = await pair.say('user', 'wait no, I forgot');
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });
    expect((await grudges())[0].settledAt).toBeNull();

    await report(pair, 'ok actually called you now');

    expect(await evidenceRows(pair.expectationId)).toHaveLength(2);
    expect((await grudges())[0]).toMatchObject({ settledBy: 'corrected' });
    const [row] = await h.db
      .select({ resolution: expectations.resolution })
      .from(expectations)
      .where(eq(expectations.id, pair.expectationId));
    expect(row.resolution).toBe('fulfilled');
  });

  it('is one fulfilment however often the same work is reported', async () => {
    const pair = await agreed();
    await report(pair, 'called you');
    await report(pair, 'did you see I called?');
    expect(await evidenceRows(pair.expectationId)).toHaveLength(1);
  });
});

describe('what counts toward "the second time in a month"', () => {
  it('counts what they owned and what they apologised for, never what was corrected', async () => {
    const owned = await agreed();
    const forgot = await owned.say('user', 'I forgot');
    await repo.explain({
      expectationId: owned.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: forgot.id,
    });
    const excused = await agreed();
    const first = await excused.say('user', 'I forgot');
    await repo.explain({
      expectationId: excused.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: first.id,
    });
    const flight = await excused.say(
      'user',
      'actually my flight was cancelled',
    );
    await repo.explain({
      expectationId: excused.expectationId,
      conditionId: 'call',
      attribution: 'circumstance',
      because: 'my flight was cancelled',
      inMessageId: flight.id,
    });

    const store = new GrudgesRepository(h.db);
    const counted = [
      ...(await store.history(owned.userId, owned.companionId, new Date()))
        .incidents,
      ...(await store.history(excused.userId, excused.companionId, new Date()))
        .incidents,
    ];
    expect(counted).toHaveLength(1);
    expect(counted[0]).toMatchObject({ kind: 'let_down' });
  });

  it('does not count one apologised for and then shown not to be theirs', async () => {
    const pair = await agreed();
    const sorry = await pair.say('user', 'sorry, I forgot');
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution: 'actor',
      because: 'I forgot',
      apologised: true,
      inMessageId: sorry.id,
    });
    expect((await grudges())[0]).toMatchObject({ settledBy: 'apology' });

    const flight = await pair.say('user', 'actually my flight was cancelled');
    await repo.explain({
      expectationId: pair.expectationId,
      conditionId: 'call',
      attribution: 'circumstance',
      because: 'my flight was cancelled',
      inMessageId: flight.id,
    });

    expect((await grudges())[0]).toMatchObject({ settledBy: 'corrected' });
    const { incidents } = await new GrudgesRepository(h.db).history(
      pair.userId,
      pair.companionId,
      new Date(),
    );
    expect(incidents).toEqual([]);
  });

  it('says the record is whole only while nothing could have been pruned', async () => {
    const pair = await agreed();
    const store = new GrudgesRepository(h.db);
    expect(
      (await store.history(pair.userId, pair.companionId, new Date())).complete,
    ).toBe(true);
    await h.db.insert(companionGrudges).values(
      Array.from({ length: 50 }, (_, i) => ({
        userId: pair.userId,
        companionId: pair.companionId,
        kind: 'cruel',
        cause: 'shut up',
        sourceKey: `message:${1000 + i}`,
        openedAt: new Date(Date.now() - i * 60_000),
      })),
    );
    expect(
      (await store.history(pair.userId, pair.companionId, new Date())).complete,
    ).toBe(false);
  });
});
