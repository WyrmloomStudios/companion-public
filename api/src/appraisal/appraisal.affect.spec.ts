import capture from '../../sim/fixtures/modernbert-calibration.json';
import {
  analyzeScores,
  EMOTION_KEYS,
  neutralResult,
} from '../sentiment/sentiment.math';
import { deriveSignals } from '../emotion/emotion.signals';
import {
  applyTurn,
  initialState,
  DEFAULT_EMOTION_CONFIG,
} from '../emotion/emotion.engine';
import { temperamentFor } from '../emotion/temperament';
import { Appraisal, attributionFrom, unappraised } from './appraisal.types';
import { parseAppraisal } from './appraisal.prompt';
import { interpretAffect } from './appraisal.affect';

const text = 'Wonderful. You forgot my birthday again.';
const row = capture.cases.find((one) => one.text === text)!;
const literal = analyzeScores(row.raw, text, []);
const sarcastic: Appraisal = {
  ...unappraised('llm'),
  target: 'companion',
  confidence: 0.9,
  affect: { positive: 'sarcastic', confidence: 0.95, evidence: 'Wonderful' },
};

describe('contextual affect parsing', () => {
  it('reads affect independently of an uncertain target', () => {
    expect(
      parseAppraisal(
        JSON.stringify({ ...sarcastic, target: 'unknown', confidence: 0 }),
      ).affect,
    ).toEqual(sarcastic.affect);
  });
  it.each([
    undefined,
    null,
    { positive: 'sarcastic', confidence: true, evidence: 'Wonderful' },
    { positive: 'sarcastic', confidence: 100, evidence: 'Wonderful' },
    { positive: 'sarcastic', confidence: -1, evidence: 'Wonderful' },
    { positive: 'invented', confidence: 1, evidence: 'Wonderful' },
    { positive: 'sarcastic', confidence: 1 },
  ])(
    'does not authorize correction from malformed or absent affect: %p',
    (affect) => {
      const parsed = parseAppraisal(JSON.stringify({ ...sarcastic, affect }));
      expect(parsed.source).toBe('llm');
      expect(parsed.affect).toBeUndefined();
      expect(interpretAffect(literal, parsed, text)).toBe(literal);
    },
  );
});

describe('nonliteral praise', () => {
  it('preserves raw scores while withholding praise from signals, drift, and the emotion profile', () => {
    const original = {
      ...literal,
      drift: { direction: 'warming' as const, magnitude: 50 },
    };
    const corrected = interpretAffect(original, sarcastic, text);
    expect(corrected.rawScores).toBe(literal.rawScores);
    expect(corrected.rawScores.admiration).toBeGreaterThan(0.5);
    expect(corrected.effectiveScores?.admiration).toBe(0);
    const signals = deriveSignals(corrected, text);
    expect(signals.affection).toBe(0);
    expect(signals.levity).toBe(0);
    expect(signals.hostility).toBe(deriveSignals(literal, text).hostility);
    expect(signals.distress).toBe(deriveSignals(literal, text).distress);
    expect(corrected.drift.direction).toBe('stable');
    const config = DEFAULT_EMOTION_CONFIG;
    const before = initialState(config);
    const result = applyTurn(before, {
      config,
      temperament: temperamentFor('Blue', config),
      elapsedMs: 0,
      sentiment: corrected,
      signals,
      attribution: attributionFrom(sarcastic),
    });
    expect(result.trace.driftApplied).toBeNull();
    expect(result.next.userEmotionProfile.admiration).toBe(0);
    expect(result.next.trustScore).toBeGreaterThanOrEqual(before.trustScore);
    expect(result.next.warmth - before.warmth).toBeLessThan(1);
  });

  it.each(['genuine', 'mixed', 'unclear'] as const)(
    'preserves %s positivity unchanged',
    (positive) => {
      expect(
        interpretAffect(
          literal,
          {
            ...sarcastic,
            affect: { positive, confidence: 1, evidence: 'Wonderful' },
          },
          text,
        ),
      ).toBe(literal);
    },
  );
  it.each(['skipped', 'failed', 'unavailable', 'heuristic'] as const)(
    'does not correct an untrusted or missing reading: %s',
    (source) => {
      expect(interpretAffect(literal, { ...sarcastic, source }, text)).toBe(
        literal,
      );
    },
  );
  it.each([0, 0.79, NaN, 1.1])(
    'requires valid high confidence: %p',
    (confidence) => {
      expect(
        interpretAffect(
          literal,
          { ...sarcastic, affect: { ...sarcastic.affect!, confidence } },
          text,
        ),
      ).toBe(literal);
    },
  );
  it.each(['', 'a phrase from some other turn'])(
    'requires a quote from this message: %p',
    (evidence) => {
      expect(
        interpretAffect(
          literal,
          { ...sarcastic, affect: { ...sarcastic.affect!, evidence } },
          text,
        ),
      ).toBe(literal);
    },
  );
  it.each(['Wonderful... again.', 'Wonderful … You forgot', '  Wonderful.  '])(
    'accepts an elided quote whose every fragment is from this message: %p',
    (evidence) => {
      expect(
        interpretAffect(
          literal,
          { ...sarcastic, affect: { ...sarcastic.affect!, evidence } },
          text,
        ).effectiveScores?.admiration,
      ).toBe(0);
    },
  );
  it.each(['Wonderful... thanks so much', '...', '. ... ,'])(
    'refuses an elided quote with any fragment from elsewhere, or none: %p',
    (evidence) => {
      expect(
        interpretAffect(
          literal,
          { ...sarcastic, affect: { ...sarcastic.affect!, evidence } },
          text,
        ),
      ).toBe(literal);
    },
  );
  it('does not invent measured affect during classifier failure', () => {
    const fallback = neutralResult();
    expect(interpretAffect(fallback, sarcastic, text)).toBe(fallback);
  });
  it('preserves mixed affection and frustration, even with irony elsewhere', () => {
    const mixedText =
      'Great, another delay, but I really appreciate your help.';
    const scores = analyzeScores(
      EMOTION_KEYS.map((label) => ({
        label,
        score: label === 'gratitude' ? 0.9 : label === 'annoyance' ? 0.7 : 0,
      })),
      mixedText,
      [],
    );
    const corrected = interpretAffect(
      scores,
      {
        ...sarcastic,
        affect: {
          positive: 'mixed',
          confidence: 1,
          evidence: 'appreciate your help',
        },
      },
      mixedText,
    );
    expect(corrected).toBe(scores);
    const signals = deriveSignals(corrected, mixedText);
    expect(signals.affection).toBeGreaterThan(50);
    expect(signals.hostility).toBeGreaterThan(40);
  });
});
