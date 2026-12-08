import { COMPANION_OPINIONS, Opinions } from './companion-opinions';

const ROSTER = [
  'Sap',
  'Ember',
  'Andrea',
  'Maze',
  'Nour',
  'Theo',
  'Blue',
  'Akiko',
  'Brielle',
  'Mika',
  'Dani',
  'Solène',
  'Paloma',
  'Hannah',
  'Margo',
  'Imogen',
];

const SPEAKS_OF_OTHERS = ['Dawn'];

const THIRD_PERSON = /\b(she|her|hers|herself)\b/i;

function every(pick: (o: Opinions) => string[]): [string, string][] {
  return ROSTER.flatMap((name) =>
    pick(COMPANION_OPINIONS[name]).map(
      (line) => [name, line] as [string, string],
    ),
  );
}

describe('authored opinions', () => {
  it('covers the whole roster', () => {
    for (const name of ROSTER) {
      expect(COMPANION_OPINIONS[name]).toBeDefined();
    }
  });

  it('leaves nobody in the file unaccounted for', () => {
    const accounted = new Set([...ROSTER, ...SPEAKS_OF_OTHERS]);
    const unaccounted = Object.keys(COMPANION_OPINIONS).filter(
      (name) => !accounted.has(name),
    );

    expect(unaccounted).toEqual([]);
  });

  it('gives every companion all four fields, none of them empty', () => {
    for (const name of ROSTER) {
      const o = COMPANION_OPINIONS[name];
      expect(o.leanings.length).toBeGreaterThan(0);
      expect(o.positions.length).toBeGreaterThan(0);
      expect(o.blindSpots.length).toBeGreaterThan(0);
      expect(o.indifferent.length).toBeGreaterThan(0);
    }
  });

  it('carries enough leanings to generalise from', () => {
    for (const name of ROSTER) {
      expect(COMPANION_OPINIONS[name].leanings.length).toBeGreaterThanOrEqual(
        4,
      );
    }
  });

  it('is written in the second person, everywhere it describes her', () => {
    for (const [name, line] of every((o) => [...o.leanings, ...o.blindSpots])) {
      expect(`${name}: ${line}`).not.toMatch(THIRD_PERSON);
    }
  });

  it('does not let a companion narrate her own blind spot', () => {
    for (const [name, line] of every((o) => o.blindSpots)) {
      expect(`${name}: ${line}`).not.toMatch(/\bI know\b|\badmittedly\b/i);
    }
  });

  it('keeps the indifferent list to bare topics', () => {
    for (const [name, line] of every((o) => o.indifferent)) {
      expect(`${name}: ${line}`).not.toMatch(/[.!?]$/);
      expect(line.split(' ').length).toBeLessThanOrEqual(8);
    }
  });

  it('gives each companion her own opinions and not a shared set', () => {
    const positions = ROSTER.map((n) =>
      COMPANION_OPINIONS[n].positions.join('|'),
    );
    expect(new Set(positions).size).toBe(ROSTER.length);
  });

  it('uses no em dashes', () => {
    for (const [name, line] of every((o) => [
      ...o.leanings,
      ...o.positions,
      ...o.blindSpots,
      ...o.indifferent,
    ])) {
      expect(`${name}: ${line}`).not.toContain('—');
    }
  });
});
