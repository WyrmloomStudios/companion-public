import * as schema from '../../db/schema';
import { CuriosityCron } from '../../src/curiosity/curiosity.cron';
import { Harness, harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
});

const DAY = 24 * 60 * 60 * 1000;

async function pair(lastSaidAgoMs: number, now: number) {
  const { userId, companionId } = await h.somebody();
  await h.db
    .insert(schema.scheduleProfiles)
    .values({ userId, companionId, timezone: 'UTC' });

  const [conversation] = await h.db
    .insert(schema.conversations)
    .values({ userId, companionId, updatedAt: new Date(now - 40 * DAY) })
    .returning({ id: schema.conversations.id });
  await h.db.insert(schema.messages).values({
    conversationId: conversation.id,
    role: 'user',
    content: 'still here',
    createdAt: new Date(now - lastSaidAgoMs),
  });
  return userId;
}

describe('who the curiosity sweep visits', () => {
  it('is the pair who spoke this week in an old conversation, and not the pair who went quiet', async () => {
    const now = Date.now();
    const talking = await pair(2 * DAY, now);
    await pair(30 * DAY, now);

    const tick = jest.fn<Promise<void>, [string, string]>(() =>
      Promise.resolve(),
    );
    await new CuriosityCron(h.db, { tick } as never).run();

    expect(tick.mock.calls.map((c) => c[0])).toEqual([talking]);
  });
});
