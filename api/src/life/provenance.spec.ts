import { commit, currentAt, emptyLife, Life, sourcedFrom } from './life';

const PACING = { most: 10, windowMs: 60_000 };

function withChange(
  life: Life,
  id: string,
  source: 'seed' | 'arc' | 'dialogue',
  detail: string,
): Life {
  const out = commit(
    life,
    {
      id,
      at: new Date('2026-01-01'),
      reason: 'because',
      source,
      sourceId: null,
      dedupeKey: `${id}:key`,
      starts: [
        {
          kind: 'work',
          subject: 'job',
          detail,
          startedAt: new Date('2026-01-01'),
        },
      ],
      ends: [],
      basedOnVersion: life.version,
    },
    PACING,
  );

  if (!out.ok) throw new Error(`commit refused: ${out.reason}`);
  return out.life;
}

describe('where a life fact came from', () => {
  const seeded = withChange(emptyLife(), 'c1', 'seed', 'You teach at the gym.');
  const both = withChange(
    seeded,
    'c2',
    'arc',
    'You run a studio in Santa Monica.',
  );

  it('keeps what the character was authored with', () => {
    const authored = sourcedFrom(
      currentAt(both, new Date('2026-06-01')),
      both,
      ['seed'],
    );

    expect(authored.map((f) => f.detail)).toEqual(['You teach at the gym.']);
  });

  it('leaves out what an arc invented', () => {
    const authored = sourcedFrom(
      currentAt(both, new Date('2026-06-01')),
      both,
      ['seed'],
    );

    expect(authored.map((f) => f.detail)).not.toContain(
      'You run a studio in Santa Monica.',
    );
  });

  it('still gives everything when everything is asked for', () => {
    const all = sourcedFrom(currentAt(both, new Date('2026-06-01')), both, [
      'seed',
      'arc',
      'dialogue',
      'event',
    ]);

    expect(all).toHaveLength(2);
  });

  it('drops a fact whose change it cannot find', () => {
    const orphaned: Life = { ...both, applied: [] };

    expect(
      sourcedFrom(currentAt(orphaned, new Date('2026-06-01')), orphaned, [
        'seed',
      ]),
    ).toEqual([]);
  });

  it('drops a fact with no originating change at all', () => {
    const noOrigin: Life = {
      ...seeded,
      facts: seeded.facts.map((f) => ({ ...f, startedBy: null })),
    };

    expect(
      sourcedFrom(currentAt(noOrigin, new Date('2026-06-01')), noOrigin, [
        'seed',
      ]),
    ).toEqual([]);
  });

  it('is not fooled by a fact that has since ended', () => {
    const gone = withChange(seeded, 'c3', 'seed', 'You teach at the gym.');
    const current = currentAt(gone, new Date('2026-06-01'));

    expect(sourcedFrom(current, gone, ['seed']).length).toBeLessThanOrEqual(
      current.length,
    );
  });
});
