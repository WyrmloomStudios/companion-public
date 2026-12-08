import { CONCERN_SEEDS, ConcernSeed, seedsFor } from './concern.seeds';
import { TEMPERAMENTS } from '../emotion/temperament';

const everySeed: [string, ConcernSeed][] = Object.entries(
  CONCERN_SEEDS,
).flatMap(([name, seeds]) =>
  seeds.map((seed): [string, ConcernSeed] => [name, seed]),
);

const textOf = (seed: ConcernSeed): string =>
  [
    seed.description,
    seed.desiredOutcome,
    seed.nextAction,
    seed.obstacle,
    seed.stakes,
  ]
    .filter(Boolean)
    .join(' ');

describe('voice', () => {
  it.each(everySeed)(
    '%s does not describe herself from outside',
    (_name, seed) => {
      expect(seed.description).not.toMatch(/^(she|her)\b/i);
      expect(textOf(seed)).not.toMatch(
        /\b(she|her) (own|goal|plan|job|degree)\b/i,
      );
    },
  );

  it.each(everySeed)('%s speaks as herself somewhere', (_name, seed) => {
    expect(textOf(seed)).toMatch(/\b(I|my|me|we|our|us)\b/);
  });

  it.each(everySeed)('%s never refers to her by name', (name, seed) => {
    expect(textOf(seed).toLowerCase()).not.toContain(name.toLowerCase());
  });
});

describe('who has them', () => {
  it('every seeded name is a companion that exists', () => {
    for (const name of Object.keys(CONCERN_SEEDS)) {
      expect(TEMPERAMENTS[name]).toBeDefined();
    }
  });

  it('gives an unauthored companion nothing rather than filler', () => {
    expect(seedsFor('Nobody')).toEqual([]);
    expect(seedsFor(null)).toEqual([]);
  });
});

describe('shape', () => {
  it.each(everySeed)('%s has a usable weight', (_name, seed) => {
    expect(seed.weight).toBeGreaterThanOrEqual(1);
    expect(seed.weight).toBeLessThanOrEqual(10);
  });

  it('gives each companion something she would not bring up', () => {
    for (const [, seeds] of Object.entries(CONCERN_SEEDS)) {
      expect(seeds.some((s) => s.disclosure !== 'volunteer')).toBe(true);
    }
  });

  it('does not give anybody a tidy, evenly weighted set', () => {
    for (const [, seeds] of Object.entries(CONCERN_SEEDS)) {
      const weights = seeds.map((s) => s.weight);
      expect(Math.max(...weights)).not.toBe(Math.min(...weights));
    }
  });
});
