jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import { companionInitiations, conversations, messages } from '../../db/schema';
import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
} from '../../src/emotion/emotion.engine';
import {
  decideInitiation,
  InitiationInput,
} from '../../src/initiation/initiation.decide';
import { InitiationService } from '../../src/initiation/initiation.service';
import { Harness, harness } from './harness';

let h: Harness;
let userId: string;
let companionId: string;
let conversationId: string;

const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  h = await harness();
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

function service(
  hurtMs: number | null,
  wanted: unknown = null,
): InitiationService {
  const state = { ...initialState(DEFAULT_EMOTION_CONFIG), hurtAge: hurtMs };
  const stub = {} as never;
  return new InitiationService(
    h.db,
    stub,
    stub,
    stub,
    stub,
    {
      settledState: () => Promise.resolve(state),
      getConfig: () => Promise.resolve(DEFAULT_EMOTION_CONFIG),
    } as never,
    {
      restingNow: () => Promise.resolve({ resting: false, localHour: 14 }),
    } as never,
    { untoldEvents: () => Promise.resolve([]) } as never,
    stub,
    stub,
    stub,
    stub,
    { toRaise: () => Promise.resolve(null) } as never,
    { isMuted: () => Promise.resolve(false) } as never,
    { forInitiation: () => Promise.resolve(wanted) } as never,
    { kept: () => Promise.resolve(null) } as never,
  );
}

async function said(role: 'user' | 'assistant', hoursAgo: number) {
  await h.db.insert(messages).values({
    conversationId,
    role,
    content: role === 'user' ? 'That really hurt.' : 'I am so sorry.',
    createdAt: new Date(Date.now() - hoursAgo * HOUR),
  });
}

async function gather(
  hurtMs: number | null,
  wanted: unknown = null,
): Promise<InitiationInput> {
  const input = await (
    service(hurtMs, wanted) as unknown as {
      gather(
        u: string,
        c: string,
        n: string | null,
        tz: string | null,
      ): Promise<InitiationInput | null>;
    }
  ).gather(userId, companionId, 'Ember', 'UTC');
  if (!input) throw new Error('nothing gathered');
  return input;
}

describe('a want she is holding', () => {
  it('is handed to the decision as hers to ask for', async () => {
    await said('user', 5);
    const want = {
      id: 'w1',
      shape: 'task',
      what: 'something she wants',
      because: 'because',
      romantic: false,
      deadlineHint: null,
    };
    expect((await gather(null, want)).wanted?.id).toBe('w1');
  });
});

describe('what the gather reads for amends', () => {
  it('measures when they last spoke, not when she did', async () => {
    await said('user', 5);
    await said('assistant', 4);
    const input = await gather(5 * HOUR);
    expect(input.sinceTheySpokeMs! / HOUR).toBeCloseTo(5, 1);
    expect(input.sinceLastMessageMs / HOUR).toBeCloseTo(4, 1);
    expect(input.amendsSent).toBe(false);
    expect(input.theySaidSinceHurt).toBe(0);
  });

  it('knows she already reached out about this hurt', async () => {
    await said('user', 5);
    await said('assistant', 1);
    await h.db.insert(companionInitiations).values({
      userId,
      companionId,
      reason: 'amends',
      dedupeKey: 'amends:test',
      createdAt: new Date(Date.now() - 1 * HOUR),
    });
    expect((await gather(5 * HOUR)).amendsSent).toBe(true);
  });

  it('counts amends from earlier in the week, even for a restated hurt', async () => {
    await said('user', 2);
    await h.db.insert(companionInitiations).values({
      userId,
      companionId,
      reason: 'amends',
      dedupeKey: 'amends:yesterday',
      createdAt: new Date(Date.now() - 30 * HOUR),
    });
    expect((await gather(2 * HOUR)).amendsSent).toBe(true);
  });

  it('does not count amends from more than a week ago', async () => {
    await said('user', 2);
    await h.db.insert(companionInitiations).values({
      userId,
      companionId,
      reason: 'amends',
      dedupeKey: 'amends:long-ago',
      createdAt: new Date(Date.now() - 8 * 24 * HOUR),
    });
    expect((await gather(2 * HOUR)).amendsSent).toBe(false);
  });

  it('counts what they have said since the hurt', async () => {
    await said('user', 5);
    await said('assistant', 4.9);
    await said('user', 4.8);
    await said('user', 4.7);
    expect((await gather(5 * HOUR)).theySaidSinceHurt).toBe(2);
  });

  it('ends in her reaching out, from real rows', async () => {
    await said('user', 5);
    await said('assistant', 5 - 1 / 60);

    const decision = decideInitiation(
      { ...(await gather(5 * HOUR)), hourForThem: 14, companionHour: 14 },
      () => 0,
    );
    expect(decision?.reason).toBe('amends');
  });
});
