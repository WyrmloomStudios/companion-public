import capture from '../../sim/fixtures/modernbert-calibration.json';
import { analyzeScores, EMOTION_KEYS, EmotionScores } from './sentiment.math';
import { deriveSignals, needsAppraisal } from '../emotion/emotion.signals';

const classify = (text: string) => {
  const row = capture.cases.find((one) => one.text === text);
  if (!row) throw new Error(`Missing calibration fixture: ${text}`);
  return analyzeScores(row.raw, text, []);
};
const synthetic = (scores: Partial<EmotionScores>) =>
  analyzeScores(
    EMOTION_KEYS.map((label) => ({ label, score: scores[label] ?? 0 })),
    'message',
    [],
  );

describe('captured ModernBERT calibration', () => {
  it.each([
    'I bought groceries and got home at six.',
    'The package arrived this morning.',
    'I had rice for lunch.',
  ])('keeps weak positive noise neutral: %s', (text) => {
    expect(classify(text).dominant).toBe('neutral');
  });

  it('keeps genuine positive emotion even alongside a strong neutral score', () => {
    expect(synthetic({ neutral: 0.9, admiration: 0.7 }).dominant).toBe(
      'friendly',
    );
    expect(synthetic({ neutral: 0.9, love: 0.8 }).dominant).toBe('loving');
    expect(classify('You are wonderful and I am glad we met.').dominant).toBe(
      'friendly',
    );
  });

  it('does not add many weak positives into a confident friendly label', () => {
    expect(
      synthetic({
        joy: 0.1,
        admiration: 0.1,
        caring: 0.1,
        optimism: 0.1,
        approval: 0.1,
        relief: 0.1,
      }).dominant,
    ).toBe('neutral');
  });

  it('lets stronger annoyance outrank anger without hiding either signal', () => {
    const result = classify(
      'You keep ignoring what I say, and it is really frustrating.',
    );
    expect(result.labels).toEqual(
      expect.arrayContaining(['angry', 'frustrated']),
    );
    expect(result.dominant).toBe('frustrated');
    expect(classify('You are being cruel. Stop insulting me.').dominant).toBe(
      'angry',
    );
  });

  it('preserves both sides of mixed feelings', () => {
    const result = classify(
      'I am excited about the new job and terrified I will mess it up.',
    );
    expect(result.labels).toEqual(
      expect.arrayContaining(['excited', 'anxious']),
    );
    const signals = deriveSignals(
      result,
      'I am excited about the new job and terrified I will mess it up.',
    );
    expect(signals.distress).toBeGreaterThan(20);
    expect(signals.levity).toBeGreaterThan(20);
  });

  it.each(
    capture.cases.filter((row) =>
      [
        'neutral',
        'affection',
        'gratitude',
        'frustration',
        'third-party-anger',
      ].includes(row.category),
    ),
  )('keeps appraisal admission appropriate for $text', (row) => {
    const signals = deriveSignals(
      analyzeScores(row.raw, row.text, []),
      row.text,
    );
    expect(needsAppraisal(signals)).toBe(row.category !== 'neutral');
  });
});
