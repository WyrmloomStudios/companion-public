import { eq } from 'drizzle-orm';

import { betweenUs, betweenUsUses, conversations } from '../../db/schema';
import { statusOf } from '../../src/between/between';
import {
  BetweenRepository,
  PlacedBetween,
} from '../../src/between/between.repository';
import { PairResetRepository } from '../../src/conversations/reset.repository';
import { Harness, harness } from './harness';

let h: Harness;
let repo: BetweenRepository;
let userId: string;
let companionId: string;
let conversationId: string;

const HOUR = 60 * 60 * 1000;
const first = new Date('2026-10-10T20:00:00Z');
const later = new Date(first.getTime() + 24 * HOUR);

beforeAll(async () => {
  h = await harness();
  repo = new BetweenRepository(h.db);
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

const pair = () => ({ userId, companionId });
const nothing: PlacedBetween = { used: [], added: [], takes: [] };

const born: PlacedBetween = {
  ...nothing,
  added: [
    {
      kind: 'name_for_user',
      words: 'trouble',
      about: null,
      coinedBy: 'companion',
      take: null,
      at: first,
      seq: 4,
    },
    {
      kind: 'name_for_companion',
      words: 'Bee',
      about: null,
      coinedBy: 'user',
      take: 'unsure',
      at: first,
      seq: 7,
    },
  ],
};

describe('what is between them, recorded', () => {
  it('writes a batch once however often it is retried', async () => {
    await repo.record(pair(), conversationId, 'batch-1', born);
    await repo.record(pair(), conversationId, 'batch-1', born);

    const items = await repo.forPair(userId, companionId);
    expect(items).toHaveLength(2);
    expect(
      items.map((i) => [i.kind, i.words, i.coinedBy, i.uses.length]),
    ).toEqual(
      expect.arrayContaining([
        ['name_for_user', 'trouble', 'companion', 1],
        ['name_for_companion', 'Bee', 'user', 1],
      ]),
    );
    expect(statusOf(items[0], later)).toBe('forming');
  });

  it('sticks when a later sitting uses it, by id or by the same words', async () => {
    await repo.record(pair(), conversationId, 'batch-1', born);
    const trouble = (await repo.forPair(userId, companionId)).find(
      (i) => i.words === 'trouble',
    )!;

    await repo.record(pair(), conversationId, 'batch-2', {
      ...nothing,
      used: [{ itemId: trouble.id, at: later, seq: 40 }],

      added: [{ ...born.added[1], words: 'bee', at: later, seq: 41 }],
    });

    const items = await repo.forPair(userId, companionId);
    expect(items).toHaveLength(2);
    for (const item of items) {
      expect(item.uses).toHaveLength(2);
      expect(statusOf(item, later)).toBe('established');
    }
  });

  it('records how she took a name only on a name they gave her, in this pair', async () => {
    await repo.record(pair(), conversationId, 'batch-1', born);
    const items = await repo.forPair(userId, companionId);
    const bee = items.find((i) => i.words === 'Bee')!;
    const trouble = items.find((i) => i.words === 'trouble')!;

    await repo.record(pair(), conversationId, 'batch-2', {
      ...nothing,
      takes: [
        { itemId: bee.id, take: 'likes' },
        { itemId: trouble.id, take: 'dislikes' },
      ],
    });

    const after = await repo.forPair(userId, companionId);
    expect(after.find((i) => i.id === bee.id)?.take).toBe('likes');
    expect(after.find((i) => i.id === trouble.id)?.take).toBeNull();

    const other = await h.somebody();
    await repo.record(other, conversationId, 'batch-3', {
      ...nothing,
      takes: [{ itemId: bee.id, take: 'dislikes' }],
    });
    expect(
      (await repo.forPair(userId, companionId)).find((i) => i.id === bee.id)
        ?.take,
    ).toBe('likes');
  });

  it('is gone with a reset, sittings and all', async () => {
    await repo.record(pair(), conversationId, 'batch-1', born);

    await new PairResetRepository(h.db).wipe(userId, companionId);

    expect(
      await h.db.select().from(betweenUs).where(eq(betweenUs.userId, userId)),
    ).toEqual([]);
    expect(await h.db.select().from(betweenUsUses)).toEqual([]);
  });

  it('writes nothing for a batch that found nothing', async () => {
    await repo.record(pair(), conversationId, 'batch-1', nothing);
    expect(await repo.forPair(userId, companionId)).toEqual([]);
  });
});
