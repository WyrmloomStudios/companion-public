import { eq } from 'drizzle-orm';

import {
  conversations,
  expectationEvents,
  expectations,
  messages,
} from '../../db/schema';
import { ExpectationsRepository } from '../../src/expectations/expectations.repository';
import { ExpectationsService } from '../../src/expectations/expectations.service';
import { LAPSE_AFTER_MS } from '../../src/expectations/reconcile';
import type { Condition, Terms } from '../../src/expectations/terms';
import { resolve } from '../../src/expectations/when';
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

const DAY = 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;

async function pair(readerCaughtUp: boolean) {
  const { userId, companionId } = await h.somebody();
  const [conversation] = await h.db
    .insert(conversations)
    .values({ userId, companionId })
    .returning({ id: conversations.id });
  const [message] = await h.db
    .insert(messages)
    .values({
      conversationId: conversation.id,
      role: 'assistant',
      content: 'water the plants at some point?',
    })
    .returning({ id: messages.id, seq: messages.seq });
  const catchUp = () =>
    h.db
      .update(conversations)
      .set({ expectationsReadUpToSeq: message.seq })
      .where(eq(conversations.id, conversation.id));
  if (readerCaughtUp) await catchUp();
  return { userId, companionId, messageId: message.id, catchUp };
}

const UNTIMED: Terms = {
  version: 1,
  action: 'water the plants',
  responsibleActor: 'user',
  conditions: [
    {
      id: 'plants',
      kind: 'reported',
      what: 'watering the plants',
      when: { kind: 'open' },
    },
  ],
};

async function untimed(
  p: Awaited<ReturnType<typeof pair>>,
  daysAgo: number,
  now: number,
) {
  const at = new Date(now - daysAgo * DAY);
  const [row] = await h.db
    .insert(expectations)
    .values({
      userId: p.userId,
      companionId: p.companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms: UNTIMED,
      version: 1,
      basis: 'requested',
      weight: 0.3,
      originatedInMessageId: p.messageId,
      createdAt: at,
      updatedAt: at,
    })
    .returning({ id: expectations.id });
  await h.db.insert(expectationEvents).values({
    expectationId: row.id,
    kind: 'proposed',
    description: 'proposed',
    payload: { of: 'terms', terms: UNTIMED },
    termsVersion: 1,
    seq: 1,
    occurredAt: at,
    noticedAt: at,
    createdAt: at,
  });
  return { id: row.id, activityAt: at };
}

const stateOf = async (id: string) => {
  const [row] = await h.db
    .select({
      resolution: expectations.resolution,
      next: expectations.nextEvaluationAt,
    })
    .from(expectations)
    .where(eq(expectations.id, id));
  return row;
};

describe('an agreement the clock can never settle', () => {
  it('lapses a fortnight after anything happened, and leaves the prompt', async () => {
    const now = Date.now();
    const p = await pair(true);
    const { id } = await untimed(p, 15, now);

    const views = await new ExpectationsService(
      h.db,
      {} as never,
      repo,
    ).forPrompt(p.userId, p.companionId, new Date(now));

    expect(views).toEqual([]);
    expect(await stateOf(id)).toEqual({ resolution: 'lapsed', next: null });
  });

  it('is visited exactly when it would lapse, and not before', async () => {
    const now = Date.now();
    const p = await pair(true);
    const { id, activityAt } = await untimed(p, 3, now);
    const lapsesAt = new Date(activityAt.getTime() + LAPSE_AFTER_MS);

    await repo.evaluate(id, new Date(now));
    expect(await stateOf(id)).toEqual({
      resolution: 'pending',
      next: lapsesAt,
    });
    expect(await repo.due(new Date(now))).toEqual([]);
    expect(await repo.due(lapsesAt)).toEqual([id]);

    await repo.evaluate(id, lapsesAt, { assess: true });
    expect((await stateOf(id)).resolution).toBe('lapsed');
  });

  it('waits for the reader to catch up, so an unread "done" can still land', async () => {
    const now = Date.now();
    const p = await pair(false);
    const { id } = await untimed(p, 15, now);

    await repo.evaluate(id, new Date(now));
    expect(await stateOf(id)).toEqual({
      resolution: 'pending',
      next: new Date(now + RETRY_MS),
    });

    await p.catchUp();
    await repo.evaluate(id, new Date(now + RETRY_MS));
    expect((await stateOf(id)).resolution).toBe('lapsed');
  });

  it('is not rewritten on every turn while it waits for the reader', async () => {
    const now = Date.now();
    const p = await pair(false);
    const { id } = await untimed(p, 15, now);

    await repo.evaluate(id, new Date(now));
    const first = (await stateOf(id)).next;

    await repo.evaluate(id, new Date(now + 60_000));
    expect((await stateOf(id)).next).toEqual(first);

    await repo.evaluate(id, new Date(now + RETRY_MS), { assess: true });
    expect((await stateOf(id)).next).toEqual(new Date(now + 2 * RETRY_MS));
  });

  it('comes back when something happens to it again', async () => {
    const now = Date.now();
    const p = await pair(true);
    const { id } = await untimed(p, 15, now);
    await repo.evaluate(id, new Date(now));
    expect((await stateOf(id)).resolution).toBe('lapsed');

    await h.db.insert(expectationEvents).values({
      expectationId: id,
      kind: 'followed_up',
      description: 'asked',
      payload: {
        of: 'followed_up',
        conditionId: 'plants',
        episode: 'plants@open',
      },
      termsVersion: 1,
      seq: 2,
      occurredAt: new Date(now),
      noticedAt: new Date(now),
      createdAt: new Date(now),
    });
    await repo.evaluate(id, new Date(now));
    const back = await stateOf(id);
    expect(back.resolution).toBe('pending');
    expect(back.next!.getTime()).toBeGreaterThan(now + LAPSE_AFTER_MS - DAY);
  });
});

function dueAt(id: string, kind: Condition['kind'], said: Date): Condition {
  const intent = {
    phrase: '21:00',
    zone: 'UTC',
    zoneBasis: 'explicit' as const,
    what: { kind: 'at' as const, time: '21:00' },
  };
  const got = resolve(intent, said);
  if (!got.ok) throw new Error('fixture did not resolve');
  return {
    id,
    kind,
    what: id,
    when: {
      kind: 'window',
      intent,
      anchorAt: said.toISOString(),
      window: {
        opensAt: got.when.opensAt.toISOString(),
        closesAt: got.when.closesAt.toISOString(),
        precision: got.when.precision,
        zone: got.when.zone,
        zoneBasis: got.when.zoneBasis,
        local: got.when.local,
        phrase: got.when.phrase,
      },
    },
  };
}

async function withTerms(
  p: Awaited<ReturnType<typeof pair>>,
  terms: Terms,
  activityAt: Date,
) {
  const [row] = await h.db
    .insert(expectations)
    .values({
      userId: p.userId,
      companionId: p.companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms,
      version: 1,
      basis: 'requested',
      weight: 0.3,
      originatedInMessageId: p.messageId,
      createdAt: activityAt,
      updatedAt: activityAt,
    })
    .returning({ id: expectations.id });
  await h.db.insert(expectationEvents).values({
    expectationId: row.id,
    kind: 'proposed',
    description: 'proposed',
    payload: { of: 'terms', terms },
    termsVersion: 1,
    seq: 1,
    occurredAt: activityAt,
    noticedAt: activityAt,
    createdAt: activityAt,
  });
  return row.id;
}

describe('the clock a lapse runs on', () => {
  it('counts a closing by its boundary, so finding it late buys no extra time', async () => {
    const now = Date.now();
    const p = await pair(true);
    const said = new Date(now - 30 * DAY);
    const reported = dueAt('dinner', 'reported', new Date(now - 3 * DAY));
    const terms: Terms = {
      version: 1,
      action: 'cook dinner',
      responsibleActor: 'user',
      conditions: [reported],
    };
    const id = await withTerms(p, terms, said);
    if (reported.when.kind !== 'window') throw new Error('no window');
    const lapsesAt = new Date(
      Date.parse(reported.when.window.closesAt) + LAPSE_AFTER_MS,
    );

    await repo.evaluate(id, new Date(now));
    expect((await stateOf(id)).next).toEqual(lapsesAt);

    await repo.evaluate(id, new Date(now + 60_000));
    expect((await stateOf(id)).next).toEqual(lapsesAt);
  });

  it('does not lapse in the same pass the sweep records a verdict', async () => {
    const now = Date.now();
    const p = await pair(true);
    const said = new Date(now - 30 * DAY);
    const terms: Terms = {
      version: 1,
      action: 'send a photo and water the plants',
      responsibleActor: 'user',
      conditions: [
        dueAt('photo', 'observable', new Date(now - 20 * DAY)),
        UNTIMED.conditions[0],
      ],
    };
    const id = await withTerms(p, terms, said);

    await repo.evaluate(id, new Date(now), { assess: true });

    const verdicts = await h.db
      .select({ payload: expectationEvents.payload })
      .from(expectationEvents)
      .where(eq(expectationEvents.expectationId, id));
    expect(
      verdicts.some(
        (v) => v.payload?.of === 'assessment' && v.payload.outcome === 'failed',
      ),
    ).toBe(true);
    const state = await stateOf(id);
    expect(state.resolution).toBe('pending');
    expect(state.next!.getTime()).toBeGreaterThanOrEqual(now + LAPSE_AFTER_MS);
  });
});

describe('a second verdict about a failure she has felt', () => {
  async function failing(p: Awaited<ReturnType<typeof pair>>) {
    const [row] = await h.db
      .insert(expectations)
      .values({
        userId: p.userId,
        companionId: p.companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',
        terms: UNTIMED,
        version: 1,
        basis: 'requested',
        weight: 0.6,
        originatedInMessageId: p.messageId,
      })
      .returning({ id: expectations.id });

    const now = Date.now();
    const verdict = async (
      seq: number,
      attribution: 'unknown' | 'actor' | 'circumstance',
      felt: boolean,
    ) => {
      const [event] = await h.db
        .insert(expectationEvents)
        .values({
          expectationId: row.id,
          kind: 'assessed',
          description: `failed, ${attribution}`,
          payload: {
            of: 'assessment',
            conditionId: 'plants',
            outcome: 'failed',
            because: 'test',
            footing: 'requested',
            attribution,
          },
          termsVersion: 1,
          seq,
          occurredAt: new Date(now - (10 - seq) * 60_000),
          noticedAt: new Date(now - (10 - seq) * 60_000),
          appliedToEmotionAt: felt ? new Date(now - 60_000) : null,
        })
        .returning({ id: expectationEvents.id });
      return event.id;
    };
    return { verdict };
  }

  it('revises the felt sweep, so only the difference is unfelt', async () => {
    const p = await pair(true);
    const { verdict } = await failing(p);
    await verdict(1, 'unknown', true);
    const explained = await verdict(2, 'actor', false);

    const unfelt = await repo.unfelt(p.userId, p.companionId);
    expect(unfelt.map((e) => e.id)).toEqual([explained]);
    expect(unfelt[0]).toMatchObject({
      superseded: false,
      revises: { kind: 'assessed', outcome: 'failed', attribution: 'unknown' },
    });
  });

  it('keeps the felt sweep as the baseline when two later verdicts settle together', async () => {
    const p = await pair(true);
    const { verdict } = await failing(p);
    await verdict(1, 'unknown', true);
    const forgot = await verdict(2, 'actor', false);
    const flight = await verdict(3, 'circumstance', false);

    const unfelt = await repo.unfelt(p.userId, p.companionId);
    const byId = new Map(unfelt.map((e) => [e.id, e]));
    expect(byId.get(forgot)?.superseded).toBe(true);
    expect(byId.get(flight)).toMatchObject({
      superseded: false,
      revises: { attribution: 'unknown' },
    });
  });

  it('ignores a row whose kind and payload disagree, as the fold does', async () => {
    const p = await pair(true);
    const { verdict } = await failing(p);
    const first = await verdict(1, 'unknown', true);

    const [malformed] = await h.db
      .select({ expectationId: expectationEvents.expectationId })
      .from(expectationEvents)
      .where(eq(expectationEvents.id, first));
    await h.db.insert(expectationEvents).values({
      expectationId: malformed.expectationId,
      kind: 'assessed',
      description: 'malformed',
      payload: {
        of: 'evidence',
        conditionId: 'plants',
        association: 'actor_report',
        certain: true,
      },
      termsVersion: 1,
      seq: 2,
      occurredAt: new Date(),
      noticedAt: new Date(),
      appliedToEmotionAt: new Date(),
    } as never);
    const flight = await verdict(3, 'circumstance', false);

    const unfelt = await repo.unfelt(p.userId, p.companionId);
    expect(unfelt.find((e) => e.id === flight)).toMatchObject({
      revises: { attribution: 'unknown' },
    });
  });

  it('carries nothing extra on events that are not failures', async () => {
    const p = await pair(true);
    const { id } = await untimed(p, 0, Date.now());
    const unfelt = await repo.unfelt(p.userId, p.companionId);
    const proposed = unfelt.find((e) => e.kind === 'proposed');
    expect(proposed).toBeDefined();
    expect(proposed).not.toHaveProperty('superseded');
    expect(id).toBeDefined();
  });
});
