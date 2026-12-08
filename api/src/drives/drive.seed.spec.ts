import { seedDrives, SeedInput } from './drive.seed';

const plain: SeedInput = {
  temperament: {
    affectionSensitivity: 0.5,
    empathy: 0.5,
    threatSensitivity: 0.3,
    boredomIntolerance: 0.3,
  },
};

const of = (seeds: ReturnType<typeof seedDrives>, kind: string) =>
  seeds.find((s) => s.kind === kind)!.strength;

describe('where the drives start', () => {
  it('seeds every kind, inside the range', () => {
    const seeds = seedDrives(plain);
    expect(seeds.map((s) => s.kind).sort()).toEqual(
      ['be_theirs', 'be_wanted', 'be_with', 'have_them'].sort(),
    );
    for (const s of seeds) {
      expect(s.strength).toBeGreaterThanOrEqual(0);
      expect(s.strength).toBeLessThanOrEqual(100);
    }
  });

  it('somebody who cannot sit with nothing wants company more', () => {
    const restless = seedDrives({
      ...plain,
      temperament: { ...plain.temperament, boredomIntolerance: 0.9 },
    });
    expect(of(restless, 'be_with')).toBeGreaterThan(
      of(seedDrives(plain), 'be_with'),
    );
  });
});
