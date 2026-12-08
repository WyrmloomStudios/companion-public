import { OutfitRepository } from '../../src/images/outfit.repository';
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

const repo = () => new OutfitRepository(h.db as never);

const EARLIER = new Date('2026-10-09T10:00:00.000Z');
const LATER = new Date('2026-10-09T10:30:00.000Z');

describe('outfits, out of order', () => {
  it('keeps the newer outfit when an older one is written after it', async () => {
    const { userId, companionId } = await h.somebody();

    await repo().remember(userId, companionId, 'a new shirt', LATER);
    await repo().remember(userId, companionId, 'an old hoodie', EARLIER);

    expect(await repo().lastWorn(userId, companionId)).toEqual({
      wearing: 'a new shirt',
      at: LATER,
      condition: 'fresh',
    });
  });

  it('moves on to a newer outfit', async () => {
    const { userId, companionId } = await h.somebody();

    await repo().remember(userId, companionId, 'an old hoodie', EARLIER);
    await repo().remember(userId, companionId, 'a new shirt', LATER);

    expect(await repo().lastWorn(userId, companionId)).toMatchObject({
      wearing: 'a new shirt',
      at: LATER,
    });
  });

  it('lets a later write win a tie', async () => {
    const { userId, companionId } = await h.somebody();

    await repo().remember(userId, companionId, 'an old hoodie', LATER);
    await repo().remember(userId, companionId, 'a new shirt', LATER);

    expect(await repo().lastWorn(userId, companionId)).toMatchObject({
      wearing: 'a new shirt',
    });
  });

  it('does not restate a newer outfit that happens to share the words', async () => {
    const { userId, companionId } = await h.somebody();

    await repo().remember(userId, companionId, 'a grey hoodie', EARLIER);
    await repo().remember(userId, companionId, 'a grey hoodie', LATER);
    await repo().apply(
      'unchanged',
      { userId, companionId },
      {
        at: EARLIER,
        condition: 'slept_in',
        worn: 'a grey hoodie',
        wornSince: EARLIER.toISOString(),
      },
    );

    expect(await repo().lastWorn(userId, companionId)).toEqual({
      wearing: 'a grey hoodie',
      at: LATER,
      condition: 'fresh',
    });
  });

  it('restates the outfit it inherited, and leaves its time alone', async () => {
    const { userId, companionId } = await h.somebody();

    await repo().remember(userId, companionId, 'a grey hoodie', EARLIER);
    await repo().apply(
      'unchanged',
      { userId, companionId },
      {
        at: LATER,
        condition: 'slept_in',
        worn: 'a grey hoodie',
        wornSince: EARLIER.toISOString(),
      },
    );

    expect(await repo().lastWorn(userId, companionId)).toEqual({
      wearing: 'a grey hoodie',
      at: EARLIER,
      condition: 'slept_in',
    });
  });

  it('is per pair', async () => {
    const one = await h.somebody();
    const two = await h.somebody();

    await repo().remember(one.userId, one.companionId, 'a new shirt', LATER);
    await repo().remember(
      two.userId,
      two.companionId,
      'an old hoodie',
      EARLIER,
    );

    expect(await repo().lastWorn(two.userId, two.companionId)).toMatchObject({
      wearing: 'an old hoodie',
    });
  });
});
