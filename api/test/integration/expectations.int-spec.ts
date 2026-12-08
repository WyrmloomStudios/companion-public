import { and, asc, eq, sql } from 'drizzle-orm';

import {
  conversations,
  expectationEvents,
  expectations,
  messages,
} from '../../db/schema';
import { ExpectationsRepository } from '../../src/expectations/expectations.repository';
import { MessageRepository } from '../../src/database/message.repository';
import {
  FADES_BY_MS,
  trustOwed,
} from '../../src/expectations/expectations.trust';
import {
  ExpectationsService,
  UNDESCRIBED_GRACE_MS,
} from '../../src/expectations/expectations.service';
import { readProposal, termsFrom } from '../../src/expectations/read';
import { LAPSE_AFTER_MS } from '../../src/expectations/reconcile';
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

class Scripted {
  readonly asked: string[] = [];
  constructor(
    private replies: string[],
    private delayMs = 0,
  ) {}
  async chat(
    _system: string,
    turns: { role: string; content: string }[] = [],
  ): Promise<string> {
    this.asked.push(turns.map((turn) => turn.content).join('\n'));
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const next = this.replies.shift();
    if (next === undefined) throw new Error('script exhausted');
    return next;
  }
}

const nothing = JSON.stringify({ operations: [] });

const LONDON = 'Europe/London';

function proposalReply(date: string) {
  return JSON.stringify({
    operations: [
      {
        op: 'create',
        action: 'cook dinner',
        responsibleActor: 'user',
        basis: 'requested',
        weight: 0.4,
        conditions: [
          {
            id: 'dinner',
            kind: 'reported',
            what: 'dinner is cooked',
            time: {
              phrase: 'tomorrow at 7:30',
              namedZone: null,
              what: { kind: 'at', date, time: '19:30' },
            },
          },
        ],
      },
    ],
  });
}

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

const service = (llm: Scripted) =>
  new ExpectationsService(h.db, llm as never, repo);

const live = async (userId: string, companionId: string) =>
  (
    await h.db
      .select({
        basis: expectations.basis,
        resolution: expectations.resolution,
      })
      .from(expectations)
      .where(
        and(
          eq(expectations.userId, userId),
          eq(expectations.companionId, companionId),
        ),
      )
  ).map((row) => `${row.basis}/${row.resolution}`);

describe('reading a conversation for what was agreed', () => {
  it('reads messages in order and offers the open agreement by id', async () => {
    const { userId, companionId, conversationId, say } = await talking();

    const ask = await say('assistant', 'Make dinner tomorrow at 7:30');
    await say('user', 'how was your day');
    await say('user', 'yeah alright I will do it');

    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const first = await service(new Scripted([proposalReply(tomorrow)])).drain(
      conversationId,
      1,
    );
    expect(first.applied).toBe(1);
    expect(await live(userId, companionId)).toEqual(['requested/pending']);

    const [made] = await h.db
      .select({ id: expectations.id })
      .from(expectations);

    const rest = new Scripted([
      nothing,
      JSON.stringify({
        operations: [{ op: 'accept', expectationId: made.id }],
      }),
    ]);
    const second = await service(rest).drain(conversationId);

    expect(second.examined).toBe(2);
    expect(second.applied).toBe(1);
    expect(await live(userId, companionId)).toEqual(['committed/pending']);

    expect(rest.asked[1]).toContain('Make dinner tomorrow');
    expect(rest.asked[1]).toContain(made.id);

    expect(rest.asked[0]).not.toContain('yeah alright');
  });

  it('cannot duplicate an expectation by draining twice', async () => {
    const { userId, companionId, conversationId, say } = await talking();
    const ask = await say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(new Scripted([proposalReply(tomorrow)])).drain(
      conversationId,
    );
    const again = await service(new Scripted([])).drain(conversationId);

    expect(again).toEqual({
      examined: 0,
      asked: 0,
      applied: 0,
      skipped: 0,
      stopped: null,
    });
    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('applies a message once when two drains race it', async () => {
    const { userId, companionId, conversationId, say } = await talking();
    const ask = await say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const one = new Scripted([proposalReply(tomorrow)], 300);
    const other = new Scripted([proposalReply(tomorrow)], 300);

    await Promise.all([
      service(one).drain(conversationId),

      new ExpectationsService(
        h.other,
        other as never,
        new ExpectationsRepository(h.other),
      ).drain(conversationId),
    ]);

    expect(one.asked.length + other.asked.length).toBe(2);
    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('leaves the cursor alone when the reader is unavailable', async () => {
    const { conversationId, say } = await talking();
    await say('user', 'can you remind me tomorrow');

    const broken = {
      chat: () => Promise.reject(new Error('provider is down')),
    };
    const did = await new ExpectationsService(
      h.db,
      broken as never,
      repo,
    ).drain(conversationId);

    expect(did.stopped).toBe('unavailable');

    const [row] = await h.db
      .select({ at: conversations.expectationsReadUpToSeq })
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    expect(row.at).toBeNull();
  });
});

describe('a delayed acceptance', () => {
  it('cannot undo a refusal that was said after it', async () => {
    const { userId, companionId, say } = await talking();

    const ask = await say('assistant', 'Make dinner tomorrow at 7:30');
    const earlyYes = await say('user', 'yeah alright I will');
    const laterNo = await say('user', 'actually no, not tomorrow');
    const trueYes = await say('user', 'ok fine, I will do it');

    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const scripted = JSON.parse(proposalReply(tomorrow)) as {
      operations: unknown[];
    };
    const { proposal } = readProposal(scripted.operations[0], {
      speaker: 'companion',
      said: 'Make dinner tomorrow at 7:30',
      assumedZone: { user: LONDON, companion: LONDON },
    });
    const made = await repo.create({
      proposal: proposal!,
      terms: termsFrom(proposal!, new Date(ask.createdAt!)),
      originatedInMessageId: ask.id,
    });
    expect(made.ok).toBe(true);
    if (!made.ok) return;

    await repo.close({
      expectationId: made.expectationId,
      as: 'declined',
      inMessageId: laterNo.id,
    });
    expect(await live(userId, companionId)).toEqual(['requested/declined']);

    const stale = await repo.accept({
      expectationId: made.expectationId,
      acceptedInMessageId: earlyYes.id,
      expectedVersion: 1,
    });
    expect(stale.ok === false && stale.why).toBe('superseded');
    expect(await live(userId, companionId)).toEqual(['requested/declined']);

    const revived = await repo.accept({
      expectationId: made.expectationId,
      acceptedInMessageId: trueYes.id,
      expectedVersion: 1,
    });
    expect(revived.ok).toBe(true);
    expect(await live(userId, companionId)).toEqual(['committed/pending']);
  });
});

describe('what she has not felt yet', () => {
  it('claims by awareness, skips the unnoticed, and is felt once', async () => {
    const { userId, companionId, say } = await talking();
    const message = await say('assistant', 'cook dinner');

    const [row] = await h.db
      .insert(expectations)
      .values({
        userId,
        companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',
        terms: {
          version: 1,
          action: 'cook dinner',
          responsibleActor: 'user',
          conditions: [
            {
              id: 'dinner',
              kind: 'reported',
              what: 'dinner is cooked',
              when: { kind: 'open' },
            },
          ],
        },
        version: 1,
        basis: 'requested',
        weight: 0.4,
        originatedInMessageId: message.id,
      })
      .returning({ id: expectations.id });

    const now = Date.now();
    const add = async (
      kind: 'window_closed' | 'assessed',
      occurredMinsAgo: number,
      noticedMinsAgo: number | null,
    ) => {
      const [event] = await h.db
        .insert(expectationEvents)
        .values({
          expectationId: row.id,
          kind,
          description: kind,
          payload:
            kind === 'assessed'
              ? {
                  of: 'assessment',
                  conditionId: 'dinner',
                  outcome: 'failed',
                  because: 'test',
                  attribution: 'actor',
                  footing: 'requested',
                }
              : {
                  of: 'window_closed',
                  conditionId: 'dinner',
                  episode: `dinner@${occurredMinsAgo}`,
                },
          termsVersion: 1,
          seq: occurredMinsAgo,
          occurredAt: new Date(now - occurredMinsAgo * 60_000),
          noticedAt:
            noticedMinsAgo === null
              ? null
              : new Date(now - noticedMinsAgo * 60_000),
        })
        .returning({ id: expectationEvents.id });
      return event.id;
    };

    const closing = await add('window_closed', 120, 10);

    const judged = await add('assessed', 5, 20);
    const unnoticed = await add('window_closed', 1, null);

    const unfelt = await repo.unfelt(userId, companionId);

    expect(unfelt.map((e) => e.id)).toEqual([judged, closing]);
    expect(unfelt.some((e) => e.id === unnoticed)).toBe(false);

    expect(unfelt[0]).toMatchObject({
      outcome: 'failed',
      footing: 'requested',
      attribution: 'actor',
    });
    expect(unfelt[1].footing).toBeUndefined();

    await repo.markFelt(unfelt.map((e) => e.id));
    expect(await repo.unfelt(userId, companionId)).toEqual([]);

    const [still] = await h.db
      .select({ applied: expectationEvents.appliedToEmotionAt })
      .from(expectationEvents)
      .where(eq(expectationEvents.id, unnoticed));
    expect(still.applied).toBeNull();
  });
});

describe('the constraints the database enforces', () => {
  it('refuses a mirrored version that disagrees with its terms', async () => {
    const { userId, companionId, say } = await talking();
    const message = await say('assistant', 'cook dinner');

    await expect(
      h.db.insert(expectations).values({
        userId,
        companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',
        terms: {
          version: 7,
          action: 'cook dinner',
          responsibleActor: 'user',
          conditions: [
            {
              id: 'dinner',
              kind: 'reported',
              what: 'cooked',
              when: { kind: 'open' },
            },
          ],
        },
        version: 1,
        originatedInMessageId: message.id,
      }),
    ).rejects.toThrow();
  });

  it('refuses terms with no version at all', async () => {
    const { userId, companionId, say } = await talking();
    const message = await say('assistant', 'cook dinner');

    await expect(
      h.db.execute(sql`
        insert into expectations
          (user_id, companion_id, responsible_actor, proposed_by, terms,
           version, originated_in_message_id)
        values (${userId}, ${companionId}, 'user', 'companion',
                ${'{}'}::jsonb, 1, ${message.id})
      `),
    ).rejects.toThrow();
  });
});

describe('evidence that work was done', () => {
  function bothReply(date: string) {
    return JSON.stringify({
      operations: [
        {
          op: 'create',
          action: 'cook dinner and send a picture',
          responsibleActor: 'user',
          basis: 'requested',
          weight: 0.4,
          conditions: [
            {
              id: 'dinner',
              kind: 'reported',
              what: 'dinner is cooked',
              time: {
                phrase: 'tomorrow at 7:30',
                namedZone: null,
                what: { kind: 'at', date, time: '19:30' },
              },
            },
            { id: 'photo', kind: 'observable', what: 'a picture arrives' },
          ],
        },
      ],
    });
  }

  async function agreed() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const read = await service(new Scripted([bothReply(tomorrow)])).drain(
      pair.conversationId,
      1,
    );
    expect(read.applied).toBe(1);

    const [made] = await h.db
      .select({ id: expectations.id })
      .from(expectations);

    return { ...pair, expectationId: made.id };
  }

  const eventsFor = async (expectationId: string) =>
    (
      await h.db
        .select({
          kind: expectationEvents.kind,
          payload: expectationEvents.payload,
        })
        .from(expectationEvents)
        .where(eq(expectationEvents.expectationId, expectationId))
        .orderBy(asc(expectationEvents.seq))
    ).filter((row) => row.kind === 'evidence');

  it('settles one condition and leaves the agreement pending', async () => {
    const { userId, companionId, expectationId, say } = await agreed();
    const said = await say('user', 'made it, it was great');

    const written = await repo.evidence({
      expectationId,
      conditionId: 'dinner',
      association: 'actor_report',
      certain: true,
      inMessageId: said.id,
    });

    expect(written.ok).toBe(true);

    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('resolves fulfilled once every condition is settled', async () => {
    const { userId, companionId, expectationId, say } = await agreed();

    const first = await say('user', 'made it');
    await repo.evidence({
      expectationId,
      conditionId: 'dinner',
      association: 'actor_report',
      certain: true,
      inMessageId: first.id,
    });

    const second = await say('user', 'here you go');
    const written = await repo.evidence({
      expectationId,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: second.id,
    });

    expect(written.ok).toBe(true);
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);
  });

  it('refuses evidence from anyone but the responsible actor', async () => {
    const { userId, companionId, expectationId, say } = await agreed();
    const hers = await say('assistant', 'thanks for the photo!');

    const written = await repo.evidence({
      expectationId,
      conditionId: 'photo',
      association: 'explicit_confirmation',
      certain: true,
      inMessageId: hers.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'not_the_actor' });
    expect(await eventsFor(expectationId)).toEqual([]);
    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('refuses a condition the terms do not carry', async () => {
    const { expectationId, say } = await agreed();
    const said = await say('user', 'did the thing');

    const written = await repo.evidence({
      expectationId,
      conditionId: 'walk',
      association: 'actor_report',
      certain: false,
      inMessageId: said.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'no_such_condition' });
    expect(await eventsFor(expectationId)).toEqual([]);
  });

  it('records one row however many times the same thing is reported', async () => {
    const { expectationId, say } = await agreed();

    const first = await say('user', 'made it');
    await repo.evidence({
      expectationId,
      conditionId: 'dinner',
      association: 'actor_report',
      certain: true,
      inMessageId: first.id,
    });

    const again = await say('user', 'yeah I definitely cooked');
    const second = await repo.evidence({
      expectationId,
      conditionId: 'dinner',
      association: 'semantic',
      certain: false,
      inMessageId: again.id,
    });

    expect(second.ok).toBe(true);
    const rows = await eventsFor(expectationId);
    expect(rows).toHaveLength(1);

    expect(rows[0].payload).toMatchObject({ association: 'actor_report' });
  });

  it('keeps one pair out of another pair’s agreement', async () => {
    const { expectationId } = await agreed();
    const other = await talking();
    const theirs = await other.say('user', 'made it');

    const written = await repo.evidence({
      expectationId,
      conditionId: 'dinner',
      association: 'actor_report',
      certain: true,
      inMessageId: theirs.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'not_found' });
    expect(await eventsFor(expectationId)).toEqual([]);
  });

  it('reads evidence out of a message and resolves on it', async () => {
    const { userId, companionId, expectationId, conversationId, say } =
      await agreed();
    await say('user', 'made it and here is the picture');

    const llm = new Scripted([
      JSON.stringify({
        operations: [
          {
            op: 'evidence',
            expectationId,
            conditionId: 'dinner',
            association: 'actor_report',
            certain: true,
          },
          {
            op: 'evidence',
            expectationId,
            conditionId: 'photo',
            association: 'caption',
            certain: true,
          },
        ],
      }),
    ]);

    const read = await service(llm).drain(conversationId);

    expect(read.applied).toBe(1);
    expect(await eventsFor(expectationId)).toHaveLength(2);
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);

    expect(llm.asked[0]).toContain('condition: dinner');
    expect(llm.asked[0]).toContain('condition: photo');
  });
});

describe('deadlines nobody was present for', () => {
  async function waiting() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const read = await service(new Scripted([proposalReply(tomorrow)])).drain(
      pair.conversationId,
      1,
    );
    expect(read.applied).toBe(1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    const after = new Date(made.nextEvaluationAt!.getTime() + 3_600_000);
    return { ...pair, expectationId: made.id, after };
  }

  const closings = async (expectationId: string) =>
    h.db
      .select({ payload: expectationEvents.payload })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'window_closed'),
        ),
      );

  const sweeper = () => service(new Scripted([]));

  it('is waiting, and nothing has closed, before the window passes', async () => {
    const { expectationId } = await waiting();

    const swept = await sweeper().sweepDue(new Date());
    expect(swept.examined).toBe(0);
    expect(await closings(expectationId)).toEqual([]);
  });

  it('records the closing once the window has passed', async () => {
    const { expectationId, after } = await waiting();

    const swept = await sweeper().sweepDue(after);

    expect(swept).toMatchObject({ examined: 1, closed: 1, deferred: 0 });
    const rows = await closings(expectationId);
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({
      of: 'window_closed',
      conditionId: 'dinner',
    });
  });

  it('does not conclude anything from the window having closed', async () => {
    const { userId, companionId, after } = await waiting();

    await sweeper().sweepDue(after);

    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('takes the row out of the queue, until it lapses', async () => {
    const { expectationId, after } = await waiting();

    await sweeper().sweepDue(after);

    expect(await repo.due(after)).not.toContain(expectationId);
    const [row] = await h.db
      .select({
        nextEvaluationAt: expectations.nextEvaluationAt,
        terms: expectations.terms,
      })
      .from(expectations)
      .where(eq(expectations.id, expectationId));
    const when = row.terms.conditions[0].when;
    if (when.kind !== 'window') throw new Error('fixture has no window');
    expect(row.nextEvaluationAt).toEqual(
      new Date(Date.parse(when.window.closesAt) + LAPSE_AFTER_MS),
    );
  });

  it('is quiet on the second pass, and records no second closing', async () => {
    const { expectationId, after } = await waiting();

    const first = await sweeper().sweepDue(after);
    expect(first.closed).toBe(1);

    const again = await sweeper().sweepDue(
      new Date(after.getTime() + 3_600_000),
    );

    expect(again).toMatchObject({ examined: 0, closed: 0 });
    expect(await closings(expectationId)).toHaveLength(1);
  });

  it('leaves the closing to be felt', async () => {
    const { userId, companionId, after } = await waiting();
    await sweeper().sweepDue(after);

    const unfelt = await repo.unfelt(userId, companionId, undefined, after);
    expect(unfelt.map((event) => event.kind)).toContain('window_closed');
  });

  it('dates the closing to the window, not to the sweep', async () => {
    const { expectationId, after } = await waiting();
    await sweeper().sweepDue(after);

    const [row] = await h.db
      .select({
        occurredAt: expectationEvents.occurredAt,
        noticedAt: expectationEvents.noticedAt,
      })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'window_closed'),
        ),
      );

    expect(row.occurredAt.getTime()).toBeLessThan(after.getTime());
    expect(row.noticedAt!.getTime()).toBe(after.getTime());
  });
});

describe('raising an agreement, once', () => {
  async function overdue() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const read = await service(new Scripted([proposalReply(tomorrow)])).drain(
      pair.conversationId,
      1,
    );
    expect(read.applied).toBe(1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    const after = new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000);
    return { ...pair, expectationId: made.id, after };
  }

  it('offers nothing while the window is still open', async () => {
    const { userId, companionId } = await overdue();

    expect(
      await service(new Scripted([])).toRaise(userId, companionId),
    ).toBeNull();
  });

  it('offers the episode once the deadline has gone by', async () => {
    const { userId, companionId, expectationId, after } = await overdue();

    const raisable = await service(new Scripted([])).toRaise(
      userId,
      companionId,
      after,
    );

    expect(raisable).toMatchObject({
      expectationId,
      conditionId: 'dinner',
      because: 'window_elapsed',
      action: 'cook dinner',
      mine: false,
      said: 'tomorrow at 7:30',
    });

    expect(raisable?.episode).toContain('dinner@');
    expect(raisable?.agoMs).toBeGreaterThan(5 * 3_600_000);
  });

  it('hands the sweep an agreement whose deadline has gone by', async () => {
    const { expectationId, after } = await overdue();
    expect(await repo.due(after)).toContain(expectationId);
  });

  it('stops offering it once it has been raised', async () => {
    const { userId, companionId, conversationId, after } = await overdue();
    const svc = service(new Scripted([]));

    const raisable = await svc.toRaise(userId, companionId, after);
    expect(raisable).not.toBeNull();

    const [sent] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'assistant',
        content: 'hey, did you ever end up making that dinner?',
      })
      .returning({ id: messages.id });

    await svc.raised(raisable!, sent.id, after);

    expect(await svc.toRaise(userId, companionId, after)).toBeNull();
  });

  it('records which episode was raised, not merely that something was', async () => {
    const { userId, companionId, conversationId, expectationId, after } =
      await overdue();
    const svc = service(new Scripted([]));
    const raisable = await svc.toRaise(userId, companionId, after);

    const [sent] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'assistant', content: 'did you?' })
      .returning({ id: messages.id });

    await svc.raised(raisable!, sent.id, after);

    const [row] = await h.db
      .select({
        payload: expectationEvents.payload,
        messageId: expectationEvents.messageId,
      })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'followed_up'),
        ),
      );

    expect(row.payload).toMatchObject({
      of: 'followed_up',
      conditionId: 'dinner',
      episode: raisable!.episode,
    });

    expect(row.messageId).toBe(sent.id);
  });

  it('is idempotent', async () => {
    const { userId, companionId, conversationId, expectationId, after } =
      await overdue();
    const svc = service(new Scripted([]));
    const raisable = await svc.toRaise(userId, companionId, after);

    const [sent] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'assistant', content: 'did you?' })
      .returning({ id: messages.id });

    await svc.raised(raisable!, sent.id, after);
    await svc.raised(raisable!, sent.id, after);

    const rows = await h.db
      .select({ id: expectationEvents.id })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'followed_up'),
        ),
      );

    expect(rows).toHaveLength(1);
  });

  it('settles nothing by asking', async () => {
    const { userId, companionId, conversationId, after } = await overdue();
    const svc = service(new Scripted([]));
    const raisable = await svc.toRaise(userId, companionId, after);

    const [sent] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'assistant', content: 'did you?' })
      .returning({ id: messages.id });
    await svc.raised(raisable!, sent.id, after);

    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });
});

describe('concluding that something was not done', () => {
  function bothReply(date: string) {
    return JSON.stringify({
      operations: [
        {
          op: 'create',
          action: 'cook dinner and send a picture',
          responsibleActor: 'user',
          basis: 'requested',
          weight: 0.4,
          conditions: [
            {
              id: 'dinner',
              kind: 'reported',
              what: 'dinner is cooked',
              time: {
                phrase: 'tomorrow at 7:30',
                namedZone: null,
                what: { kind: 'at', date, time: '19:30' },
              },
            },
            {
              id: 'photo',
              kind: 'observable',
              what: 'a picture arrives',
              time: {
                phrase: 'tomorrow at 9',
                namedZone: null,
                what: { kind: 'at', date, time: '21:00' },
              },
            },
          ],
        },
      ],
    });
  }

  async function agreed() {
    const pair = await talking();

    const ask = await pair.say(
      'assistant',
      'Make dinner tomorrow at 7:30 and send me a picture tomorrow at 9',
    );
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    const read = await service(new Scripted([bothReply(tomorrow)])).drain(
      pair.conversationId,
      1,
    );
    expect(read.applied).toBe(1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    const after = new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000);
    return { ...pair, expectationId: made.id, after };
  }

  const catchUp = async (conversationId: string) => {
    const did = await service(
      new Scripted(Array.from({ length: 10 }, () => nothing)),
    ).drain(conversationId);
    return did;
  };

  const sweep = (now: Date) => service(new Scripted([])).sweepDue(now);

  const verdicts = async (expectationId: string) =>
    (
      await h.db
        .select({ payload: expectationEvents.payload })
        .from(expectationEvents)
        .where(
          and(
            eq(expectationEvents.expectationId, expectationId),
            eq(expectationEvents.kind, 'assessed'),
          ),
        )
    ).map((row) => row.payload);

  it('judges the half she would have seen, and not the half she would not', async () => {
    const { expectationId, after } = await agreed();

    await sweep(after);

    const judged = await verdicts(expectationId);
    expect(judged).toHaveLength(1);
    expect(judged[0]).toMatchObject({
      of: 'assessment',
      conditionId: 'photo',
      outcome: 'failed',

      attribution: 'unknown',
      footing: 'requested',
    });
  });

  it('leaves the agreement pending while a reported half is unknown', async () => {
    const { userId, companionId, after } = await agreed();

    await sweep(after);

    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('resolves partly fulfilled when the told half was done', async () => {
    const { userId, companionId, conversationId, expectationId, after } =
      await agreed();

    const said = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: 'made it, it was good',
      })
      .returning({ id: messages.id });

    await repo.evidence({
      expectationId,
      conditionId: 'dinner',
      association: 'actor_report',
      certain: true,
      inMessageId: said[0].id,
    });

    await catchUp(conversationId);

    await sweep(after);

    expect(await live(userId, companionId)).toEqual([
      'requested/partly_fulfilled',
    ]);
  });

  it('resolves missed when every half it could judge failed', async () => {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({ nextEvaluationAt: expectations.nextEvaluationAt })
      .from(expectations);
    const after = new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000);

    await sweep(after);

    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/missed',
    ]);
  });

  describe('what stops it judging', () => {
    it('reaches no verdict while the reader is behind', async () => {
      const { conversationId, expectationId, after } = await agreed();

      await h.db.insert(messages).values({
        conversationId,
        role: 'user',
        content: 'here you go',
      });

      await sweep(after);

      expect(await verdicts(expectationId)).toEqual([]);
    });

    it('keeps the row in the queue when it abstains', async () => {
      const { conversationId, expectationId, after } = await agreed();
      await h.db.insert(messages).values({
        conversationId,
        role: 'user',
        content: 'here you go',
      });

      await sweep(after);

      const [row] = await h.db
        .select({ nextEvaluationAt: expectations.nextEvaluationAt })
        .from(expectations)
        .where(eq(expectations.id, expectationId));

      expect(row.nextEvaluationAt).not.toBeNull();
      expect(row.nextEvaluationAt!.getTime()).toBeGreaterThan(after.getTime());

      expect(await repo.due(new Date(after.getTime() + 3_600_000))).toContain(
        expectationId,
      );
    });

    it('judges it once the reader has caught up', async () => {
      const { conversationId, expectationId, after } = await agreed();
      await h.db.insert(messages).values({
        conversationId,
        role: 'user',
        content: 'nothing to do with it',
      });

      await sweep(after);
      expect(await verdicts(expectationId)).toEqual([]);

      await catchUp(conversationId);
      await sweep(new Date(after.getTime() + 3_600_000));

      expect(await verdicts(expectationId)).toHaveLength(1);
    });

    it('judges one occasion once', async () => {
      const { expectationId, after } = await agreed();

      await sweep(after);
      await sweep(new Date(after.getTime() + 3_600_000));
      await sweep(new Date(after.getTime() + 7_200_000));

      expect(await verdicts(expectationId)).toHaveLength(1);
    });
  });

  it('lets evidence overturn a verdict already reached', async () => {
    const { userId, companionId, conversationId, expectationId, after } =
      await agreed();

    await sweep(after);
    expect(await verdicts(expectationId)).toHaveLength(1);

    const [said] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'here it is, sorry' })
      .returning({ id: messages.id });

    await repo.evidence({
      expectationId,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: said.id,
    });

    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });
});

describe('a deadline that a message walked over', () => {
  it('still gets judged after a message is read past the closing', async () => {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);
    const after = new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000);

    await service(new Scripted([])).forPrompt(
      pair.userId,
      pair.companionId,
      after,
    );

    await service(new Scripted([])).sweepDue(
      new Date(after.getTime() + 10 * 60_000),
    );

    const judged = await h.db
      .select({ payload: expectationEvents.payload })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, made.id),
          eq(expectationEvents.kind, 'assessed'),
        ),
      );

    expect(judged).toHaveLength(1);
  });
});

describe('turns that keep arriving', () => {
  async function overdueObservable() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    return { ...pair, expectationId: made.id, closed: made.nextEvaluationAt! };
  }

  const wakeUp = async (expectationId: string) =>
    (
      await h.db
        .select({ at: expectations.nextEvaluationAt })
        .from(expectations)
        .where(eq(expectations.id, expectationId))
    )[0].at;

  it('does not push the visit back each time somebody speaks', async () => {
    const { userId, companionId, expectationId, closed } =
      await overdueObservable();
    const svc = service(new Scripted([]));

    await svc.forPrompt(userId, companionId, new Date(closed.getTime() + 1000));
    const first = await wakeUp(expectationId);
    expect(first).not.toBeNull();

    for (const minute of [1, 2, 3, 4]) {
      await svc.forPrompt(
        userId,
        companionId,
        new Date(closed.getTime() + minute * 60_000),
      );
    }

    expect((await wakeUp(expectationId))!.getTime()).toBe(first!.getTime());
  });

  it('is judged once the visit comes round', async () => {
    const { userId, companionId, expectationId, closed } =
      await overdueObservable();
    const svc = service(new Scripted([]));

    for (const minute of [0, 1, 2, 3, 4, 5]) {
      await svc.forPrompt(
        userId,
        companionId,
        new Date(closed.getTime() + minute * 60_000),
      );
    }

    await service(new Scripted([])).sweepDue(
      new Date(closed.getTime() + 30 * 60_000),
    );

    const judged = await h.db
      .select({ payload: expectationEvents.payload })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'assessed'),
        ),
      );

    expect(judged).toHaveLength(1);
  });
});

describe('a verdict that can still be corrected', () => {
  async function judged() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    const after = new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000);
    await service(new Scripted([])).sweepDue(after);
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/missed',
    ]);

    return { ...pair, expectationId: made.id, after };
  }

  it('offers the judged agreement back, marked for evidence only', async () => {
    const { conversationId, expectationId } = await judged();
    await h.db.insert(messages).values({
      conversationId,
      role: 'user',
      content: 'hey',
    });

    const llm = new Scripted([nothing]);
    await service(llm).drain(conversationId);

    expect(llm.asked).toHaveLength(1);
    expect(llm.asked[0]).toContain(expectationId);
    expect(llm.asked[0]).toContain('corrections only');
  });

  it('lets late evidence through the reader correct it', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await judged();
    await h.db.insert(messages).values({
      conversationId,
      role: 'user',
      content: 'sorry, here it is now',
    });

    const read = await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'evidence',
              expectationId,
              conditionId: 'photo',
              association: 'caption',
              certain: true,
            },
          ],
        }),
      ]),
    ).drain(conversationId);

    expect(read.applied).toBe(1);

    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);
  });

  it.each(['accept', 'decline', 'withdraw'])(
    'refuses to %s a resolved agreement',
    async (op) => {
      const { userId, companionId, conversationId, expectationId } =
        await judged();
      const [said] = await h.db
        .insert(messages)
        .values({ conversationId, role: 'user', content: 'fine, whatever' })
        .returning({ id: messages.id });

      const outcome = await service(
        new Scripted([JSON.stringify({ operations: [{ op, expectationId }] })]),
      ).read(said.id);

      expect(outcome).toMatchObject({ read: 'unreadable' });
      if (outcome.read !== 'unreadable') throw new Error('expected unreadable');
      expect(outcome.problems[0]).toContain('may only correct');

      expect(await live(userId, companionId)).toEqual(['requested/missed']);
    },
  );

  it('does not offer an agreement that was refused', async () => {
    const pair = await talking();
    const ask = await pair.say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(new Scripted([proposalReply(tomorrow)])).drain(
      pair.conversationId,
      1,
    );
    const [made] = await h.db
      .select({ id: expectations.id })
      .from(expectations);

    const [refusal] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'user',
        content: 'no',
      })
      .returning({ id: messages.id });
    const closed = await repo.close({
      expectationId: made.id,
      as: 'declined',
      inMessageId: refusal.id,
    });
    expect(closed.ok).toBe(true);

    await h.db.insert(messages).values({
      conversationId: pair.conversationId,
      role: 'user',
      content: 'anyway',
    });
    const llm = new Scripted([nothing]);
    await service(llm).drain(pair.conversationId);

    expect(llm.asked).toEqual([]);
  });
});

describe('a refusal between the page and the lock', () => {
  it('does not judge something that has just been refused', async () => {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);
    const after = new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000);

    expect(await repo.due(after)).toContain(made.id);

    await pair.say('user', 'no, not doing that');
    const refused = await service(
      new Scripted([
        JSON.stringify({
          operations: [{ op: 'decline', expectationId: made.id }],
        }),
      ]),
    ).drain(pair.conversationId);
    expect(refused.applied).toBe(1);
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/declined',
    ]);

    const evaluated = await repo.evaluate(made.id, after, { assess: true });
    expect(evaluated.ok).toBe(true);

    const judged = await h.db
      .select({ id: expectationEvents.id })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, made.id),
          eq(expectationEvents.kind, 'assessed'),
        ),
      );

    expect(judged).toEqual([]);
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/declined',
    ]);
  });
});

describe('the correction window', () => {
  async function judged() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    await service(new Scripted([])).sweepDue(
      new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000),
    );
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/missed',
    ]);

    const age = (ms: number) =>
      h.db
        .update(expectations)
        .set({ updatedAt: new Date(Date.now() - ms) })
        .where(eq(expectations.id, made.id));

    return { ...pair, expectationId: made.id, age };
  }

  const readAfter = async (conversationId: string) => {
    await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'hey' });
    const llm = new Scripted([nothing]);
    await service(llm).drain(conversationId);
    return llm.asked;
  };

  it('offers a verdict reached an hour ago', async () => {
    const { conversationId, expectationId, age } = await judged();
    await age(60 * 60 * 1000);

    const asked = await readAfter(conversationId);

    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(expectationId);
  });

  it('offers one reached two days ago', async () => {
    const { conversationId, expectationId, age } = await judged();
    await age(2 * 24 * 60 * 60 * 1000);

    expect((await readAfter(conversationId))[0]).toContain(expectationId);
  });

  it('stops offering one reached four days ago, and lets the reader sleep', async () => {
    const { conversationId, age } = await judged();
    await age(4 * 24 * 60 * 60 * 1000);

    expect(await readAfter(conversationId)).toEqual([]);
  });

  it('still offers a pending agreement however old', async () => {
    const pair = await talking();
    const ask = await pair.say('assistant', 'Make dinner tomorrow at 7:30');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });
    await service(new Scripted([proposalReply(tomorrow)])).drain(
      pair.conversationId,
      1,
    );

    await h.db
      .update(expectations)
      .set({ updatedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) });

    expect(await readAfter(pair.conversationId)).toHaveLength(1);
  });
});

describe('evidence touching the clock', () => {
  async function twoUntimed() {
    const pair = await talking();
    const said = await pair.say(
      'user',
      'I will tidy up and water the plants at some point',
    );

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'tidy up and water the plants',
              responsibleActor: 'user',
              basis: 'committed',
              weight: 0.3,
              conditions: [
                { id: 'tidy', kind: 'reported', what: 'tidying up' },
                { id: 'plants', kind: 'reported', what: 'watering the plants' },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId);

    const [made] = await h.db
      .select({ id: expectations.id, resolution: expectations.resolution })
      .from(expectations);
    expect(made.resolution).toBe('pending');

    const [row] = await h.db
      .select({ at: expectations.nextEvaluationAt })
      .from(expectations);
    expect(row.at!.getTime()).toBeGreaterThan(
      Date.now() + LAPSE_AFTER_MS - 60_000,
    );

    return { ...pair, expectationId: made.id, firstMessageId: said.id };
  }

  const stampOf = async (expectationId: string) =>
    (
      await h.db
        .select({ at: expectations.updatedAt })
        .from(expectations)
        .where(eq(expectations.id, expectationId))
    )[0].at;

  it('moves the stamp even when the resolution does not', async () => {
    const { conversationId, expectationId } = await twoUntimed();
    await h.db
      .update(expectations)
      .set({ updatedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000) })
      .where(eq(expectations.id, expectationId));
    const stale = await stampOf(expectationId);

    const [said] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'tidied up' })
      .returning({ id: messages.id });

    const written = await repo.evidence({
      expectationId,
      conditionId: 'tidy',
      association: 'actor_report',
      certain: true,
      inMessageId: said.id,
    });
    expect(written.ok).toBe(true);

    const [after] = await h.db
      .select({ resolution: expectations.resolution })
      .from(expectations)
      .where(eq(expectations.id, expectationId));
    expect(after.resolution).toBe('pending');

    expect((await stampOf(expectationId)).getTime()).toBeGreaterThan(
      stale.getTime(),
    );
  });

  it('does not move it for evidence the key absorbed', async () => {
    const { conversationId, expectationId } = await twoUntimed();
    const [first] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'tidied up' })
      .returning({ id: messages.id });
    await repo.evidence({
      expectationId,
      conditionId: 'tidy',
      association: 'actor_report',
      certain: true,
      inMessageId: first.id,
    });

    await h.db
      .update(expectations)
      .set({ updatedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000) })
      .where(eq(expectations.id, expectationId));
    const stale = await stampOf(expectationId);

    const [again] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'yeah I tidied' })
      .returning({ id: messages.id });
    await repo.evidence({
      expectationId,
      conditionId: 'tidy',
      association: 'semantic',
      certain: false,
      inMessageId: again.id,
    });

    expect((await stampOf(expectationId)).getTime()).toBe(stale.getTime());
  });
});

describe('older evidence that settles half of a verdict', () => {
  it('does not move the correction window backwards', async () => {
    const pair = await talking();
    const ask = await pair.say(
      'assistant',
      'send me a picture tomorrow at 9 and the receipt tomorrow at 10',
    );
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture and the receipt',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
                {
                  id: 'receipt',
                  kind: 'observable',
                  what: 'the receipt arrives',
                  time: {
                    phrase: 'tomorrow at 10',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '22:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    await service(new Scripted([])).sweepDue(
      new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000),
    );
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/missed',
    ]);

    const stampOf = async () =>
      (
        await h.db
          .select({ at: expectations.updatedAt })
          .from(expectations)
          .where(eq(expectations.id, made.id))
      )[0].at;
    const verdictAt = await stampOf();

    const [said] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'user',
        content: 'here is the picture',
      })
      .returning({ id: messages.id });
    expect(said).toBeDefined();

    const written = await repo.evidence({
      expectationId: made.id,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: said.id,
    });
    expect(written.ok).toBe(true);

    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/partly_fulfilled',
    ]);
    expect((await stampOf()).getTime()).toBe(verdictAt.getTime());
  });
});

describe('taking back something reported as done', () => {
  async function reported() {
    const pair = await talking();
    await pair.say('assistant', 'send me a picture of dinner tonight');

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture of dinner',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                { id: 'photo', kind: 'observable', what: 'a picture arrives' },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({ id: expectations.id })
      .from(expectations);

    const [said] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'user',
        content: 'here you go',
      })
      .returning({ id: messages.id });
    const gave = await repo.evidence({
      expectationId: made.id,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: said.id,
    });
    expect(gave.ok).toBe(true);
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/fulfilled',
    ]);

    return { ...pair, expectationId: made.id };
  }

  const assessments = async (expectationId: string) =>
    (
      await h.db
        .select({ payload: expectationEvents.payload })
        .from(expectationEvents)
        .where(
          and(
            eq(expectationEvents.expectationId, expectationId),
            eq(expectationEvents.kind, 'assessed'),
          ),
        )
    ).map((row) => row.payload);

  it('returns the condition to nobody knowing, and the agreement to pending', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await reported();

    const [said] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: 'actually that photo was from last week, sorry',
      })
      .returning({ id: messages.id });

    const written = await repo.retract({
      expectationId,
      conditionId: 'photo',
      because: 'the photo was from last week',
      inMessageId: said.id,
    });

    expect(written.ok).toBe(true);

    expect(await assessments(expectationId)).toEqual([
      expect.objectContaining({
        of: 'assessment',
        conditionId: 'photo',
        outcome: 'unknown',
        attribution: 'unknown',
      }),
    ]);
    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('lets the right photo land after the wrong one is taken back', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await reported();

    const [took] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'wrong photo sorry' })
      .returning({ id: messages.id });
    await repo.retract({
      expectationId,
      conditionId: 'photo',
      because: 'wrong photo',
      inMessageId: took.id,
    });

    const [right] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'here is the real one' })
      .returning({ id: messages.id });
    const again = await repo.evidence({
      expectationId,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: right.id,
    });

    expect(again.ok).toBe(true);
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);
  });

  it('still collapses a repeated report between retractions', async () => {
    const { conversationId, expectationId } = await reported();

    const [again] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'yeah I sent it' })
      .returning({ id: messages.id });
    await repo.evidence({
      expectationId,
      conditionId: 'photo',
      association: 'semantic',
      certain: false,
      inMessageId: again.id,
    });

    const rows = await h.db
      .select({ id: expectationEvents.id })
      .from(expectationEvents)
      .where(
        and(
          eq(expectationEvents.expectationId, expectationId),
          eq(expectationEvents.kind, 'evidence'),
        ),
      );

    expect(rows).toHaveLength(1);
  });

  it('refuses a retraction from anyone but the responsible actor', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await reported();

    const [hers] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'assistant',
        content: 'that was last week though',
      })
      .returning({ id: messages.id });

    const written = await repo.retract({
      expectationId,
      conditionId: 'photo',
      because: 'she says it was last week',
      inMessageId: hers.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'not_the_actor' });
    expect(await assessments(expectationId)).toEqual([]);
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);
  });

  it('refuses a condition the terms do not carry', async () => {
    const { conversationId, expectationId } = await reported();
    const [said] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'not that one' })
      .returning({ id: messages.id });

    const written = await repo.retract({
      expectationId,
      conditionId: 'receipt',
      because: 'wrong thing',
      inMessageId: said.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'no_such_condition' });
  });

  it('is read out of a message, with the replacement in the same breath', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await reported();

    const [arrived] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: 'that was last week, here is tonight',
      })
      .returning({ id: messages.id });

    const llm = new Scripted([
      JSON.stringify({
        operations: [
          {
            op: 'evidence',
            expectationId,
            conditionId: 'photo',
            association: 'caption',
            certain: true,
          },
          {
            op: 'retract',
            expectationId,
            conditionId: 'photo',
            because: 'that photo was from last week',
          },
        ],
      }),
    ]);

    const outcome = await service(llm).read(arrived.id);
    if (outcome.read === 'unreadable') {
      throw new Error(`unreadable: ${outcome.problems.join('; ')}`);
    }
    expect(outcome).toMatchObject({ read: 'applied' });
    if (outcome.read !== 'applied') throw new Error('expected applied');
    expect(outcome.applied).toHaveLength(2);
    expect(outcome.applied.map((one) => one.operation)).toEqual([
      'retract',
      'evidence',
    ]);

    const rows = await assessments(expectationId);
    expect(rows).toHaveLength(1);
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);

    expect(llm.asked[0]).toContain('corrections only');
    expect(llm.asked[0]).toContain('Already done');
  });

  it('accepts a replacement read in a later message than the retraction', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await reported();

    const [took] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: 'hang on, that was last week',
      })
      .returning({ id: messages.id });

    const first = await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'retract',
              expectationId,
              conditionId: 'photo',
              because: 'that photo was from last week',
            },
          ],
        }),
      ]),
    ).read(took.id);
    expect(first).toMatchObject({ read: 'applied' });
    expect(await live(userId, companionId)).toEqual(['requested/pending']);

    const [right] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: 'ok here is the actual one',
      })
      .returning({ id: messages.id });

    const llm = new Scripted([
      JSON.stringify({
        operations: [
          {
            op: 'evidence',
            expectationId,
            conditionId: 'photo',
            association: 'caption',
            certain: true,
          },
        ],
      }),
    ]);
    const second = await service(llm).read(right.id);
    if (second.read === 'unreadable') {
      throw new Error(`unreadable: ${second.problems.join('; ')}`);
    }

    expect(second).toMatchObject({ read: 'applied' });
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);

    expect(llm.asked[0]).not.toContain('Already done');
  });
});

describe('disputing what she says she sent', () => {
  async function sheSaysSheDid() {
    const pair = await talking();
    await pair.say('user', 'can you send me a picture of your dinner');

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture of dinner',
              responsibleActor: 'companion',
              basis: 'committed',
              weight: 0.4,
              conditions: [
                { id: 'photo', kind: 'observable', what: 'a picture arrives' },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({ id: expectations.id })
      .from(expectations);

    const [hers] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'assistant',
        content: 'here you go',
      })
      .returning({ id: messages.id });
    const gave = await repo.evidence({
      expectationId: made.id,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: hers.id,
    });
    expect(gave.ok).toBe(true);
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/fulfilled',
    ]);

    return { ...pair, expectationId: made.id };
  }

  const assessments = async (expectationId: string) =>
    (
      await h.db
        .select({
          payload: expectationEvents.payload,
          messageId: expectationEvents.messageId,
        })
        .from(expectationEvents)
        .where(
          and(
            eq(expectationEvents.expectationId, expectationId),
            eq(expectationEvents.kind, 'assessed'),
          ),
        )
    ).map((row) => row);

  it('lets them correct the record about her work', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await sheSaysSheDid();

    const [said] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: "that's last week's photo",
      })
      .returning({ id: messages.id });

    const written = await repo.retract({
      expectationId,
      conditionId: 'photo',
      because: 'they say it was last week',
      inMessageId: said.id,
    });

    expect(written.ok).toBe(true);
    expect(await live(userId, companionId)).toEqual(['requested/pending']);

    const rows = await assessments(expectationId);
    expect(rows).toHaveLength(1);
    expect(rows[0].payload).toMatchObject({ outcome: 'unknown' });

    expect(rows[0].messageId).toBe(said.id);
  });

  it('lets her take back her own claim', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await sheSaysSheDid();

    const [hers] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'assistant',
        content: 'wait, that was the wrong one',
      })
      .returning({ id: messages.id });

    const written = await repo.retract({
      expectationId,
      conditionId: 'photo',
      because: 'wrong picture',
      inMessageId: hers.id,
    });

    expect(written.ok).toBe(true);
    expect(await live(userId, companionId)).toEqual(['requested/pending']);
  });

  it('does not let her unmake their work', async () => {
    const pair = await talking();
    await pair.say('assistant', 'send me a picture of dinner');

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture of dinner',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                { id: 'photo', kind: 'observable', what: 'a picture arrives' },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({ id: expectations.id })
      .from(expectations);

    const [theirs] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'user',
        content: 'here you go',
      })
      .returning({ id: messages.id });
    await repo.evidence({
      expectationId: made.id,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: theirs.id,
    });

    const [hers] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'assistant',
        content: "that's not what I asked for",
      })
      .returning({ id: messages.id });

    const written = await repo.retract({
      expectationId: made.id,
      conditionId: 'photo',
      because: 'she says it was not the right picture',
      inMessageId: hers.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'not_the_actor' });

    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/fulfilled',
    ]);
  });

  it('tells the reader whose undertaking it is', async () => {
    const { conversationId, expectationId } = await sheSaysSheDid();
    const [said] = await h.db
      .insert(messages)
      .values({
        conversationId,
        role: 'user',
        content: "that's last week's photo",
      })
      .returning({ id: messages.id });

    const llm = new Scripted([
      JSON.stringify({
        operations: [
          {
            op: 'retract',
            expectationId,
            conditionId: 'photo',
            because: 'they say it was last week',
          },
        ],
      }),
    ]);
    const outcome = await service(llm).read(said.id);
    if (outcome.read === 'unreadable') {
      throw new Error(`unreadable: ${outcome.problems.join('; ')}`);
    }

    expect(outcome).toMatchObject({ read: 'applied' });
    expect(llm.asked[0]).toContain('Your own undertaking');
  });
});

describe('once a verdict is in', () => {
  async function judged() {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture tomorrow at 9');
    const tomorrow = new Date(
      new Date(ask.createdAt!).getTime() + 86_400_000,
    ).toLocaleDateString('en-CA', { timeZone: LONDON });

    await service(
      new Scripted([
        JSON.stringify({
          operations: [
            {
              op: 'create',
              action: 'send a picture',
              responsibleActor: 'user',
              basis: 'requested',
              weight: 0.4,
              conditions: [
                {
                  id: 'photo',
                  kind: 'observable',
                  what: 'a picture arrives',
                  time: {
                    phrase: 'tomorrow at 9',
                    namedZone: null,
                    what: { kind: 'at', date: tomorrow, time: '21:00' },
                  },
                },
              ],
            },
          ],
        }),
      ]),
    ).drain(pair.conversationId, 1);

    const [made] = await h.db
      .select({
        id: expectations.id,
        version: expectations.version,
        nextEvaluationAt: expectations.nextEvaluationAt,
      })
      .from(expectations);

    await service(new Scripted([])).sweepDue(
      new Date(made.nextEvaluationAt!.getTime() + 6 * 3_600_000),
    );
    expect(await live(pair.userId, pair.companionId)).toEqual([
      'requested/missed',
    ]);

    return { ...pair, expectationId: made.id, version: made.version };
  }

  const stampOf = async (expectationId: string) =>
    (
      await h.db
        .select({ at: expectations.updatedAt })
        .from(expectations)
        .where(eq(expectations.id, expectationId))
    )[0].at;

  it('refuses an acceptance, and changes nothing by refusing', async () => {
    const { userId, companionId, conversationId, expectationId, version } =
      await judged();
    const before = await stampOf(expectationId);

    const [said] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'yeah ok fine' })
      .returning({ id: messages.id });

    const written = await repo.accept({
      expectationId,
      acceptedInMessageId: said.id,
      expectedVersion: version,
    });

    expect(written).toMatchObject({ ok: false, why: 'superseded' });

    expect(await live(userId, companionId)).toEqual(['requested/missed']);
    expect((await stampOf(expectationId)).getTime()).toBe(before.getTime());
  });

  it.each(['declined', 'withdrawn'] as const)(
    'refuses to close it as %s',
    async (as) => {
      const { userId, companionId, conversationId, expectationId } =
        await judged();

      const [said] = await h.db
        .insert(messages)
        .values({
          conversationId,
          role: as === 'declined' ? 'user' : 'assistant',
          content: 'forget it',
        })
        .returning({ id: messages.id });

      const written = await repo.close({
        expectationId,
        as,
        inMessageId: said.id,
      });

      expect(written).toMatchObject({ ok: false, why: 'superseded' });
      expect(await live(userId, companionId)).toEqual(['requested/missed']);
    },
  );

  it('still takes evidence, which is why it is offered back at all', async () => {
    const { userId, companionId, conversationId, expectationId } =
      await judged();

    const [said] = await h.db
      .insert(messages)
      .values({ conversationId, role: 'user', content: 'sent it, look' })
      .returning({ id: messages.id });

    const written = await repo.evidence({
      expectationId,
      conditionId: 'photo',
      association: 'caption',
      certain: true,
      inMessageId: said.id,
    });

    expect(written.ok).toBe(true);
    expect(await live(userId, companionId)).toEqual(['requested/fulfilled']);
  });
});

describe('a picture nobody has looked at yet', () => {
  async function sentAPicture(describedAs?: string) {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture of dinner');

    await h.db.insert(expectations).values({
      userId: pair.userId,
      companionId: pair.companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms: {
        version: 1,
        action: 'send a picture of dinner',
        responsibleActor: 'user',
        conditions: [
          {
            id: 'photo',
            kind: 'observable',
            what: 'a picture of dinner arrives',
            when: { kind: 'open' },
          },
        ],
      },
      version: 1,
      basis: 'requested',
      weight: 0.4,
      originatedInMessageId: ask.id,
    });

    const [sent] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'user',
        content: 'here you go',
        attachments: [
          {
            url: 'http://localhost:3000/dev/files/a.jpg',
            name: 'a.jpg',
            size: 2048,
            isImage: true,
            isVideo: false,
            ...(describedAs ? { description: describedAs } : {}),
          },
        ],
      })
      .returning({ id: messages.id, seq: messages.seq });

    return { ...pair, sent };
  }

  const reading = (replies = 1) =>
    service(
      new Scripted(
        Array.from({ length: replies }, () =>
          JSON.stringify({ operations: [] }),
        ),
      ),
    );

  const cursorOf = async (conversationId: string) => {
    const [row] = await h.db
      .select({ cursor: conversations.expectationsReadUpToSeq })
      .from(conversations)
      .where(eq(conversations.id, conversationId));
    return row.cursor;
  };

  async function latePicture() {
    const pair = await sentAPicture();
    await h.db
      .update(messages)
      .set({ createdAt: new Date(Date.now() - 10 * 60 * 1000) })
      .where(eq(messages.id, pair.sent.id));
    await reading(2).drain(pair.conversationId);
    const [expectation] = await h.db.select().from(expectations);
    const descriptions = new MessageRepository(h.db);
    await descriptions.describeAttachment(
      pair.sent.id,
      'http://localhost:3000/dev/files/a.jpg',
      'a plate of pasta on a kitchen table',
    );
    const reply = JSON.stringify({
      operations: [
        {
          op: 'evidence',
          expectationId: expectation.id,
          conditionId: 'photo',
          association: 'semantic',
          certain: true,
        },
      ],
    });
    return { ...pair, expectation, descriptions, reply };
  }

  it('discovers a late description after a restart and records evidence exactly once', async () => {
    const pair = await latePicture();
    const reader = service(new Scripted([pair.reply]));
    expect(await reader.pending()).toContain(pair.conversationId);
    await reader.drain(pair.conversationId);
    expect(await reader.pending()).not.toContain(pair.conversationId);
    await pair.descriptions.describeAttachment(
      pair.sent.id,
      'http://localhost:3000/dev/files/a.jpg',
      'duplicate',
    );
    await reader.drain(pair.conversationId);
    const events = await h.db
      .select()
      .from(expectationEvents)
      .where(eq(expectationEvents.kind, 'evidence'));
    expect(events).toHaveLength(1);
    expect(events[0].messageId).toBe(pair.sent.id);
    expect(await cursorOf(pair.conversationId)).toBe(pair.sent.seq);
    const [message] = await h.db
      .select()
      .from(messages)
      .where(eq(messages.id, pair.sent.id));
    expect(message.attachmentRevision).toBe(1);
    expect(message.expectationsAttachmentRevision).toBe(1);
  });

  it('does not replay lifecycle operations suggested during a delayed read', async () => {
    const pair = await latePicture();
    const reply = JSON.stringify({
      operations: [{ op: 'decline', expectationId: pair.expectation.id }],
    });
    await service(new Scripted([reply])).drain(pair.conversationId);
    const [row] = await h.db.select().from(expectations);
    expect(row.resolution).toBe('pending');
    expect(await h.db.select().from(expectationEvents)).toHaveLength(0);
    expect(await service(new Scripted([])).pending()).not.toContain(
      pair.conversationId,
    );
  });

  it('serializes competing delayed readers', async () => {
    const pair = await latePicture();
    await Promise.all([
      service(new Scripted([pair.reply], 30)).drain(pair.conversationId),
      service(new Scripted([pair.reply], 30)).drain(pair.conversationId),
    ]);
    const events = await h.db
      .select()
      .from(expectationEvents)
      .where(eq(expectationEvents.kind, 'evidence'));
    expect(events).toHaveLength(1);
  });

  it.each(['amended', 'declined'] as const)(
    'rejects evidence when the agreement is %s during inference',
    async (change) => {
      const pair = await latePicture();
      const llm = {
        chat: async () => {
          await h.db
            .update(expectations)
            .set(
              change === 'amended'
                ? {
                    version: 2,
                    terms: { ...pair.expectation.terms, version: 2 },
                  }
                : { resolution: 'declined' },
            )
            .where(eq(expectations.id, pair.expectation.id));
          return pair.reply;
        },
      };
      const result = await new ExpectationsService(
        h.db,
        llm as never,
        repo,
      ).drain(pair.conversationId);
      expect(result.stopped).toBeNull();
      expect(await service(new Scripted([])).pending()).not.toContain(
        pair.conversationId,
      );
      expect(
        await h.db
          .select()
          .from(expectationEvents)
          .where(eq(expectationEvents.kind, 'evidence')),
      ).toHaveLength(0);
    },
  );

  it('does not reuse an old photo for an agreement proposed after it', async () => {
    const pair = await latePicture();
    const later = await pair.say('assistant', 'send another photo');
    await h.db
      .update(expectations)
      .set({ originatedInMessageId: later.id })
      .where(eq(expectations.id, pair.expectation.id));
    await h.db
      .update(conversations)
      .set({ expectationsReadUpToSeq: later.seq })
      .where(eq(conversations.id, pair.conversationId));
    await service(new Scripted([pair.reply])).drain(pair.conversationId);
    expect(
      await h.db
        .select()
        .from(expectationEvents)
        .where(eq(expectationEvents.kind, 'evidence')),
    ).toHaveLength(0);
  });

  it('acknowledges descriptions available during the ordinary first read', async () => {
    const pair = await sentAPicture();
    await new MessageRepository(h.db).describeAttachment(
      pair.sent.id,
      'http://localhost:3000/dev/files/a.jpg',
      'pasta',
    );
    const llm = new Scripted([nothing, nothing]);
    const reader = service(llm);
    await reader.drain(pair.conversationId);
    expect(llm.asked).toHaveLength(2);
    expect(await reader.pending()).not.toContain(pair.conversationId);
  });

  it('preserves a description that arrives while the model is reading an older revision', async () => {
    const pair = await latePicture();
    await h.db
      .update(messages)
      .set({
        attachments: [
          {
            url: 'a',
            name: 'a.jpg',
            size: 1,
            isImage: true,
            isVideo: false,
            description: 'pasta',
          },
          { url: 'b', name: 'b.jpg', size: 1, isImage: true, isVideo: false },
        ],
      })
      .where(eq(messages.id, pair.sent.id));
    const llm = {
      chat: async () => {
        await pair.descriptions.describeAttachment(
          pair.sent.id,
          'b',
          'dessert',
        );
        return pair.reply;
      },
    };
    await new ExpectationsService(h.db, llm as never, repo).drain(
      pair.conversationId,
      1,
    );
    const [row] = await h.db
      .select()
      .from(messages)
      .where(eq(messages.id, pair.sent.id));
    expect(row.attachmentRevision).toBe(2);
    expect(row.expectationsAttachmentRevision).toBe(1);
    expect(await service(new Scripted([])).pending()).toContain(
      pair.conversationId,
    );
    await service(new Scripted([nothing])).drain(pair.conversationId);
    expect(await service(new Scripted([])).pending()).not.toContain(
      pair.conversationId,
    );
  });

  it('cannot undo a later retraction of the original photograph', async () => {
    const pair = await latePicture();
    await repo.evidence({
      expectationId: pair.expectation.id,
      conditionId: 'photo',
      association: 'semantic',
      certain: true,
      inMessageId: pair.sent.id,
    });
    const correction = await pair.say('user', 'that was the wrong photo');
    await repo.retract({
      expectationId: pair.expectation.id,
      conditionId: 'photo',
      because: 'wrong photo',
      inMessageId: correction.id,
    });
    await h.db
      .update(conversations)
      .set({ expectationsReadUpToSeq: correction.seq })
      .where(eq(conversations.id, pair.conversationId));
    await service(new Scripted([pair.reply])).drain(pair.conversationId);
    const events = await h.db
      .select()
      .from(expectationEvents)
      .where(eq(expectationEvents.kind, 'evidence'));
    expect(events).toHaveLength(1);
  });

  it('quarantines malformed description reads without blocking new messages', async () => {
    const pair = await latePicture();
    const reader = service(
      new Scripted(['bad json', 'bad json', 'bad json', nothing]),
    );
    for (let i = 0; i < 3; i++) await reader.drain(pair.conversationId);
    expect(await reader.pending()).not.toContain(pair.conversationId);
    const next = await pair.say('user', 'hello again');
    await reader.drain(pair.conversationId);
    expect(await cursorOf(pair.conversationId)).toBe(next.seq);
  });

  it('is not read while the description is still coming', async () => {
    const pair = await sentAPicture();

    const did = await reading().drain(pair.conversationId);

    expect(did.stopped).toBe('unavailable');
    expect(await cursorOf(pair.conversationId)).toBeLessThan(pair.sent.seq);
  });

  it('burns no attempts and does not move the cursor', async () => {
    const pair = await sentAPicture();

    for (let i = 0; i < 4; i++) await reading().drain(pair.conversationId);

    const [row] = await h.db
      .select({ attempts: conversations.expectationsReadAttempts })
      .from(conversations)
      .where(eq(conversations.id, pair.conversationId));

    expect(row.attempts).toBe(0);
    expect(await cursorOf(pair.conversationId)).toBeLessThan(pair.sent.seq);
  });

  it('is read as soon as the picture has a description', async () => {
    const pair = await sentAPicture('a plate of pasta on a kitchen table');

    const did = await reading(2).drain(pair.conversationId);

    expect(did.stopped).not.toBe('unavailable');

    expect(await cursorOf(pair.conversationId)).toBe(pair.sent.seq);
  });

  it('reads it anyway once the grace has passed', async () => {
    const pair = await sentAPicture();

    await h.db
      .update(messages)
      .set({ createdAt: new Date(Date.now() - 10 * 60 * 1000) })
      .where(eq(messages.id, pair.sent.id));

    const did = await reading(2).drain(pair.conversationId);

    expect(did.stopped).not.toBe('unavailable');
    expect(await cursorOf(pair.conversationId)).toBe(pair.sent.seq);
  });

  it('does not wait when there is no agreement to judge', async () => {
    const pair = await talking();
    await h.db.insert(messages).values({
      conversationId: pair.conversationId,
      role: 'user',
      content: 'here you go',
      attachments: [
        {
          url: 'http://localhost:3000/dev/files/a.jpg',
          name: 'a.jpg',
          size: 2048,
          isImage: true,
          isVideo: false,
        },
      ],
    });

    const did = await reading().drain(pair.conversationId);

    expect(did.stopped).not.toBe('unavailable');
  });
});

describe('their record, as the trust read sees it', () => {
  async function undertaking(
    over: Partial<{
      responsibleActor: 'user' | 'companion';
      basis: 'requested' | 'intended' | 'committed';
      resolution: 'pending' | 'fulfilled' | 'missed';
      weight: number;
      acceptedVersion: number | null;
      updatedAt: Date;
    }> = {},
  ) {
    const { userId, companionId, say } = await talking();
    const from = await say('user', 'yeah I will');
    await h.db.insert(expectations).values({
      userId,
      companionId,
      originatedInMessageId: from.id,
      acceptedInMessageId: over.acceptedVersion === null ? null : from.id,
      responsibleActor: over.responsibleActor ?? 'user',
      proposedBy: 'user',
      terms: { version: 1, conditions: [] },
      version: 1,
      basis: over.basis ?? 'committed',
      weight: over.weight ?? 1,
      resolution: over.resolution ?? 'missed',
      acceptedVersion:
        over.acceptedVersion === undefined ? 1 : over.acceptedVersion,
      createdAt: new Date(),
      updatedAt: over.updatedAt ?? new Date(),
    } as never);
    return { userId, companionId };
  }

  it('reads an accepted commitment as accepted', async () => {
    const { userId, companionId } = await undertaking({ acceptedVersion: 1 });

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held).toMatchObject({
      responsibleActor: 'user',
      basis: 'committed',
      accepted: true,
      resolution: 'missed',
      weight: 1,
    });
  });

  it('reads an unstamped version as not accepted', async () => {
    const { userId, companionId } = await undertaking({
      acceptedVersion: null,
      basis: 'requested',
    });

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.accepted).toBe(false);
  });

  it('cannot hold a committed basis with no acceptance stamp', async () => {
    const refused = await undertaking({
      basis: 'committed',
      acceptedVersion: null,
    }).then(
      () => null,
      (err: { cause?: { constraint?: string } }) => err.cause?.constraint,
    );

    expect(refused).toBe('expectations_committed_needs_acceptance');
  });

  it('carries updated_at through as when it settled', async () => {
    const when = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const { userId, companionId } = await undertaking({ updatedAt: when });

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.settledAt?.getTime()).toBe(when.getTime());
  });

  it('leaves out a row older than the fade horizon', async () => {
    const { userId, companionId } = await undertaking({
      updatedAt: new Date(Date.now() - FADES_BY_MS - 60_000),
    });

    const held = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held).toEqual([]);
  });

  it('keeps one just inside it', async () => {
    const { userId, companionId } = await undertaking({
      updatedAt: new Date(Date.now() - FADES_BY_MS + 60_000),
    });

    const held = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held).toHaveLength(1);
  });

  let nextSeq = 1;
  async function assessed(id: string, attribution: string) {
    await h.db.insert(expectationEvents).values({
      expectationId: id,
      kind: 'assessed',
      description: 'assessed',
      payload: { of: 'assessment', outcome: 'failed', attribution },

      termsVersion: 1,
      seq: nextSeq++,
    } as never);
  }

  it.each(['unknown', 'circumstance'])(
    'reports no blame when the assessment said %p',
    async (attribution) => {
      const { userId, companionId } = await undertaking();
      const [row] = await repo.undertakingsFor(userId, companionId, new Date());
      const [id] = (
        await h.db
          .select({ id: expectations.id })
          .from(expectations)
          .where(eq(expectations.userId, userId))
      ).map((each) => each.id);
      await assessed(id, attribution);

      const [after] = await repo.undertakingsFor(
        userId,
        companionId,
        new Date(),
      );

      expect(row.attribution).toBeNull();
      expect(after.attribution).toBeNull();
    },
  );

  it('reports blame when an assessment named the actor', async () => {
    const { userId, companionId } = await undertaking();
    const [id] = (
      await h.db
        .select({ id: expectations.id })
        .from(expectations)
        .where(eq(expectations.userId, userId))
    ).map((each) => each.id);
    await assessed(id, 'actor');

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.attribution).toBe('actor');
  });

  it('lets a correction to circumstance clear the blame', async () => {
    const { userId, companionId } = await undertaking();
    const [id] = (
      await h.db
        .select({ id: expectations.id })
        .from(expectations)
        .where(eq(expectations.userId, userId))
    ).map((each) => each.id);
    await assessed(id, 'unknown');
    await assessed(id, 'actor');
    await assessed(id, 'circumstance');

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.attribution).toBeNull();
  });

  it('keeps the blame through a later verdict that says nothing', async () => {
    const { userId, companionId } = await undertaking();
    const [id] = (
      await h.db
        .select({ id: expectations.id })
        .from(expectations)
        .where(eq(expectations.userId, userId))
    ).map((each) => each.id);
    await assessed(id, 'circumstance');
    await assessed(id, 'actor');
    await assessed(id, 'unknown');

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.attribution).toBe('actor');
  });

  it('returns rows it is not the judge of', async () => {
    const { userId, companionId } = await undertaking({
      responsibleActor: 'companion',
      resolution: 'pending',
    });

    const held = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held).toHaveLength(1);
    expect(held[0].responsibleActor).toBe('companion');
  });

  it('never reaches into another pair record', async () => {
    const mine = await undertaking();
    await undertaking();

    const held = await repo.undertakingsFor(
      mine.userId,
      mine.companionId,
      new Date(),
    );

    expect(held).toHaveLength(1);
  });
});

describe('from an explanation to a judgement about them', () => {
  async function missed() {
    const { userId, companionId, say } = await talking();
    const from = await say('user', 'yeah I will, tonight');
    const [row] = await h.db
      .insert(expectations)
      .values({
        userId,
        companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',

        terms: {
          version: 1,
          action: 'send the receipt',
          responsibleActor: 'user',
          conditions: [
            {
              id: 'receipt',
              what: 'the receipt is sent',
              kind: 'reported',

              when: { kind: 'open' },
            },
          ],
        },
        version: 1,
        basis: 'committed',
        weight: 1,
        resolution: 'pending',
        originatedInMessageId: from.id,
        acceptedInMessageId: from.id,
        acceptedVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as never)
      .returning({ id: expectations.id });

    return { userId, companionId, say, expectationId: row.id };
  }

  it('costs them trust once they say it was their doing', async () => {
    const { userId, companionId, say, expectationId } = await missed();
    const owning = await say('user', 'ah sorry, I completely forgot');

    const written = await repo.explain({
      expectationId,
      conditionId: 'receipt',
      attribution: 'actor',
      because: 'I completely forgot',
      inMessageId: owning.id,
    });

    expect(written).toMatchObject({ ok: true });

    const held = await repo.undertakingsFor(userId, companionId, new Date());
    expect(held[0]).toMatchObject({
      resolution: 'missed',
      attribution: 'actor',
    });
    expect(trustOwed(held, Date.now())).toBeLessThan(0);
  });

  it('costs them nothing when the reason was not theirs', async () => {
    const { userId, companionId, say, expectationId } = await missed();
    const excusing = await say('user', 'my flight got cancelled');

    await repo.explain({
      expectationId,
      conditionId: 'receipt',
      attribution: 'circumstance',
      because: 'my flight got cancelled',
      inMessageId: excusing.id,
    });

    const held = await repo.undertakingsFor(userId, companionId, new Date());
    expect(held[0]).toMatchObject({
      resolution: 'missed',
      attribution: null,
    });
    expect(trustOwed(held, Date.now())).toBe(0);
  });

  it('concludes the miss itself, without waiting for a window', async () => {
    const { userId, companionId, say, expectationId } = await missed();
    const owning = await say('user', 'not going to get to it, I forgot');

    await repo.explain({
      expectationId,
      conditionId: 'receipt',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });

    expect(await live(userId, companionId)).toEqual(['committed/missed']);
  });

  it('refuses a condition the agreement does not hold', async () => {
    const { say, expectationId } = await missed();
    const owning = await say('user', 'I forgot');

    const written = await repo.explain({
      expectationId,
      conditionId: 'not-a-condition',
      attribution: 'actor',
      because: 'I forgot',
      inMessageId: owning.id,
    });

    expect(written).toMatchObject({ ok: false, why: 'no_such_condition' });
  });
});

describe('a miss she has not woken up to yet', () => {
  async function concluded(noticedAt: Date | null) {
    const { userId, companionId, say } = await talking();
    const from = await say('user', 'yeah I will');
    const [row] = await h.db
      .insert(expectations)
      .values({
        userId,
        companionId,
        responsibleActor: 'user',
        proposedBy: 'companion',
        terms: {
          version: 1,
          action: 'send the receipt',
          responsibleActor: 'user',
          conditions: [
            {
              id: 'receipt',
              what: 'the receipt is sent',
              kind: 'reported',
              when: { kind: 'open' },
            },
          ],
        },
        version: 1,
        basis: 'committed',
        weight: 1,
        resolution: 'missed',
        originatedInMessageId: from.id,
        acceptedInMessageId: from.id,
        acceptedVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as never)
      .returning({ id: expectations.id });

    await h.db.insert(expectationEvents).values({
      expectationId: row.id,
      kind: 'assessed',
      description: 'the window closed',
      payload: {
        of: 'assessment',
        conditionId: 'receipt',
        outcome: 'failed',
        attribution: 'actor',
      },
      termsVersion: 1,
      seq: 1,
      occurredAt: new Date(),
      noticedAt,
    } as never);

    return { userId, companionId };
  }

  it('is not held against them until she wakes', async () => {
    const tomorrow = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const { userId, companionId } = await concluded(tomorrow);

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held).toMatchObject({ resolution: 'missed', noticed: false });
    expect(trustOwed([held], Date.now())).toBe(0);
  });

  it('is held against them once she has', async () => {
    const earlier = new Date(Date.now() - 60_000);
    const { userId, companionId } = await concluded(earlier);

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.noticed).toBe(true);
    expect(trustOwed([held], Date.now())).toBeLessThan(0);
  });

  it('is not held against them when nobody has noticed at all', async () => {
    const { userId, companionId } = await concluded(null);

    const [held] = await repo.undertakingsFor(userId, companionId, new Date());

    expect(held.noticed).toBe(false);
  });

  it('reads it against the clock it was given', async () => {
    const soon = new Date(Date.now() + 60 * 60 * 1000);
    const { userId, companionId } = await concluded(soon);

    const [before] = await repo.undertakingsFor(
      userId,
      companionId,
      new Date(),
    );
    const [after] = await repo.undertakingsFor(
      userId,
      companionId,
      new Date(Date.now() + 2 * 60 * 60 * 1000),
    );

    expect(before.noticed).toBe(false);
    expect(after.noticed).toBe(true);
  });
});

describe('the edge of the grace', () => {
  async function sentAt(ago: number) {
    const pair = await talking();
    const ask = await pair.say('assistant', 'send me a picture of dinner');

    await h.db.insert(expectations).values({
      userId: pair.userId,
      companionId: pair.companionId,
      responsibleActor: 'user',
      proposedBy: 'companion',
      terms: {
        version: 1,
        action: 'send a picture of dinner',
        responsibleActor: 'user',
        conditions: [
          {
            id: 'photo',
            kind: 'observable',
            evidence: 'content',
            what: 'a picture of dinner arrives',
            when: { kind: 'open' },
          },
        ],
      },
      version: 1,
      basis: 'requested',
      weight: 0.4,
      originatedInMessageId: ask.id,
    } as never);

    const [sent] = await h.db
      .insert(messages)
      .values({
        conversationId: pair.conversationId,
        role: 'user',
        content: 'here you go',
        createdAt: new Date(Date.now() - ago),
        attachments: [
          {
            url: 'http://localhost:3000/dev/files/a.jpg',
            name: 'a.jpg',
            size: 2048,
            isImage: true,
            isVideo: false,
          },
        ],
      } as never)
      .returning({ id: messages.id, seq: messages.seq });

    return { ...pair, sent };
  }

  const reading = (replies = 1) =>
    service(
      new Scripted(
        Array.from({ length: replies }, () =>
          JSON.stringify({ operations: [] }),
        ),
      ),
    );

  const GRACE = 2 * 60 * 1000;

  it('still waits five seconds before it expires', async () => {
    expect(UNDESCRIBED_GRACE_MS).toBe(GRACE);
    const pair = await sentAt(GRACE - 5_000);

    const did = await reading(2).drain(pair.conversationId);

    expect(did.stopped).toBe('unavailable');
  });

  it('reads it five seconds after', async () => {
    const pair = await sentAt(GRACE + 5_000);

    const did = await reading(2).drain(pair.conversationId);

    expect(did.stopped).not.toBe('unavailable');
  });
});
