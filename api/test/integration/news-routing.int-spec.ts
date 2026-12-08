jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import {
  conversations,
  groupChats,
  groupMembers,
  groupMessages,
  messages,
} from '../../db/schema';
import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
} from '../../src/emotion/emotion.engine';
import { GroupsRepository } from '../../src/groups/groups.repository';
import { InitiationInput } from '../../src/initiation/initiation.decide';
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

function service(): InitiationService {
  const stub = {} as never;
  return new InitiationService(
    h.db,
    stub,
    stub,
    stub,
    stub,
    {
      settledState: () => Promise.resolve(initialState(DEFAULT_EMOTION_CONFIG)),
      getConfig: () => Promise.resolve(DEFAULT_EMOTION_CONFIG),
    } as never,
    {
      restingNow: () => Promise.resolve({ resting: false, localHour: 14 }),
    } as never,
    {
      untoldEvents: () =>
        Promise.resolve([
          { id: 'ev', activity: 'got the job', emotionalWeight: 9 },
        ]),
    } as never,
    stub,
    stub,
    stub,
    stub,
    { toRaise: () => Promise.resolve(null) } as never,
    { isMuted: () => Promise.resolve(false) } as never,
    { forInitiation: () => Promise.resolve(null) } as never,
    { kept: () => Promise.resolve(null) } as never,
    new GroupsRepository(h.db),
  );
}

async function theyWroteHere(hoursAgo: number) {
  await h.db.insert(messages).values([
    {
      conversationId,
      role: 'user',
      content: 'hey',
      createdAt: new Date(Date.now() - hoursAgo * HOUR),
    },
    {
      conversationId,
      role: 'assistant',
      content: 'hey yourself',
      createdAt: new Date(Date.now() - hoursAgo * HOUR + 60_000),
    },
  ]);
}

async function theyWroteInAGroup(hoursAgo: number) {
  const [group] = await h.db
    .insert(groupChats)
    .values({ userId })
    .returning({ id: groupChats.id });
  await h.db
    .insert(groupMembers)
    .values({ groupId: group.id, userId, companionId });
  await h.db.insert(groupMessages).values({
    groupId: group.id,
    userId,
    companionId: null,
    kind: 'text',
    content: 'hey all',
    createdAt: new Date(Date.now() - hoursAgo * HOUR),
  });
}

async function gather(): Promise<InitiationInput | null> {
  return (
    service() as unknown as {
      gather(
        u: string,
        c: string,
        n: string | null,
        tz: string | null,
      ): Promise<InitiationInput | null>;
    }
  ).gather(userId, companionId, 'Sap', 'UTC');
}

describe('where her news goes, from the one-to-one side', () => {
  it('is here when they write to her here, and when there is no group', async () => {
    await theyWroteHere(5);
    expect((await gather())?.untold.map((e) => e.id)).toEqual(['ev']);
    await theyWroteInAGroup(8);
    expect((await gather())?.untold.map((e) => e.id)).toEqual(['ev']);
  });

  it('is left to the group when they have lately been writing there instead', async () => {
    await theyWroteHere(8);
    await theyWroteInAGroup(5);
    const input = await gather();
    expect(input).not.toBeNull();
    expect(input?.untold).toEqual([]);
    expect(input?.untoldLife).toEqual([]);
  });
});
