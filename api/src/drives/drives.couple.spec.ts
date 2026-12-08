import { Drive, DriveKind, HALF_LIFE_MS } from './drives';
import {
  AT_BASELINE,
  NO_REST,
  REST_MOST,
  RestGates,
  restingFrom,
  restingOffsets,
} from './drives.couple';

const T0 = new Date('2026-10-10T20:00:00Z');

function drive(kind: DriveKind, ache: number): Drive {
  return {
    kind,
    strength: 100,
    satisfied: 100 - ache,
    satisfiedAt: T0,
    paceMs: null,
    fedAt: null,
    starvedAt: null,
    fed: 0,
    starved: 0,
    why: '',
    saidAt: null,
  };
}

const open: RestGates = { distress: 0 };

describe('where the axes come to rest', () => {
  it('is baseline with nothing aching', () => {
    expect(restingOffsets([], T0, open)).toEqual(NO_REST);
    expect(restingOffsets([drive('be_with', 0)], T0, open)).toEqual(NO_REST);
  });

  it('is longing in proportion to wanting their company', () => {
    expect(restingOffsets([drive('be_with', 100)], T0, open)).toEqual({
      valence: REST_MOST.valence,
      energy: REST_MOST.energy,
      guard: 0,
    });
    expect(restingOffsets([drive('be_with', 50)], T0, open).valence).toBe(-2);
  });

  it('is care in proportion to wanting to be wanted', () => {
    expect(restingOffsets([drive('be_wanted', 50)], T0, open).guard).toBe(1.5);
  });

  it('presses on nothing over their distress', () => {
    const all = [drive('be_with', 100), drive('be_wanted', 100)];
    expect(restingOffsets(all, T0, { ...open, distress: 30 })).toEqual(NO_REST);
    expect(restingOffsets(all, T0, { ...open, distress: 29 })).not.toEqual(
      NO_REST,
    );
  });

  it('reads the ache at the moment asked, worn off by then', () => {
    const later = new Date(T0.getTime() + HALF_LIFE_MS.be_with);

    expect(restingOffsets([drive('be_with', 50)], T0, open).valence).toBe(-2);
    expect(restingOffsets([drive('be_with', 50)], later, open).valence).toBe(
      -3,
    );
  });

  it('answers for each moment of an interval, from its start', () => {
    const clock = restingFrom([drive('be_with', 50)], T0, open);
    expect(clock(0).valence).toBe(-2);
    expect(clock(HALF_LIFE_MS.be_with).valence).toBe(-3);

    expect(clock(-HALF_LIFE_MS.be_with).valence).toBe(-2);
    expect(AT_BASELINE(1e9)).toEqual(NO_REST);
  });
});
