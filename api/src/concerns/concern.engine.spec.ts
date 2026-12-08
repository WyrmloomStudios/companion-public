import { ConcernEvent, feelAbout } from './concern.engine';
import {
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  initialState,
} from '../emotion/emotion.engine';
import { TEMPERAMENTS } from '../emotion/temperament';

const config = DEFAULT_EMOTION_CONFIG;
const her = TEMPERAMENTS.Ember;

const settled = (): EmotionState => initialState(config);

const event = (over: Partial<ConcernEvent> = {}): ConcernEvent => ({
  kind: 'setback',
  weight: 8,
  ...over,
});

const now = 0;

describe('what it must never touch', () => {
  it('leaves the relationship alone, however her week is going', () => {
    const before = settled();

    for (const kind of [
      'failed',
      'achieved',
      'blocked',
      'promise_kept',
    ] as const) {
      const after = feelAbout(before, event({ kind }), config, her, now);

      expect(after.warmth).toBe(before.warmth);
      expect(after.trustScore).toBe(before.trustScore);
      expect(after.closeness).toBe(before.closeness);
      expect(after.guard).toBe(before.guard);
    }
  });
});

describe('a setback', () => {
  it('costs her something', () => {
    const before = settled();
    const after = feelAbout(
      before,
      event({ kind: 'setback' }),
      config,
      her,
      now,
    );

    expect(after.valence).toBeLessThan(before.valence);
    expect(after.frustration).toBeGreaterThan(before.frustration);
    expect(after.playfulness).toBeLessThan(before.playfulness);
  });

  it('costs more when it mattered more', () => {
    const before = settled();
    const small = feelAbout(before, event({ weight: 2 }), config, her, now);
    const huge = feelAbout(before, event({ weight: 10 }), config, her, now);

    expect(huge.valence).toBeLessThan(small.valence);
  });

  it('lands harder on somebody it lands harder on', () => {
    const before = settled();
    const andrea = feelAbout(before, event(), config, TEMPERAMENTS.Andrea, now);
    const sap = feelAbout(before, event(), config, TEMPERAMENTS.Sap, now);

    expect(andrea.valence).toBeLessThan(sap.valence);
  });

  it('but temperament does not double as an enjoyment dial', () => {
    const before = settled();
    const win = event({ kind: 'achieved' });

    expect(
      feelAbout(before, win, config, TEMPERAMENTS.Andrea, now).valence,
    ).toBe(feelAbout(before, win, config, TEMPERAMENTS.Sap, now).valence);
  });
});

describe('good news', () => {
  it('lifts her', () => {
    const before = settled();
    const after = feelAbout(
      before,
      event({ kind: 'achieved' }),
      config,
      her,
      now,
    );

    expect(after.valence).toBeGreaterThan(before.valence);
    expect(after.energy).toBeGreaterThan(before.energy);
    expect(after.playfulness).toBeGreaterThan(before.playfulness);
  });

  it('and getting unstuck is mostly relief', () => {
    const before = { ...settled(), frustration: 60 };
    const after = feelAbout(
      before,
      event({ kind: 'unblocked' }),
      config,
      her,
      now,
    );

    expect(before.frustration - after.frustration).toBeGreaterThan(
      after.valence - before.valence,
    );
  });
});

describe('a deadline coming up', () => {
  it('charges her without deciding how she feels about it', () => {
    const before = settled();
    const after = feelAbout(
      before,
      event({ kind: 'deadline_near' }),
      config,
      her,
      now,
    );

    expect(after.intensity).toBeGreaterThan(before.intensity);
    expect(after.valence).toBe(before.valence);
  });
});

describe('time', () => {
  it('relaxes before it applies, so a backlog cannot stack', () => {
    const upset: EmotionState = { ...settled(), valence: 20, frustration: 80 };
    const week = 7 * 24 * 60 * 60 * 1000;

    const after = feelAbout(upset, event({ weight: 1 }), config, her, week);

    expect(after.frustration).toBeLessThan(upset.frustration);
    expect(after.valence).toBeGreaterThan(upset.valence);
  });

  it('does not pin her however many times it goes wrong', () => {
    let state = settled();
    for (let i = 0; i < 10; i += 1) {
      state = feelAbout(
        state,
        event({ kind: 'failed', weight: 10 }),
        config,
        her,
        now,
      );
    }

    expect(state.valence).toBeGreaterThan(0);
    expect(state.frustration).toBeLessThan(100);
  });
});
