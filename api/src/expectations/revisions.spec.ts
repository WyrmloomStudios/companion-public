import {
  blamedNow,
  blamePeriod,
  explanationNow,
  Judgement,
  outcomeNow,
  revisionsOf,
} from './revisions';

let seq = 0;
function judgement(over: Partial<Judgement>): Judgement {
  seq += 1;
  return {
    id: `e${seq}`,
    expectationId: 'x1',
    conditionId: 'dinner',
    seq,
    kind: 'assessed',
    outcome: 'failed',
    felt: false,
    ...over,
  };
}

const sweep = (over: Partial<Judgement> = {}) =>
  judgement({ attribution: 'unknown', footing: 'committed', ...over });
const explain = (
  attribution: 'actor' | 'circumstance',
  over: Partial<Judgement> = {},
) => judgement({ attribution, footing: 'committed', ...over });

beforeEach(() => {
  seq = 0;
});

describe('a second verdict about the same failure', () => {
  it('revises the sweep she has already felt, landing only the difference', () => {
    const first = sweep({ felt: true });
    const second = explain('actor');
    const out = revisionsOf([first, second], new Set([second.id]));
    expect(out.get(second.id)).toEqual({
      superseded: false,
      revises: {
        kind: 'assessed',
        outcome: 'failed',
        footing: 'committed',
        attribution: 'unknown',
      },
    });
  });

  it('supersedes the sweep when both are felt in one settle, so only the explanation lands', () => {
    const first = sweep();
    const second = explain('circumstance');
    const out = revisionsOf([first, second], new Set([first.id, second.id]));
    expect(out.get(first.id)).toEqual({ superseded: true, revises: null });
    expect(out.get(second.id)).toEqual({ superseded: false, revises: null });
  });

  it('supersedes a sweep noticed after the explanation was already felt (she was asleep)', () => {
    const first = sweep();
    const second = explain('actor', { felt: true });
    const out = revisionsOf([first, second], new Set([first.id]));
    expect(out.get(first.id)).toEqual({ superseded: true, revises: null });
  });

  it('lets the sweep land in full when its successor is not being felt now', () => {
    const first = sweep();
    const second = explain('actor');
    const out = revisionsOf([first, second], new Set([first.id]));
    expect(out.get(first.id)).toEqual({ superseded: false, revises: null });

    const later = revisionsOf(
      [{ ...first, felt: true }, second],
      new Set([second.id]),
    );
    expect(later.get(second.id)?.revises?.attribution).toBe('unknown');
  });

  it('keeps the felt sweep as the baseline when two later verdicts settle together', () => {
    const a = sweep({ felt: true });
    const b = explain('actor');
    const c = explain('circumstance');
    const out = revisionsOf([a, b, c], new Set([b.id, c.id]));
    expect(out.get(b.id)).toEqual({
      superseded: true,
      revises: expect.objectContaining({ attribution: 'unknown' }),
    });
    expect(out.get(c.id)?.superseded).toBe(false);
    expect(out.get(c.id)?.revises?.attribution).toBe('unknown');
  });

  it('is superseded by any later failure in this settle, not only the next one', () => {
    const a = sweep();
    const b = explain('actor');
    const c = explain('circumstance');
    const out = revisionsOf([a, b, c], new Set([a.id, c.id]));
    expect(out.get(a.id)?.superseded).toBe(true);
    expect(out.get(c.id)).toEqual({ superseded: false, revises: null });

    const later = revisionsOf(
      [{ ...a, felt: true }, b, { ...c, felt: true }],
      new Set([b.id]),
    );
    expect(later.get(b.id)?.superseded).toBe(true);
  });

  it('revises a correction of a correction from the one before it', () => {
    const first = sweep({ felt: true });
    const second = explain('actor', { felt: true });
    const third = explain('circumstance');
    const out = revisionsOf([first, second, third], new Set([third.id]));
    expect(out.get(third.id)?.revises?.attribution).toBe('actor');
  });

  it('breaks the chain at a retraction or evidence, so the later failure lands in full', () => {
    const first = sweep({ felt: true });
    const retraction = judgement({ outcome: 'unknown', felt: true });
    const second = explain('actor');
    expect(
      revisionsOf([first, retraction, second], new Set([second.id])).get(
        second.id,
      ),
    ).toEqual({ superseded: false, revises: null });

    seq = 0;
    const a = sweep({ felt: true });
    const proof = judgement({
      kind: 'evidence',
      outcome: undefined,
      felt: true,
    });
    const b = explain('actor');
    expect(
      revisionsOf([a, proof, b], new Set([b.id])).get(b.id)?.revises,
    ).toBeNull();
  });

  it('keeps conditions and agreements apart', () => {
    const first = sweep({ felt: true });
    const otherCondition = explain('actor', { conditionId: 'dishes' });
    const otherAgreement = explain('actor', { expectationId: 'x2' });
    const out = revisionsOf(
      [first, otherCondition, otherAgreement],
      new Set([otherCondition.id, otherAgreement.id]),
    );
    expect(out.get(otherCondition.id)?.revises).toBeNull();
    expect(out.get(otherAgreement.id)?.revises).toBeNull();
  });

  it('orders by seq, not by the order given', () => {
    const first = sweep({ felt: true });
    const second = explain('actor');
    const out = revisionsOf([second, first], new Set([second.id]));
    expect(out.get(second.id)?.revises).not.toBeNull();
  });

  it('says nothing about judgements that are not failures', () => {
    const met = judgement({ outcome: 'met' });
    expect(revisionsOf([met], new Set([met.id])).has(met.id)).toBe(false);
  });
});

describe('what stands against them now', () => {
  it('is the latest stated attribution in the current run', () => {
    expect(blamedNow([sweep(), explain('actor')])).toEqual(new Set(['x1']));
    seq = 0;
    expect(blamedNow([explain('actor'), explain('circumstance')])).toEqual(
      new Set(),
    );
    seq = 0;
    expect(blamedNow([explain('circumstance'), explain('actor')])).toEqual(
      new Set(['x1']),
    );
  });

  it('is not cleared by a later verdict that says nothing about whose it was', () => {
    expect(blamedNow([explain('actor'), sweep()])).toEqual(new Set(['x1']));
  });

  it('blames nobody when nobody said', () => {
    expect(blamedNow([sweep(), sweep()])).toEqual(new Set());
  });

  it('holds nothing once evidence came in or the verdict was taken back', () => {
    expect(
      blamedNow([
        explain('actor'),
        judgement({ kind: 'evidence', outcome: undefined }),
      ]),
    ).toEqual(new Set());
    seq = 0;
    expect(
      blamedNow([explain('actor'), judgement({ outcome: 'unknown' })]),
    ).toEqual(new Set());
  });

  it('blames the agreement when any one of its conditions stands against them', () => {
    expect(
      blamedNow([
        explain('circumstance', { conditionId: 'dinner' }),
        explain('actor', { conditionId: 'dishes' }),
      ]),
    ).toEqual(new Set(['x1']));
  });
});

describe('how long an agreement has been on them', () => {
  const period = (js: Judgement[]) => {
    const p = blamePeriod(js, 'committed');
    return p
      ? {
          began: p.began.id,
          parts: p.blamed.map((b) => `${b.conditionId}@${b.began.id}`),
          apologised: p.apologisedIn?.id ?? null,
        }
      : null;
  };

  it('begins at the first admission, however often it is repeated, past an unknown', () => {
    expect(
      period([sweep(), explain('actor'), sweep(), explain('actor')]),
    ).toEqual({ began: 'e2', parts: ['dinner@e2'], apologised: null });
  });

  it('is nothing once corrected, and a fresh admission begins a new one', () => {
    expect(period([explain('actor'), explain('circumstance')])).toBeNull();
    seq = 0;
    expect(
      period([explain('actor'), explain('circumstance'), explain('actor')]),
    ).toMatchObject({ began: 'e3' });
  });

  it('is nothing once evidence or a retraction ends the run', () => {
    expect(
      period([
        explain('actor'),
        judgement({ kind: 'evidence', outcome: undefined }),
      ]),
    ).toBeNull();
    seq = 0;
    expect(
      period([explain('actor'), judgement({ outcome: 'unknown' })]),
    ).toBeNull();
  });

  it('keeps where it began when one part is excused and another stands', () => {
    expect(
      period([
        explain('actor', { conditionId: 'dinner' }),
        explain('actor', { conditionId: 'photo' }),
        explain('circumstance', { conditionId: 'dinner' }),
      ]),
    ).toEqual({ began: 'e1', parts: ['photo@e2'], apologised: null });
  });

  it('is settled by apology only when every part on them has one', () => {
    expect(
      period([
        explain('actor', { conditionId: 'dinner', apologised: true }),
        explain('actor', { conditionId: 'photo' }),
      ])?.apologised,
    ).toBeNull();
    seq = 0;
    expect(
      period([
        explain('actor', { conditionId: 'dinner', apologised: true }),
        explain('actor', { conditionId: 'photo' }),
        explain('actor', { conditionId: 'photo', apologised: true }),
      ])?.apologised,
    ).toBe('e3');
  });

  it('forgets an apology for a part once that part is off them and back', () => {
    expect(
      period([
        explain('actor', { apologised: true }),
        explain('circumstance'),
        explain('actor'),
      ])?.apologised,
    ).toBeNull();
  });

  it('holds nothing over a request, only an undertaking', () => {
    expect(
      blamePeriod([explain('actor', { footing: 'requested' })], 'committed'),
    ).toBeNull();
    seq = 0;

    expect(
      blamePeriod([explain('actor', { footing: undefined })], 'requested'),
    ).toBeNull();
  });

  it('reads in seq order whatever the input order', () => {
    const a = explain('actor');
    const b = explain('circumstance');
    const c = explain('actor');
    expect(period([c, b, a])).toMatchObject({ began: c.id });
  });
});

describe('the explanation standing', () => {
  it('is nothing without one, or after a run ends', () => {
    expect(explanationNow([])).toBeNull();
    expect(explanationNow([sweep()])).toBeNull();
    seq = 0;
    expect(
      explanationNow([
        explain('actor'),
        judgement({ kind: 'evidence', outcome: undefined }),
      ]),
    ).toBeNull();
  });

  it('is the latest stated, past an unknown', () => {
    expect(
      explanationNow([explain('circumstance'), explain('actor'), sweep()]),
    ).toEqual({ attribution: 'actor', apologised: false });
  });

  it('counts an apology only since the story last changed', () => {
    expect(
      explanationNow([
        explain('actor', { apologised: true }),
        explain('circumstance'),
      ]),
    ).toEqual({ attribution: 'circumstance', apologised: false });
    seq = 0;
    expect(
      explanationNow([
        explain('actor', { apologised: true }),
        sweep(),
        explain('actor'),
      ]),
    ).toEqual({ attribution: 'actor', apologised: true });
  });
});

describe('where a condition stands', () => {
  it('is met by evidence, failed by a failure, and nothing once taken back', () => {
    const evidence = (over: Partial<Judgement> = {}) =>
      judgement({ kind: 'evidence', outcome: undefined, ...over });
    expect(outcomeNow([])).toBeNull();
    expect(outcomeNow([evidence()])).toBe('met');
    expect(outcomeNow([evidence(), explain('actor')])).toBe('failed');
    expect(
      outcomeNow([evidence(), judgement({ outcome: 'unknown' })]),
    ).toBeNull();
    expect(outcomeNow([explain('actor'), evidence()])).toBe('met');
  });
});
