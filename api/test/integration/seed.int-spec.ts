import { eq } from 'drizzle-orm';

import * as schema from '../../db/schema';
import {
  DEV_STANDING,
  devEmotionalState,
  hardLimitsFor,
  worldNamed,
} from '../../db/seed.helpers';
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

const EARTH = {
  name: 'Earth',
  description: 'The ordinary world.',
  worldRules: 'Nothing supernatural.',
  eventGuidelines: 'Everyday life.',
  arcGuidelines: 'Ordinary arcs.',
};

describe('what the seed writes, twice', () => {
  it('makes a world once by name, and reads it back the second time', async () => {
    const first = await worldNamed(h.db, EARTH);
    const again = await worldNamed(h.db, { ...EARTH, description: 'changed' });

    expect(again.id).toBe(first.id);
    expect(again.description).toBe('The ordinary world.');
    expect(await h.db.select().from(schema.worlds)).toHaveLength(1);
  });

  it('gives a companion one set of hard limits', async () => {
    const { companionId } = await h.somebody();

    await hardLimitsFor(h.db, [companionId]);
    await hardLimitsFor(h.db, [companionId]);

    expect(
      await h.db.select().from(schema.companionEventHardLimits),
    ).toHaveLength(1);
  });

  it("starts the dev account from each companion's own defaults, moved along, and leaves a played story alone", async () => {
    const { userId, companionId } = await h.somebody();
    await h.db
      .update(schema.companions)
      .set({ defaultWarmth: 71, defaultGuard: 12 })
      .where(eq(schema.companions.id, companionId));
    const [companion] = await h.db
      .select()
      .from(schema.companions)
      .where(eq(schema.companions.id, companionId));

    expect(await devEmotionalState(h.db, userId, [companion])).toEqual({
      made: 1,
      advanced: 0,
    });
    let [row] = await h.db.select().from(schema.emotionalState);

    expect(row).toMatchObject({
      warmth: 71,
      guard: 12,
      ...DEV_STANDING,
      interactionCount: 0,
    });

    expect(await devEmotionalState(h.db, userId, [companion])).toEqual({
      made: 0,
      advanced: 0,
    });

    await h.db
      .update(schema.emotionalState)
      .set({ closeness: 0, trustScore: 0.5, familiarity: 0 });
    expect(await devEmotionalState(h.db, userId, [companion])).toEqual({
      made: 0,
      advanced: 1,
    });
    [row] = await h.db.select().from(schema.emotionalState);
    expect(row.closeness).toBe(DEV_STANDING.closeness);

    await h.db
      .update(schema.emotionalState)
      .set({ closeness: 3, interactionCount: 7 });
    expect(await devEmotionalState(h.db, userId, [companion])).toEqual({
      made: 0,
      advanced: 0,
    });
    [row] = await h.db.select().from(schema.emotionalState);
    expect(row.closeness).toBe(3);
  });
});

describe('what the schema refuses, so a second run cannot double it', () => {
  it('refuses a second world of the same name', async () => {
    await worldNamed(h.db, EARTH);
    await expect(h.db.insert(schema.worlds).values(EARTH)).rejects.toThrow();
  });

  it('refuses a second set of hard limits for one companion', async () => {
    const { companionId } = await h.somebody();
    await hardLimitsFor(h.db, [companionId]);
    await expect(
      h.db.insert(schema.companionEventHardLimits).values({ companionId }),
    ).rejects.toThrow();
  });
});
