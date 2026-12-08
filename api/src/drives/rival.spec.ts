import { Appraisal, unappraised } from '../appraisal/appraisal.types';
import {
  ageRival,
  nextRivalAge,
  reassuredBy,
  RIVAL_CLEARS_MS,
  RIVAL_FRESH_MS,
  rivalFresh,
  RivalGates,
  rivalWeight,
} from './rival';

const HOUR = 60 * 60 * 1000;

const rival: Appraisal = {
  ...unappraised('llm'),
  target: 'third_party',
  register: 'sincere',
  about: 'partner_or_prospect',
  leaning: 'drawn',
  confidence: 0.8,
  affect: { positive: 'genuine', confidence: 0.7, evidence: 'so nice' },
};

const open: RivalGates = {
  closeness: 50,
  estrangement: 0,
  distress: 0,
  observed: true,
};

describe('how much of a rival a turn brought in', () => {
  it('is the lesser confidence, for the full case', () => {
    expect(rivalWeight(rival, open)).toBe(0.7);
    expect(
      rivalWeight(
        { ...rival, affect: { ...rival.affect!, confidence: 0.95 } },
        open,
      ),
    ).toBe(0.8);
  });

  it.each([
    ['the heuristic path', { source: 'heuristic' as const }],
    ['a skipped appraisal', { source: 'skipped' as const }],
    ['a mention aimed at the companion', { target: 'companion' as const }],
    ['a parent', { about: 'family' as const }],
    ['a friend', { about: 'friend' as const }],
    ['a celebrity or a character', { about: 'other' as const }],
    ['somebody they are not drawn to', { leaning: 'none' as const }],
    ['a joke', { register: 'playful' as const }],
    [
      'irony',
      {
        affect: {
          positive: 'sarcastic' as const,
          confidence: 0.9,
          evidence: 'great',
        },
      },
    ],
    ['no reading of the warmth at all', { affect: undefined }],
    ['a model unsure of the message', { confidence: 0.5 }],
    [
      'a model unsure of the warmth',
      {
        affect: {
          positive: 'genuine' as const,
          confidence: 0.3,
          evidence: 'x',
        },
      },
    ],
  ])('is nothing for %s', (_what, over) => {
    expect(rivalWeight({ ...rival, ...over }, open)).toBe(0);
  });

  it('needs the relationship close enough, nobody estranged or in distress, and a message', () => {
    expect(rivalWeight(rival, { ...open, closeness: 29 })).toBe(0);
    expect(rivalWeight(rival, { ...open, estrangement: 0.3 })).toBe(0);
    expect(rivalWeight(rival, { ...open, distress: 30 })).toBe(0);
    expect(rivalWeight(rival, { ...open, observed: false })).toBe(0);
    expect(rivalWeight(rival, { ...open, distress: 29 })).toBe(0.7);
  });
});

describe('reassurance', () => {
  it('is the user addressing the concern itself, not warmth at the companion', () => {
    const addressed: Appraisal = {
      ...unappraised('llm'),
      target: 'third_party',
      reassurance: 'addresses_rival',
      confidence: 0.8,
    };
    expect(reassuredBy(addressed)).toBe(true);
    expect(reassuredBy({ ...addressed, confidence: 0.4 })).toBe(false);
    expect(reassuredBy({ ...addressed, source: 'heuristic' })).toBe(false);
    const loving: Appraisal = {
      ...unappraised('llm'),
      target: 'companion',
      bid: 'affection',
      register: 'sincere',
      confidence: 0.9,
      affect: { positive: 'genuine', confidence: 0.9, evidence: 'love you' },
    };
    expect(reassuredBy(loving)).toBe(false);
  });
});

describe('the age of a suspicion', () => {
  it('advances, and lets go past three days', () => {
    expect(ageRival(null, HOUR)).toBeNull();
    expect(ageRival(0, HOUR)).toBe(HOUR);
    expect(ageRival(RIVAL_CLEARS_MS - 1, 1)).toBe(RIVAL_CLEARS_MS);
    expect(ageRival(RIVAL_CLEARS_MS, 1)).toBeNull();
    expect(ageRival(5, -1000)).toBe(5);
  });

  it('is the same rival inside a day', () => {
    expect(rivalFresh(null)).toBe(false);
    expect(rivalFresh(0)).toBe(true);
    expect(rivalFresh(RIVAL_FRESH_MS)).toBe(true);
    expect(rivalFresh(RIVAL_FRESH_MS + 1)).toBe(false);
  });

  it('opens once, is not restarted by another mention, and closes on reassurance', () => {
    expect(nextRivalAge(null, true, false)).toBe(0);

    expect(nextRivalAge(5 * HOUR, true, false)).toBe(5 * HOUR);
    expect(nextRivalAge(5 * HOUR, false, true)).toBeNull();
    expect(nextRivalAge(null, false, true)).toBeNull();
    expect(nextRivalAge(5 * HOUR, false, false)).toBe(5 * HOUR);

    expect(nextRivalAge(5 * HOUR, true, true)).toBeNull();
    expect(nextRivalAge(null, true, true)).toBeNull();
  });
});
