import { TEMPERAMENTS } from '../emotion/temperament';
import { glanced, glanceRate, GlanceInput } from './glance';

const MINUTE = 60 * 1000;

function input(over: Partial<GlanceInput> = {}): GlanceInput {
  return {
    resting: false,
    waitingMs: 0,
    temperament: TEMPERAMENTS.Ember,
    roll: 0,
    ...over,
  };
}

describe('glancing at her phone', () => {
  it('never happens while she is asleep', () => {
    expect(glanceRate(input({ resting: true }))).toBe(0);
    expect(
      glanced(input({ resting: true, waitingMs: 8 * 60 * MINUTE, roll: 0 })),
    ).toBe(false);
  });

  it('is a chance rather than a rule when she is awake', () => {
    expect(glanced(input({ roll: 0.01 }))).toBe(true);
    expect(glanced(input({ roll: 0.99 }))).toBe(false);
  });

  it('gets likelier the longer something has been sitting there', () => {
    const fresh = glanceRate(input({ waitingMs: 0 }));
    const anHour = glanceRate(input({ waitingMs: 60 * MINUTE }));

    expect(anHour).toBeGreaterThan(fresh);
  });

  it('is near certain once it has been waiting a couple of hours', () => {
    expect(glanceRate(input({ waitingMs: 3 * 60 * MINUTE }))).toBeGreaterThan(
      0.9,
    );
  });

  it('separates the restless from the patient', () => {
    const restless = glanceRate(input({ temperament: TEMPERAMENTS.Maze }));
    const patient = glanceRate(input({ temperament: TEMPERAMENTS.Ember }));

    expect(restless).toBeGreaterThan(patient);

    expect(patient).toBeGreaterThan(0);
  });

  it('is bounded, so a rate never runs past certainty', () => {
    expect(
      glanceRate(
        input({ waitingMs: 100 * 60 * MINUTE, temperament: TEMPERAMENTS.Maze }),
      ),
    ).toBeLessThanOrEqual(1);
  });
});
