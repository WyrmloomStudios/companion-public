import { currentAt } from './life';
import { rowsToLife } from './life.repository';

const fact = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    id: 'f1',
    userId: 'u',
    companionId: 'c',
    kind: 'job',
    subject: 'employer',
    detail: 'You work nights at a gym.',
    startedAt: null,
    endedAt: null,
    endReason: null,
    startedBy: null,
    endedBy: null,
    ...over,
  }) as never;

const changeRow = (over: Partial<Record<string, unknown>> = {}) =>
  ({
    id: 'c1',
    userId: 'u',
    companionId: 'c',
    at: new Date('2026-03-01T00:00:00Z'),
    recordedAt: new Date('2026-03-01T00:00:00Z'),
    reason: 'seeded',
    source: 'seed',
    sourceId: null,
    dedupeKey: 'seed',
    basedOnVersion: 0,
    ...over,
  }) as never;

describe('reading a life back off its rows', () => {
  it('takes the version from the number of changes', () => {
    expect(rowsToLife([], []).version).toBe(0);
    expect(
      rowsToLife([], [changeRow(), changeRow({ dedupeKey: 'b' })]).version,
    ).toBe(2);
  });

  it('carries the dedupe keys, so a retry is still recognised', () => {
    const life = rowsToLife([], [changeRow({ dedupeKey: 'arc_1:hired' })]);

    expect(life.applied.map((a) => a.key)).toEqual(['arc_1:hired']);
  });

  it('keeps an ended fact out of the present and in the past', () => {
    const life = rowsToLife(
      [
        fact({
          id: 'gym',
          endedAt: new Date('2026-05-01T00:00:00Z'),
          endReason: 'ended',
        }),
        fact({ id: 'studio', detail: 'You work at a studio.' }),
      ],
      [changeRow()],
    );

    const now = currentAt(life, new Date('2026-06-01T00:00:00Z'));
    expect(now.map((f) => f.id)).toEqual(['studio']);

    const then = currentAt(life, new Date('2026-04-01T00:00:00Z'));
    expect(then.map((f) => f.id)).toEqual(['gym', 'studio']);
  });

  it('survives a pair with no life yet', () => {
    const life = rowsToLife([], []);

    expect(life.facts).toEqual([]);
    expect(life.applied).toEqual([]);
    expect(currentAt(life, new Date())).toEqual([]);
  });
});

describe('the order her life is read in', () => {
  it('puts what has always been so before what started later', () => {
    const life = rowsToLife(
      [
        fact({
          id: 'zzz_new',
          detail: 'You signed a lease on a studio.',
          startedAt: new Date('2026-05-01T00:00:00Z'),
        }),
        fact({ id: 'aaa_authored', detail: 'Born and raised in LA.' }),
      ],
      [changeRow()],
    );

    expect(life.facts.map((f) => f.detail)).toEqual([
      'Born and raised in LA.',
      'You signed a lease on a studio.',
    ]);
  });

  it('puts earlier before later', () => {
    const life = rowsToLife(
      [
        fact({ id: 'b', detail: 'Second.', startedAt: new Date('2026-06-01') }),
        fact({ id: 'a', detail: 'First.', startedAt: new Date('2026-05-01') }),
      ],
      [changeRow()],
    );

    expect(life.facts.map((f) => f.detail)).toEqual(['First.', 'Second.']);
  });

  it('is total, so two reads agree', () => {
    const at = new Date('2026-05-01T00:00:00Z');
    const rows = [
      fact({ id: 'c', detail: 'Third.', startedAt: at }),
      fact({ id: 'a', detail: 'First.', startedAt: at }),
      fact({ id: 'b', detail: 'Second.', startedAt: at }),
    ];

    const once = rowsToLife(rows, []).facts.map((f) => f.id);
    const twice = rowsToLife([...rows].reverse(), []).facts.map((f) => f.id);

    expect(once).toEqual(['a', 'b', 'c']);
    expect(twice).toEqual(once);
  });
});
