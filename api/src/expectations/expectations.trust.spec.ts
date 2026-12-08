import {
  ALL_TOGETHER,
  FADES_BY_MS,
  FULL_FOR_MS,
  MISSED,
  trustOwed,
  Undertaking,
} from './expectations.trust';

const NOW = Date.parse('2026-10-07T12:00:00Z');
const daysAgo = (n: number): Date => new Date(NOW - n * 24 * 60 * 60 * 1000);

const theirs = (over: Partial<Undertaking> = {}): Undertaking => ({
  responsibleActor: 'user',
  basis: 'committed',
  accepted: true,
  resolution: 'missed',
  weight: 0.5,

  attribution: 'actor',
  noticed: true,
  settledAt: daysAgo(1),
  ...over,
});

describe('what a settled undertaking is worth', () => {
  it('costs trust when they committed and it was missed', () => {
    expect(trustOwed([theirs()], NOW)).toBeLessThan(0);
  });

  it('earns trust when they came through', () => {
    expect(
      trustOwed([theirs({ resolution: 'fulfilled' })], NOW),
    ).toBeGreaterThan(0);
  });

  it('costs more than the matching credit earns', () => {
    const lost = Math.abs(trustOwed([theirs()], NOW));
    const gained = trustOwed([theirs({ resolution: 'fulfilled' })], NOW);

    expect(lost).toBeGreaterThan(gained);
  });

  it('is worth nothing while it is still pending', () => {
    expect(trustOwed([theirs({ resolution: 'pending' })], NOW)).toBe(0);
  });

  it('is worth nothing when it was only partly done', () => {
    expect(trustOwed([theirs({ resolution: 'partly_fulfilled' })], NOW)).toBe(
      0,
    );
  });

  it('is worth nothing when they declined it', () => {
    expect(trustOwed([theirs({ resolution: 'declined' })], NOW)).toBe(0);
  });
});

describe('what it refuses to hold against them', () => {
  it('ignores her own undertakings entirely', () => {
    for (const resolution of ['missed', 'fulfilled']) {
      expect(
        trustOwed([theirs({ responsibleActor: 'companion', resolution })], NOW),
      ).toBe(0);
    }
  });

  it.each(['requested', 'intended'])(
    'does not charge them for a %s undertaking',
    (basis) => {
      expect(trustOwed([theirs({ basis })], NOW)).toBe(0);
    },
  );

  it('does not charge them for one they never accepted', () => {
    expect(trustOwed([theirs({ accepted: false })], NOW)).toBe(0);
  });

  it('still credits them for doing something they only loosely intended', () => {
    expect(
      trustOwed(
        [
          theirs({
            resolution: 'fulfilled',
            basis: 'intended',
            accepted: false,
          }),
        ],
        NOW,
      ),
    ).toBeGreaterThan(0);
  });
});

describe('correction leaves nothing behind', () => {
  it('returns to exactly zero when a judgement is withdrawn', () => {
    const missed = [theirs()];
    expect(trustOwed(missed, NOW)).toBeLessThan(0);

    const withdrawn = [theirs({ resolution: 'pending' })];
    expect(trustOwed(withdrawn, NOW)).toBe(0);
  });

  it('gives the same answer however many times it is asked', () => {
    const rows = [theirs(), theirs({ resolution: 'fulfilled' })];

    expect(trustOwed(rows, NOW)).toBe(trustOwed(rows, NOW));
  });

  it('depends only on where a verdict ended up, not how it got there', () => {
    const row = theirs();
    const journey = [
      { ...row, resolution: 'missed' },
      { ...row, resolution: 'pending' },
      { ...row, resolution: 'fulfilled' },
    ].map((one) => trustOwed([one], NOW));

    expect(journey[0]).toBeLessThan(0);
    expect(journey[1]).toBe(0);
    expect(journey[2]).toBe(
      trustOwed([theirs({ resolution: 'fulfilled' })], NOW),
    );
  });
});

describe('one undertaking cannot multiply', () => {
  it('cannot let one undertaking exceed what a missed commitment is worth', () => {
    const heaviest = Math.abs(trustOwed([theirs({ weight: 1 })], NOW));

    expect(heaviest).toBeLessThanOrEqual(Math.abs(MISSED));
  });

  it('treats a weight above the scale as the top of it', () => {
    const absurd = trustOwed([theirs({ weight: 9000 })], NOW);

    expect(Math.abs(absurd)).toBeLessThanOrEqual(Math.abs(MISSED));
  });

  it('lets distinct undertakings add up', () => {
    const one = Math.abs(trustOwed([theirs()], NOW));
    const three = Math.abs(trustOwed([theirs(), theirs(), theirs()], NOW));

    expect(three).toBeGreaterThan(one);
  });

  it('bounds the whole record in both directions', () => {
    const manyMissed = Array.from({ length: 200 }, () => theirs());
    const manyKept = Array.from({ length: 200 }, () =>
      theirs({ resolution: 'fulfilled' }),
    );

    expect(trustOwed(manyMissed, NOW)).toBe(-ALL_TOGETHER);
    expect(trustOwed(manyKept, NOW)).toBe(ALL_TOGETHER);
  });
});

describe('influence fades', () => {
  it('counts in full while it is recent', () => {
    const fresh = trustOwed([theirs({ settledAt: daysAgo(1) })], NOW);
    const stillFull = trustOwed(
      [theirs({ settledAt: new Date(NOW - FULL_FOR_MS) })],
      NOW,
    );

    expect(stillFull).toBe(fresh);
  });

  it('counts for less once it is older than that', () => {
    const fresh = Math.abs(trustOwed([theirs({ settledAt: daysAgo(1) })], NOW));
    const older = Math.abs(
      trustOwed([theirs({ settledAt: daysAgo(50) })], NOW),
    );

    expect(older).toBeGreaterThan(0);
    expect(older).toBeLessThan(fresh);
  });

  it('counts for nothing once it is old enough', () => {
    expect(
      trustOwed([theirs({ settledAt: new Date(NOW - FADES_BY_MS) })], NOW),
    ).toBe(0);
  });

  it('fades what they earned on the same clock', () => {
    const fresh = trustOwed(
      [theirs({ resolution: 'fulfilled', settledAt: daysAgo(1) })],
      NOW,
    );
    const faded = trustOwed(
      [theirs({ resolution: 'fulfilled', settledAt: daysAgo(80) })],
      NOW,
    );

    expect(faded).toBeLessThan(fresh);
    expect(faded).toBeGreaterThanOrEqual(0);
  });

  it('weighs three recent failures above one ancient one', () => {
    const recent = Array.from({ length: 3 }, () =>
      theirs({ settledAt: daysAgo(2) }),
    );
    const ancient = [theirs({ settledAt: daysAgo(70) })];

    expect(Math.abs(trustOwed(recent, NOW))).toBeGreaterThan(
      Math.abs(trustOwed(ancient, NOW)),
    );
  });

  it('treats an unknown settling time as fresh', () => {
    const unknown = trustOwed([theirs({ settledAt: null })], NOW);
    const fresh = trustOwed([theirs({ settledAt: daysAgo(1) })], NOW);

    expect(unknown).toBe(fresh);
  });
});

describe('an empty record', () => {
  it('is worth nothing at all', () => {
    expect(trustOwed([], NOW)).toBe(0);
  });
});

describe('the horizon the reader is allowed to bound on', () => {
  it('is worth nothing at exactly the fade horizon', () => {
    const at = trustOwed(
      [theirs({ settledAt: new Date(NOW - FADES_BY_MS) })],
      NOW,
    );

    expect(at).toBe(0);
  });

  it('is worth nothing at any age past it', () => {
    for (const older of [1, 1000, FADES_BY_MS]) {
      expect(
        trustOwed(
          [theirs({ settledAt: new Date(NOW - FADES_BY_MS - older) })],
          NOW,
        ),
      ).toBe(0);
    }
  });

  it('is still worth something one millisecond inside it', () => {
    const just = trustOwed(
      [theirs({ settledAt: new Date(NOW - FADES_BY_MS + 1) })],
      NOW,
    );

    expect(just).toBeLessThan(0);
  });
});

describe('whose fault it was', () => {
  it('costs them nothing when nobody is blamed', () => {
    expect(trustOwed([theirs({ attribution: null })], NOW)).toBe(0);
  });

  it.each(['unknown', 'circumstance'])('costs them nothing for %p', (why) => {
    expect(trustOwed([theirs({ attribution: why })], NOW)).toBe(0);
  });

  it('costs them when the assessment named them', () => {
    expect(trustOwed([theirs({ attribution: 'actor' })], NOW)).toBeLessThan(0);
  });

  it.each([null, 'unknown', 'circumstance', 'actor'])(
    'still credits a kept promise with attribution %p',
    (why) => {
      const kept = theirs({ resolution: 'fulfilled', attribution: why });
      expect(trustOwed([kept], NOW)).toBeGreaterThan(0);
    },
  );

  it('still needs an accepted commitment as well as blame', () => {
    const unaccepted = theirs({ accepted: false, attribution: 'actor' });
    const uncommitted = theirs({ basis: 'requested', attribution: 'actor' });

    expect(trustOwed([unaccepted], NOW)).toBe(0);
    expect(trustOwed([uncommitted], NOW)).toBe(0);
  });
});

describe('what she has actually come across', () => {
  it('costs them nothing while she has not noticed', () => {
    expect(trustOwed([theirs({ noticed: false })], NOW)).toBe(0);
  });

  it('earns them nothing while she has not noticed', () => {
    const kept = theirs({ resolution: 'fulfilled', noticed: false });
    expect(trustOwed([kept], NOW)).toBe(0);
  });

  it('counts once she has', () => {
    expect(trustOwed([theirs({ noticed: true })], NOW)).toBeLessThan(0);
  });

  it('counts only the ones she knows about', () => {
    const both = trustOwed(
      [theirs({ noticed: true }), theirs({ noticed: false })],
      NOW,
    );
    const one = trustOwed([theirs({ noticed: true })], NOW);

    expect(both).toBe(one);
  });
});

describe('how readily this companion builds and loses trust', () => {
  const kept = theirs({ resolution: 'fulfilled' });
  const missed = theirs();

  it('leaves everything alone when no rates are given', () => {
    expect(trustOwed([missed], NOW)).toBe(trustOwed([missed], NOW, undefined));
  });

  it('scales a loss by the erode rate', () => {
    const plain = trustOwed([missed], NOW);
    const quick = trustOwed([missed], NOW, { build: 1, erode: 2 });

    expect(quick).toBeCloseTo(plain * 2, 10);
  });

  it('scales a gain by the build rate', () => {
    const plain = trustOwed([kept], NOW);
    const slow = trustOwed([kept], NOW, { build: 0.5, erode: 1 });

    expect(slow).toBeCloseTo(plain * 0.5, 10);
  });

  it('stops opposite contributions cancelling at every rate', () => {
    const mixed = [missed, kept, kept];

    expect(trustOwed(mixed, NOW)).toBeCloseTo(0, 10);
    expect(trustOwed(mixed, NOW, { build: 0.6, erode: 1.2 })).toBeLessThan(0);
    expect(trustOwed(mixed, NOW, { build: 1.4, erode: 0.5 })).toBeGreaterThan(
      0,
    );
  });

  it('still cannot exceed what they are all worth together', () => {
    const many = Array.from({ length: 40 }, () => theirs());

    expect(trustOwed(many, NOW, { build: 1, erode: 10 })).toBe(-ALL_TOGETHER);
  });
});
