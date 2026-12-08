import { EmotionSignals } from './emotion.signals';
import {
  ageEchoes,
  BidEcho,
  ECHO_HALF_LIFE_MS,
  echoCount,
  habituate,
  MAX_ECHOES,
  recordEcho,
  satiationRate,
} from './habituation';
import { TEMPERAMENTS } from './temperament';

const MINUTE = 60 * 1000;

function signals(over: Partial<EmotionSignals> = {}): EmotionSignals {
  return {
    hostility: 0,
    distress: 0,
    contrition: 0,
    affection: 0,
    levity: 0,
    desire: 0,
    engagement: 50,
    directedAsk: 0,
    grievance: 0,
    disclosure: 0,
    observed: true,
    ...over,
  };
}

function said(n: number, bid: BidEcho['bid'] = 'affection'): BidEcho[] {
  return Array.from({ length: n }, () => ({ bid, age: 0 }));
}

const ember = TEMPERAMENTS.Ember;
const andrea = TEMPERAMENTS.Andrea;

describe('habituation', () => {
  describe('echoCount', () => {
    it('does not count a bid that has not been made', () => {
      expect(echoCount(said(3, 'affection'), 'apology')).toBe(0);
    });

    it('counts what is fresh in full and what is old not at all', () => {
      expect(echoCount([{ bid: 'affection', age: 0 }], 'affection')).toBe(1);
      expect(
        echoCount([{ bid: 'affection', age: ECHO_HALF_LIFE_MS }], 'affection'),
      ).toBeCloseTo(0.5, 6);
      expect(
        echoCount(
          [{ bid: 'affection', age: ECHO_HALF_LIFE_MS * 10 }],
          'affection',
        ),
      ).toBeLessThan(0.01);
    });
  });

  describe('habituate', () => {
    it('leaves the first time alone', () => {
      const heard = signals({ affection: 80 });
      const result = habituate(heard, [], 'affection', 'unclear', ember, 25);

      expect(result.signals).toBe(heard);
      expect(result.damp).toBe(1);
      expect(result.hollow).toBe(0);
    });

    it('hears the same thing as less each time it is repeated', () => {
      const heard = signals({ affection: 80 });
      const at = (n: number) =>
        habituate(heard, said(n), 'affection', 'unclear', ember, 25).signals
          .affection;

      expect(at(1)).toBeLessThan(80);
      expect(at(5)).toBeLessThan(at(1));
      expect(at(10)).toBeLessThan(at(5));

      expect(at(10)).toBeGreaterThan(0);
    });

    it('damps only the channel the bid arrived on', () => {
      const heard = signals({ affection: 80, distress: 60, levity: 40 });
      const result = habituate(
        heard,
        said(6),
        'affection',
        'unclear',
        ember,
        25,
      );

      expect(result.signals.affection).toBeLessThan(80);
      expect(result.signals.distress).toBe(60);
      expect(result.signals.levity).toBe(40);
      expect(result.signals.engagement).toBe(50);
    });

    it('starts again once enough time has gone by', () => {
      const heard = signals({ affection: 80 });
      const stale: BidEcho[] = Array.from({ length: 8 }, () => ({
        bid: 'affection' as const,
        age: ECHO_HALF_LIFE_MS * 12,
      }));

      expect(
        habituate(heard, said(8), 'affection', 'unclear', ember, 25).signals
          .affection,
      ).toBeLessThan(50);
      expect(
        habituate(heard, stale, 'affection', 'unclear', ember, 25).signals
          .affection,
      ).toBeCloseTo(80, 0);
    });

    it('never habituates hostility, however much of it there is', () => {
      const heard = signals({ hostility: 90 });
      const result = habituate(
        heard,
        said(12, 'attack'),
        'attack',
        'unclear',
        ember,
        25,
      );

      expect(result.signals.hostility).toBe(90);
      expect(result.damp).toBe(1);
      expect(result.hollow).toBe(0);
    });

    it('never habituates someone asking for support', () => {
      const heard = signals({ distress: 85 });
      const result = habituate(
        heard,
        said(12, 'support_seeking'),
        'support_seeking',
        'unclear',
        ember,
        25,
      );

      expect(result.signals.distress).toBe(85);
      expect(result.damp).toBe(1);
    });

    it('does nothing at all when nothing appraised the turn', () => {
      const heard = signals({ affection: 80 });
      const result = habituate(heard, said(10), 'none', 'unclear', ember, 25);

      expect(result.signals).toBe(heard);
      expect(result.damp).toBe(1);
    });
  });

  describe('hollow', () => {
    const heard = signals({ affection: 80 });
    const hollowAt = (n: number, closeness = 25) =>
      habituate(heard, said(n), 'affection', 'unclear', andrea, closeness)
        .hollow;

    it('is nothing at ordinary enthusiasm', () => {
      expect(hollowAt(1)).toBe(0);
      expect(hollowAt(3)).toBe(0);
    });

    it('grows once the repetition is a pattern rather than a feeling', () => {
      expect(hollowAt(6)).toBeGreaterThan(0);
      expect(hollowAt(10)).toBeGreaterThan(hollowAt(6));
    });

    it('is softened by closeness and never removed by it', () => {
      expect(hollowAt(10, 90)).toBeLessThan(hollowAt(10, 0));
      expect(hollowAt(10, 100)).toBeGreaterThan(0);
    });

    it('is not earned by repair or by ordinary gratitude alone', () => {
      const apology = habituate(
        signals({ contrition: 70 }),
        said(10, 'apology'),
        'apology',
        'unclear',
        andrea,
        25,
      );

      expect(apology.signals.contrition).toBeLessThan(70);
      expect(apology.hollow).toBe(0);
    });
  });

  describe('grating', () => {
    const heard = signals({ affection: 80 });
    const at = (
      n: number,
      uptake: 'answers' | 'ignores' | 'opening' | 'unclear' = 'unclear',
      who = andrea,
    ) => habituate(heard, said(n), 'affection', uptake, who, 25);

    it('is nothing at ordinary enthusiasm, answered or not', () => {
      expect(at(1, 'ignores').grating).toBe(0);
      expect(at(2, 'ignores').grating).toBe(0);
      expect(at(3).grating).toBe(0);
    });

    it('makes being talked over land sooner and harder than being repeated at', () => {
      const wearing = at(5).grating;
      const aggravating = at(5, 'ignores').grating;

      expect(wearing).toBeGreaterThan(0);
      expect(aggravating).toBeGreaterThan(wearing * 3);
    });

    it('is not earned by a message that engaged with her', () => {
      expect(at(5, 'answers').grating).toBe(at(5, 'unclear').grating);
    });

    it('irritates the combative and unsettles the wary, differently', () => {
      const maze = at(8, 'ignores', TEMPERAMENTS.Maze);
      const patient = at(8, 'ignores', ember);

      expect(maze.grating).toBeGreaterThan(patient.grating * 2);

      expect(patient.grating).toBeGreaterThan(0);
    });

    it('is not softened by closeness the way unease is', () => {
      const near = habituate(
        heard,
        said(9),
        'affection',
        'ignores',
        andrea,
        95,
      );
      const far = habituate(heard, said(9), 'affection', 'ignores', andrea, 0);

      expect(near.hollow).toBeLessThan(far.hollow);
      expect(near.grating).toBeCloseTo(far.grating, 6);
    });
  });

  describe('satiationRate', () => {
    it('separates the roster', () => {
      const patient = satiationRate(ember, 'affection');
      const restless = satiationRate(andrea, 'affection');

      expect(restless).toBeGreaterThan(patient * 2);
    });

    it('is always positive, whatever a companion is authored as', () => {
      const extreme = {
        ...ember,
        affectionSensitivity: 3,
        boredomIntolerance: 0,
      };
      expect(satiationRate(extreme, 'affection')).toBeGreaterThan(0);
    });
  });

  describe('ageEchoes', () => {
    it('moves everything forward by the gap', () => {
      const aged = ageEchoes([{ bid: 'affection', age: MINUTE }], 5 * MINUTE);
      expect(aged[0].age).toBe(6 * MINUTE);
    });

    it('forgets what is never coming back', () => {
      const ancient: BidEcho[] = [
        { bid: 'affection', age: ECHO_HALF_LIFE_MS * 4 },
      ];
      expect(ageEchoes(ancient, MINUTE)).toHaveLength(0);
    });

    it('treats a negative gap as no time passing', () => {
      const aged = ageEchoes([{ bid: 'affection', age: MINUTE }], -999999);
      expect(aged[0].age).toBe(MINUTE);
    });
  });

  describe('recordEcho', () => {
    it('remembers a bid that habituates', () => {
      expect(recordEcho([], 'affection')).toEqual([
        { bid: 'affection', age: 0 },
      ]);
    });

    it('does not remember one that cannot', () => {
      expect(recordEcho([], 'attack')).toEqual([]);
      expect(recordEcho([], 'none')).toEqual([]);
    });

    it('drops the oldest rather than growing without bound', () => {
      let echoes: BidEcho[] = [];
      for (let i = 0; i < MAX_ECHOES + 20; i += 1) {
        echoes = recordEcho(echoes, 'affection');
      }
      expect(echoes).toHaveLength(MAX_ECHOES);
    });
  });
});
