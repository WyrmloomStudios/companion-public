jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import { eq } from 'drizzle-orm';

import {
  companionWants,
  conversations,
  emotionalState,
  expectations,
  messages,
} from '../../db/schema';
import { ExpectationsRepository } from '../../src/expectations/expectations.repository';
import { ExpectationsService } from '../../src/expectations/expectations.service';
import { WantGenerator } from '../../src/wants/want.generator';
import {
  ROMANTIC_WANTS_FROM,
  WantSeed,
  WantsRepository,
} from '../../src/wants/wants.repository';
import { WantsService } from '../../src/wants/wants.service';
import { Harness, harness } from './harness';

let h: Harness;
let repo: WantsRepository;
let agreements: ExpectationsRepository;
let userId: string;
let companionId: string;
let conversationId: string;

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  h = await harness();
  repo = new WantsRepository(h.db);
  agreements = new ExpectationsRepository(h.db);
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
  const [row] = await h.db
    .insert(conversations)
    .values({ userId, companionId })
    .returning({ id: conversations.id });
  conversationId = row.id;
});

const seed: WantSeed = {
  shape: 'favour',
  what: 'send you a picture of the shelf once it is up',
  because: 'I talked them through it for an hour and I want to see it.',
  strength: 8,
  romantic: false,
  deadlineHint: 'by the weekend',
};

async function said(role: 'user' | 'assistant', content: string) {
  const [row] = await h.db
    .insert(messages)
    .values({ conversationId, role, content })
    .returning({ id: messages.id, seq: messages.seq });
  return row;
}

class Scripted {
  constructor(private replies: string[]) {}
  chat(): Promise<string> {
    const next = this.replies.shift();
    if (next === undefined) throw new Error('script exhausted');
    return Promise.resolve(next);
  }
}

const asksForThePicture = (wantId: string | null) =>
  JSON.stringify({
    operations: [
      {
        op: 'create',
        action: 'send a picture of the shelf',
        responsibleActor: 'user',
        basis: 'requested',
        weight: 0.4,
        ...(wantId ? { wantId } : {}),
        conditions: [
          {
            id: 'photo',
            kind: 'observable',
            evidence: 'content',
            what: 'a picture of the shelf arrives',
            time: null,
          },
        ],
      },
    ],
  });

const reader = (llm: Scripted) =>
  new ExpectationsService(h.db, llm as never, agreements, undefined, repo);

describe('holding a want', () => {
  it('holds one, and only one, per pair', async () => {
    const held = await repo.hold(userId, companionId, seed);
    expect(held).toMatchObject({ status: 'forming', strength: 8 });
    expect(held?.expiresAt).not.toBeNull();
    expect(
      await repo.hold(userId, companionId, { ...seed, what: 'call you' }),
    ).toBeNull();
    expect((await repo.open(userId, companionId))?.what).toBe(seed.what);
  });

  it('refuses a second open row even past the lock', async () => {
    await repo.hold(userId, companionId, seed);

    const failed = await h.db
      .insert(companionWants)
      .values({
        userId,
        companionId,
        shape: 'task',
        what: 'something else',
        because: 'I want it.',
      })
      .then(() => null)
      .catch((error: unknown) => error as { cause?: { constraint?: string } });
    expect(failed?.cause?.constraint).toBe('companion_wants_one_open');
  });

  it('lets go of one never asked, once its time is up', async () => {
    const held = await repo.hold(
      userId,
      companionId,
      seed,
      new Date(Date.now() - 4 * 24 * HOUR),
    );
    expect(await repo.expireForming()).toBe(1);
    const [row] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, held!.id));
    expect(row).toMatchObject({ status: 'let_go', settledWhy: 'never_asked' });

    expect(await repo.hold(userId, companionId, seed)).not.toBeNull();
  });
});

describe('the companion asks for it', () => {
  it('links the ask to the want and gives the agreement its weight', async () => {
    const held = await repo.hold(userId, companionId, seed);
    const ask = await said(
      'assistant',
      'send me a picture of the shelf once it is up, I want to see it',
    );
    const read = await reader(new Scripted([asksForThePicture(held!.id)])).read(
      ask.id,
    );
    expect(read).toMatchObject({ read: 'applied' });

    const [want] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, held!.id));
    expect(want).toMatchObject({
      status: 'voiced',
      voicedInMessageId: ask.id,
      expiresAt: null,
    });
    expect(want.expectationId).not.toBeNull();
    expect(want.voicedAt).not.toBeNull();

    const [agreement] = await h.db
      .select()
      .from(expectations)
      .where(eq(expectations.id, want.expectationId!));

    expect(agreement.weight).toBeCloseTo(0.44, 5);
    expect(agreement.proposedBy).toBe('companion');
    expect(agreement.responsibleActor).toBe('user');
  });

  it('keeps the cap when the ask is for something else', async () => {
    const held = await repo.hold(userId, companionId, seed);
    const ask = await said('assistant', 'can you send me the recipe later');
    await reader(new Scripted([asksForThePicture(null)])).read(ask.id);

    const [want] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, held!.id));
    expect(want.status).toBe('forming');
    const [agreement] = await h.db.select().from(expectations);
    expect(agreement.weight).toBeCloseTo(0.2, 5);
  });

  it('reads a companion turn with no markers when a want is forming', async () => {
    const held = await repo.hold(userId, companionId, seed);
    const ask = await said('assistant', 'send me a picture when it is up');
    const read = await reader(new Scripted([asksForThePicture(held!.id)])).read(
      ask.id,
    );
    expect(read).toMatchObject({ read: 'applied' });
  });
});

describe('claiming it to ask', () => {
  it('claims a forming want once, and never one already raised', async () => {
    const held = await repo.hold(userId, companionId, seed);
    expect(await repo.claimForAsking(held!.id)).toBe(true);

    expect(await repo.claimForAsking(held!.id)).toBe(false);

    const other = await h.somebody();
    const theirs = await repo.hold(other.userId, other.companionId, seed);
    expect(await repo.markRaised(theirs!.id)).toBe(true);
    expect(await repo.claimForAsking(theirs!.id)).toBe(false);
  });
});

describe('what became of it', () => {
  async function voiced() {
    const held = await repo.hold(userId, companionId, seed);
    const ask = await said('assistant', 'send me a picture of the shelf');
    await reader(new Scripted([asksForThePicture(held!.id)])).read(ask.id);
    const [want] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, held!.id));
    return { want, expectationId: want.expectationId! };
  }

  it.each([
    ['fulfilled', 'satisfied', 'fulfilled'],
    ['partly_fulfilled', 'satisfied', 'partly'],
    ['declined', 'refused', 'declined'],
    ['missed', 'missed', 'missed'],
    ['withdrawn', 'let_go', 'withdrawn'],
  ] as const)(
    'follows the agreement to %s',
    async (resolution, status, why) => {
      const { want, expectationId } = await voiced();
      await h.db
        .update(expectations)
        .set({ resolution })
        .where(eq(expectations.id, expectationId));
      const changed = await new WantsService(repo).settleFromExpectations();
      expect(changed).toBe(1);
      const [row] = await h.db
        .select()
        .from(companionWants)
        .where(eq(companionWants.id, want.id));
      expect(row).toMatchObject({ status, settledWhy: why });
      expect(row.settledAt).not.toBeNull();
    },
  );

  it('follows a later correction too, from one end to another', async () => {
    const { want, expectationId } = await voiced();
    const service = new WantsService(repo);
    await h.db
      .update(expectations)
      .set({ resolution: 'missed' })
      .where(eq(expectations.id, expectationId));
    await service.settleFromExpectations();
    await h.db
      .update(expectations)
      .set({ resolution: 'fulfilled' })
      .where(eq(expectations.id, expectationId));
    expect(await service.settleFromExpectations()).toBe(1);
    const [row] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, want.id));
    expect(row).toMatchObject({ status: 'satisfied', settledWhy: 'fulfilled' });
  });

  it('reopens a settled want when the agreement comes back to pending', async () => {
    const { want, expectationId } = await voiced();
    const service = new WantsService(repo);
    await h.db
      .update(expectations)
      .set({ resolution: 'missed' })
      .where(eq(expectations.id, expectationId));
    await service.settleFromExpectations();
    await h.db
      .update(expectations)
      .set({ resolution: 'pending' })
      .where(eq(expectations.id, expectationId));
    expect(await service.settleFromExpectations()).toBe(1);
    const [row] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, want.id));
    expect(row).toMatchObject({ status: 'voiced', settledWhy: null });
  });

  it('does nothing twice', async () => {
    const { expectationId } = await voiced();
    const service = new WantsService(repo);
    await h.db
      .update(expectations)
      .set({ resolution: 'declined' })
      .where(eq(expectations.id, expectationId));
    expect(await service.settleFromExpectations()).toBe(1);
    expect(await service.settleFromExpectations()).toBe(0);
  });

  it('stays voiced while the agreement is pending', async () => {
    await voiced();
    expect(await new WantsService(repo).settleFromExpectations()).toBe(0);
  });

  it('is lost when the agreement goes away', async () => {
    const { want, expectationId } = await voiced();
    await h.db.delete(expectations).where(eq(expectations.id, expectationId));
    await new WantsService(repo).settleFromExpectations();
    const [row] = await h.db
      .select()
      .from(companionWants)
      .where(eq(companionWants.id, want.id));
    expect(row).toMatchObject({ status: 'let_go', settledWhy: 'lost' });
  });

  it('counts how often they do what the companion asks', async () => {
    const { expectationId } = await voiced();
    await h.db
      .update(expectations)
      .set({ resolution: 'declined' })
      .where(eq(expectations.id, expectationId));
    expect(await repo.heeded(userId, companionId)).toEqual({
      settled: 1,
      saidYes: 0,
      cameThrough: 0,
      agreed: 0,
    });
  });
});

describe('a romantic want and how close they are', () => {
  const proposal = {
    shape: 'favour',
    what: 'go out on a proper date on Saturday night',
    because: 'I keep thinking about last weekend and I want more of it.',
    strength: 7,
    romantic: true,
    deadlineHint: null,
  };

  async function generator(closeness: number): Promise<WantGenerator> {
    await h.db
      .insert(emotionalState)
      .values({ userId, companionId, closeness });
    return new WantGenerator(
      h.db,
      { chat: () => Promise.resolve(JSON.stringify(proposal)) } as never,
      {
        load: () => Promise.resolve({ version: 1, facts: [], applied: [] }),
      } as never,
      {
        findMessages: () =>
          Promise.resolve([{ role: 'user', content: 'miss you' }]),
      } as never,
      repo,
    );
  }

  it('wants nothing romantic from somebody she is not yet close to', async () => {
    const wants = await generator(ROMANTIC_WANTS_FROM - 1);
    expect(await wants.propose(userId, companionId)).toEqual({
      seed: null,
      why: 'romantic_not_allowed',
    });
  });

  it('may once they are close enough', async () => {
    const wants = await generator(90);
    const proposed = await wants.propose(userId, companionId);
    expect(proposed.seed?.romantic).toBe(true);
  });
});
