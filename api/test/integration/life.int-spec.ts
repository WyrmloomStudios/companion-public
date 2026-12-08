import { randomUUID } from 'node:crypto';

import { LifeChange } from '../../src/life/life';
import { LifeRepository } from '../../src/life/life.repository';
import { Harness, harness } from './harness';

let h: Harness;
let userId: string;
let companionId: string;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
});

const change = (key: string, version: number, detail: string): LifeChange => ({
  id: `life_${randomUUID()}`,
  at: new Date(),
  reason: detail,
  source: 'arc',
  sourceId: null,
  dedupeKey: key,
  basedOnVersion: version,
  starts: [{ kind: 'test', subject: key, detail, startedAt: null }],
  ends: [],
});

describe('two writers, one life', () => {
  it('lets exactly one of two changes made against the same version land', async () => {
    const mine = new LifeRepository(h.db as never);
    const theirs = new LifeRepository(h.other as never);
    const { version } = await mine.load(userId, companionId);

    for (let round = 0; round < 10; round++) {
      const now = (await mine.load(userId, companionId)).version;
      const results = await Promise.all([
        mine.apply(userId, companionId, change(`a${round}`, now, 'A'), {
          most: Number.MAX_SAFE_INTEGER,
          windowMs: 1,
        }),
        theirs.apply(userId, companionId, change(`b${round}`, now, 'B'), {
          most: Number.MAX_SAFE_INTEGER,
          windowMs: 1,
        }),
      ]);

      const landed = results.filter((r) => r.ok);
      expect(landed).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual({
        ok: false,
        reason: 'stale',
      });
    }

    const after = await mine.load(userId, companionId);
    expect(after.version).toBe(version + 10);
  });

  it('still lets two changes in sequence both land', async () => {
    const repo = new LifeRepository(h.db as never);
    const first = await repo.apply(
      userId,
      companionId,
      change('one', 0, 'one'),
    );
    expect(first.ok).toBe(true);
    const second = await repo.apply(
      userId,
      companionId,
      change('two', 1, 'two'),
    );
    expect(second.ok).toBe(true);
  });
});
