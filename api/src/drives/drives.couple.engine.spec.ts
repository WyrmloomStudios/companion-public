import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
  passTime,
  relax,
} from '../emotion/emotion.engine';
import { temperamentFor } from '../emotion/temperament';
import { Drive } from './drives';
import {
  AT_BASELINE,
  RestClock,
  RestGates,
  restingFrom,
  RestingOffsets,
} from './drives.couple';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = new Date('2026-10-10T20:00:00Z');
const config = DEFAULT_EMOTION_CONFIG;
const longing: RestingOffsets = {
  valence: -4,
  energy: -2,
  guard: 3,
};
const always: RestClock = () => longing;
const open: RestGates = { distress: 0 };

function company(strength: number, satisfied: number, at: Date): Drive {
  return {
    kind: 'be_with',
    strength,
    satisfied,
    satisfiedAt: at,
    paceMs: null,
    fedAt: null,
    starvedAt: null,
    fed: 0,
    starved: 0,
    why: '',
    saidAt: null,
  };
}

describe('relaxing toward a moved resting point', () => {
  it('comes to rest at baseline plus the offset, and nowhere else', () => {
    const start = { ...initialState(config), valence: 50 };
    const rested = relax(start, config, 365 * DAY, always);
    expect(rested.valence).toBeCloseTo(config.baseline.valence - 4, 5);
    expect(rested.energy).toBeCloseTo(config.baseline.energy - 2, 5);
    expect(rested.guard).toBeCloseTo(config.baseline.guard + 3, 5);

    expect(rested.warmth).toBeCloseTo(config.baseline.warmth, 5);
    expect(rested.frustration).toBeCloseTo(config.baseline.frustration, 5);
  });

  it('is baseline exactly with no offset, as every caller from before', () => {
    const start = { ...initialState(config), valence: 20 };
    expect(relax(start, config, 50 * HOUR)).toEqual(
      relax(start, config, 50 * HOUR, AT_BASELINE),
    );
    expect(relax(start, config, 50 * HOUR, undefined).valence).toBeCloseTo(
      config.baseline.valence,
      3,
    );
  });

  it('lands the same whether a day passes at once or in twenty-four hours', () => {
    const start = { ...initialState(config), valence: 70, guard: 10 };
    let stepped = start;
    for (let i = 0; i < 24; i += 1)
      stepped = relax(stepped, config, HOUR, always);
    const once = relax(start, config, DAY, always);
    expect(stepped.valence).toBeCloseTo(once.valence, 6);
    expect(stepped.guard).toBeCloseTo(once.guard, 6);
    expect(stepped.energy).toBeCloseTo(once.energy, 6);
  });

  it('lands the same whatever the persistence schedule, as satisfaction wears off', () => {
    const drives = [company(90, 100, T0)];
    const start = { ...initialState(config), valence: 50 };
    const once = relax(start, config, 2 * DAY, restingFrom(drives, T0, open));
    const mid = relax(start, config, DAY, restingFrom(drives, T0, open));
    const twice = relax(
      mid,
      config,
      DAY,
      restingFrom(drives, new Date(T0.getTime() + DAY), open),
    );
    expect(twice.valence).toBeCloseTo(once.valence, 3);

    expect(once.valence).toBeLessThan(config.baseline.valence - 2);
    expect(once.valence).toBeGreaterThan(config.baseline.valence - 4);

    const odd = 7 * HOUR + 40 * 60 * 1000;
    const partial = relax(start, config, odd, restingFrom(drives, T0, open));
    const rest = relax(
      partial,
      config,
      2 * DAY - odd,
      restingFrom(drives, new Date(T0.getTime() + odd), open),
    );
    expect(rest.valence).toBeCloseTo(once.valence, 2);
  });

  it('is carried by passTime, with everything else it ages', () => {
    const temperament = temperamentFor(null, config);
    const start = { ...initialState(config), valence: 50 };
    const moved = passTime(start, config, temperament, 48 * HOUR, always);
    const still = passTime(start, config, temperament, 48 * HOUR);
    expect(moved.valence).toBeLessThan(still.valence);
    expect(moved.valence).toBeCloseTo(config.baseline.valence - 4, 1);
    expect(moved.learningAgeMs).toBe(still.learningAgeMs);
  });
});
