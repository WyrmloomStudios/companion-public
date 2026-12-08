import { OutfitRepository } from './outfit.repository';
import { outfitEffectOf, outfitFor } from './clothing';

const PAIR = { userId: 'u1', companionId: 'c1' };

function repository() {
  const rows = new Map<
    string,
    { wearing: string; at: Date; condition?: string }
  >();
  const key = (userId: string, companionId: string) =>
    `${userId}:${companionId}`;

  const db = {
    insert: () => ({
      values: (v: {
        userId: string;
        companionId: string;
        wearing: string;
        at: Date;
        condition?: string;
      }) => ({
        onConflictDoUpdate: () => {
          rows.set(key(v.userId, v.companionId), {
            wearing: v.wearing,
            at: v.at,
            condition: v.condition,
          });
          return Promise.resolve();
        },
      }),
    }),
    delete: () => ({
      where: () => {
        rows.clear();
        return Promise.resolve();
      },
    }),

    update: () => ({
      set: (v: { condition?: string }) => ({
        where: () => {
          for (const [k, row] of rows) {
            rows.set(k, { ...row, condition: v.condition });
          }
          return Promise.resolve();
        },
      }),
    }),
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve([...rows.values()].slice(0, 1)),
        }),
      }),
    }),
  };

  return { repo: new OutfitRepository(db as never), rows };
}

describe('what a photograph records about an outfit', () => {
  it('writes what she said, and nothing when she said nothing', async () => {
    const { repo, rows } = repository();
    const at = new Date('2026-10-02T10:00:00Z');

    await repo.apply(outfitEffectOf({ wearing: 'a grey hoodie' }), PAIR, {
      said: 'a grey hoodie',
      at: at,
    });
    expect(rows.size).toBe(1);
    expect(await repo.lastWorn(PAIR.userId, PAIR.companionId)).toEqual({
      wearing: 'a grey hoodie',
      at,
      condition: 'fresh',
    });

    await repo.apply(outfitEffectOf({ wearing: null }), PAIR, {
      said: null,
      at: new Date('2026-10-02T14:00:00Z'),
    });
    expect(await repo.lastWorn(PAIR.userId, PAIR.companionId)).toEqual({
      wearing: 'a grey hoodie',
      at,
      condition: 'fresh',
    });
  });

  it('leaves the row alone for a photograph of something else', async () => {
    const { repo } = repository();
    const at = new Date('2026-10-02T10:00:00Z');
    await repo.remember(PAIR.userId, PAIR.companionId, 'a grey hoodie', at);

    await repo.apply(
      outfitEffectOf({
        wearing: 'a ballgown',
        subject: 'scene',
      }),
      PAIR,
      { said: 'a ballgown', at: new Date('2026-10-02T11:00:00Z') },
    );

    expect(await repo.lastWorn(PAIR.userId, PAIR.companionId)).toEqual({
      wearing: 'a grey hoodie',
      at,
      condition: 'fresh',
    });
  });

  it('refuses to store an outfit of only whitespace', async () => {
    const { repo, rows } = repository();

    await repo.apply('set', PAIR, { said: '   ', at: new Date() });
    expect(rows.size).toBe(0);
  });
});

describe('continuity across two photographs', () => {
  it('expires an outfit by when she said it, not when it was last used', async () => {
    const { repo } = repository();
    const said = new Date('2026-10-02T08:00:00Z');

    await repo.apply(outfitEffectOf({ wearing: 'a grey hoodie' }), PAIR, {
      said: 'a grey hoodie',
      at: said,
    });

    const resolvedAt = async (hoursLater: number) => {
      const now = new Date(said.getTime() + hoursLater * 60 * 60 * 1000);
      const last = await repo.lastWorn(PAIR.userId, PAIR.companionId);
      const wearing = outfitFor({
        wearing: null,
        last,

        hour: 8 + hoursLater,
        now,
      });

      await repo.apply(outfitEffectOf({ wearing: null }), PAIR, {
        said: null,
        at: now,
      });

      return wearing;
    };

    expect(await resolvedAt(2)).toBe('a grey hoodie');
    expect(await resolvedAt(6)).toBe('a grey hoodie');
    expect(await resolvedAt(10)).toBe('a grey hoodie');

    expect(await resolvedAt(19)).toBeNull();
  });

  it('lets her own words replace an inherited outfit and restart the clock', async () => {
    const { repo } = repository();
    const first = new Date('2026-10-02T08:00:00Z');
    await repo.apply(outfitEffectOf({ wearing: 'a grey hoodie' }), PAIR, {
      said: 'a grey hoodie',
      at: first,
    });

    const changed = new Date('2026-10-02T18:00:00Z');
    await repo.apply(outfitEffectOf({ wearing: 'a black dress' }), PAIR, {
      said: 'a black dress',
      at: changed,
    });

    expect(await repo.lastWorn(PAIR.userId, PAIR.companionId)).toEqual({
      wearing: 'a black dress',
      at: changed,
      condition: 'fresh',
    });

    const last = await repo.lastWorn(PAIR.userId, PAIR.companionId);

    expect(
      outfitFor({
        wearing: null,
        last,
        hour: 22,
        now: new Date('2026-10-02T22:00:00Z'),
      }),
    ).toBe('a black dress');

    expect(
      outfitFor({
        wearing: null,
        last,
        hour: 9,
        now: new Date('2026-10-03T09:00:00Z'),
      }),
    ).toBeNull();
  });
});
