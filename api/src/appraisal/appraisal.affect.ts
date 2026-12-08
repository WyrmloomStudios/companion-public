import { Appraisal } from './appraisal.types';
import {
  computeAxes,
  deriveLabels,
  EmotionScores,
  pickDominant,
  SentimentResult,
} from '../sentiment/sentiment.math';

const POSITIVE: readonly (keyof EmotionScores)[] = [
  'admiration',
  'amusement',
  'approval',
  'caring',
  'desire',
  'excitement',
  'gratitude',
  'joy',
  'love',
  'optimism',
  'pride',
  'relief',
];

function quotedFrom(evidence: string, text: string): boolean {
  const fragments = evidence
    .split(/\.{3}|…/)
    .map((part) => part.trim())
    .filter((part) => /\p{L}/u.test(part));
  return fragments.length > 0 && fragments.every((part) => text.includes(part));
}

export function interpretAffect(
  sentiment: SentimentResult,
  appraisal: Appraisal,
  text: string,
): SentimentResult {
  const affect = appraisal.affect;
  if (
    sentiment.confidence <= 0 ||
    appraisal.source !== 'llm' ||
    affect?.positive !== 'sarcastic' ||
    !Number.isFinite(affect.confidence) ||
    affect.confidence < 0.8 ||
    affect.confidence > 1 ||
    !quotedFrom(affect.evidence, text)
  )
    return sentiment;

  const effectiveScores = { ...sentiment.rawScores };
  for (const key of POSITIVE) effectiveScores[key] = 0;
  const axes = computeAxes(effectiveScores, text);
  const labels = deriveLabels(effectiveScores, axes);
  return {
    ...sentiment,
    effectiveScores,
    axes,
    labels,
    dominant: pickDominant(labels, effectiveScores),

    drift:
      sentiment.drift.direction === 'warming'
        ? { direction: 'stable', magnitude: 0 }
        : sentiment.drift,
  };
}
