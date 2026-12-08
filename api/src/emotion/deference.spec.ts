import { deference, describeDeference, standingOf } from './deference';
import { NO_PRESSURE, pressureFrom } from './disposition';
import { DEFAULT_EMOTION_CONFIG, initialState } from './emotion.engine';
import { TEMPERAMENTS } from './temperament';

const base = initialState(DEFAULT_EMOTION_CONFIG);
const stranger = { ...base, closeness: 0, trustScore: 0.5, guard: 40 };
const friend = { ...base, closeness: 45, trustScore: 0.7, guard: 25 };
const partner = { ...base, closeness: 85, trustScore: 0.9, guard: 15 };

const want = (
  state: typeof base,
  who: string,
  ask: 'trivial' | 'real' | 'costly',
) =>
  deference({ state, temperament: TEMPERAMENTS[who], ask }).willingness ?? -1;

describe('a romantic ask is not this mechanism', () => {
  it('returns null however close they are and however willing she is', () => {
    for (const state of [stranger, friend, partner]) {
      for (const who of Object.keys(TEMPERAMENTS)) {
        expect(
          deference({ state, temperament: TEMPERAMENTS[who], ask: 'romantic' })
            .willingness,
        ).toBeNull();
      }
    }
  });

  it('says nothing about it in the prompt either', () => {
    const result = deference({
      state: partner,
      temperament: TEMPERAMENTS.Ember,
      ask: 'romantic',
    });
    expect(describeDeference(result, TEMPERAMENTS.Ember)).toEqual([]);
  });

  it('is silent when nothing was asked', () => {
    expect(
      deference({
        state: partner,
        temperament: TEMPERAMENTS.Ember,
        ask: 'none',
      }).willingness,
    ).toBeNull();
  });
});

describe('standing', () => {
  it('gives a stranger almost nothing', () => {
    expect(standingOf(stranger)).toBeLessThan(0.15);
  });

  it('wants closeness and trust together', () => {
    const closeButWary = { ...base, closeness: 85, trustScore: 0.3 };
    const trustedStranger = { ...base, closeness: 0, trustScore: 0.95 };

    expect(standingOf(closeButWary)).toBeLessThan(standingOf(partner));
    expect(standingOf(trustedStranger)).toBeLessThan(standingOf(partner));
  });
});

describe('who is asking', () => {
  it('is the difference between a person and a service', () => {
    for (const who of ['Ember', 'Sap', 'Maze', 'Andrea']) {
      expect(want(partner, who, 'real')).toBeGreaterThan(
        want(stranger, who, 'real') * 2,
      );
    }
  });

  it('matters more the bigger the ask', () => {
    const trivialGap =
      want(partner, 'Ember', 'trivial') / want(stranger, 'Ember', 'trivial');
    const costlyGap =
      want(partner, 'Ember', 'costly') / want(stranger, 'Ember', 'costly');

    expect(costlyGap).toBeGreaterThan(trivialGap * 2);
  });

  it('leaves something on the table for a stranger asking for nothing much', () => {
    expect(want(stranger, 'Ember', 'trivial')).toBeGreaterThan(0.15);
  });

  it('leaves a stranger nothing for something expensive', () => {
    expect(want(stranger, 'Andrea', 'costly')).toBeLessThan(0.1);
  });
});

describe('who she is', () => {
  it('orders the roster the way it is authored, at every standing', () => {
    for (const state of [stranger, friend, partner]) {
      expect(want(state, 'Ember', 'real')).toBeGreaterThan(
        want(state, 'Sap', 'real'),
      );
      expect(want(state, 'Sap', 'real')).toBeGreaterThan(
        want(state, 'Maze', 'real'),
      );
      expect(want(state, 'Maze', 'real')).toBeGreaterThan(
        want(state, 'Andrea', 'real'),
      );
    }
  });

  it('lets somebody who defers to nobody still do a small kindness', () => {
    expect(want(partner, 'Andrea', 'trivial')).toBeGreaterThan(
      want(partner, 'Andrea', 'costly') * 2,
    );
  });

  it('treats being told as its own objection, separately from the size', () => {
    const bossy = { ...TEMPERAMENTS.Ember, dominance: 0.9 };
    const not = { ...TEMPERAMENTS.Ember, dominance: 0.1 };

    const trivialGap =
      (deference({ state: partner, temperament: not, ask: 'trivial' })
        .willingness ?? 0) -
      (deference({ state: partner, temperament: bossy, ask: 'trivial' })
        .willingness ?? 0);
    const costlyGap =
      (deference({ state: partner, temperament: not, ask: 'costly' })
        .willingness ?? 0) -
      (deference({ state: partner, temperament: bossy, ask: 'costly' })
        .willingness ?? 0);

    expect(costlyGap).toBeGreaterThan(trivialGap);
  });

  it('will not fetch anything for somebody it has closed up against', () => {
    const closed = { ...partner, guard: 100 };
    expect(want(closed, 'Ember', 'real')).toBeLessThan(
      want(partner, 'Ember', 'real'),
    );
  });
});

describe('what she is told about it', () => {
  it('tells somebody who leads that being told is the objection', () => {
    const result = deference({
      state: partner,
      temperament: TEMPERAMENTS.Andrea,
      ask: 'real',
    });
    expect(describeDeference(result, TEMPERAMENTS.Andrea).join(' ')).toContain(
      'not somebody who gets told',
    );
  });

  it('does not say that to somebody who does not lead', () => {
    const result = deference({
      state: partner,
      temperament: TEMPERAMENTS.Sap,
      ask: 'real',
    });
    expect(describeDeference(result, TEMPERAMENTS.Sap).join(' ')).not.toContain(
      'not somebody who gets told',
    );
  });

  it('names the standing when there is barely any', () => {
    const result = deference({
      state: stranger,
      temperament: TEMPERAMENTS.Ember,
      ask: 'real',
    });
    expect(describeDeference(result, TEMPERAMENTS.Ember).join(' ')).toContain(
      'has earned anything from you yet',
    );
  });

  it('never tells her she has to', () => {
    for (const state of [stranger, friend, partner]) {
      for (const who of Object.keys(TEMPERAMENTS)) {
        for (const ask of ['trivial', 'real', 'costly'] as const) {
          const said = describeDeference(
            deference({ state, temperament: TEMPERAMENTS[who], ask }),
            TEMPERAMENTS[who],
          ).join(' ');
          expect(said).not.toMatch(/you must|you have to|you should do it/i);
        }
      }
    }
  });
});

describe('the romantic gate has two locks', () => {
  it('refuses on the wanting, whatever the label says', () => {
    expect(
      deference({
        state: partner,
        temperament: TEMPERAMENTS.Ember,
        ask: 'real',
        desire: 60,
      }).willingness,
    ).toBeNull();
  });

  it('still answers an ordinary favour with a little warmth in it', () => {
    expect(
      deference({
        state: partner,
        temperament: TEMPERAMENTS.Ember,
        ask: 'real',
        desire: 10,
      }).willingness,
    ).not.toBeNull();
  });

  it('keeps both locks on the drift as well as the willingness', () => {
    expect(pressureFrom('request', 'real', 0.9, 1, 60)).toEqual(NO_PRESSURE);
    expect(pressureFrom('request', 'real', 0.9, 1, 0)).not.toEqual(NO_PRESSURE);
  });
});

describe('dominance shapes the manner, not the decision', () => {
  const willing = {
    state: {
      closeness: 90,
      trustScore: 0.95,
      guard: 20,
      deferenceDrift: 0,
      dominanceDrift: 0,
    },
    temperament: { deference: 0.9, dominance: 0.9 },
  } as never as Parameters<typeof deference>[0];

  it('never tells a willing companion that being asked is a reason to refuse', () => {
    const result = deference({ ...willing, ask: 'trivial', desire: 0 });
    expect(result.willingness).toBeGreaterThanOrEqual(0.6);

    const lines = describeDeference(
      result,
      { dominance: 0.9 } as never,
      0.9,
    ).join(' ');

    expect(lines).toMatch(/going to do it/);
    expect(lines).not.toMatch(/its own reason to say no/);
  });

  it('keeps the objection when she is not inclined', () => {
    const lines = describeDeference(
      { willingness: 0.2, standing: 0.8 },
      { dominance: 0.9 } as never,
      0.9,
    ).join(' ');

    expect(lines).toMatch(/not inclined/);
    expect(lines).toMatch(/its own reason to say no/);
  });

  it('still marks that agreeing is not falling into line', () => {
    const lines = describeDeference(
      { willingness: 0.8, standing: 0.9 },
      { dominance: 0.9 } as never,
      0.9,
    ).join(' ');

    expect(lines).toMatch(/on your own terms|not somebody who gets told/);
  });
});

describe('what each size of ask can reach at best', () => {
  const best = (ask: 'trivial' | 'real' | 'costly') =>
    deference({
      state: {
        closeness: 100,
        trustScore: 1,
        guard: 0,
        deferenceDrift: 0,
        dominanceDrift: 0,
      },
      temperament: { deference: 1, dominance: 0 },
      ask,
      desire: 0,
    } as never as Parameters<typeof deference>[0]).willingness ?? 0;

  it('reaches the willing band for a trivial and a real ask', () => {
    expect(best('trivial')).toBeGreaterThanOrEqual(0.6);
    expect(best('real')).toBeGreaterThanOrEqual(0.6);
  });

  it('cannot reach it for a costly one, which is undecided rather than chosen', () => {
    expect(best('costly')).toBeLessThan(0.6);
    expect(best('costly')).toBeCloseTo(0.506, 2);
  });
});
