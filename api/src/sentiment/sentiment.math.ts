export interface EmotionScores {
  admiration: number;
  amusement: number;
  anger: number;
  annoyance: number;
  approval: number;
  caring: number;
  confusion: number;
  curiosity: number;
  desire: number;
  disappointment: number;
  disapproval: number;
  disgust: number;
  embarrassment: number;
  excitement: number;
  fear: number;
  gratitude: number;
  grief: number;
  joy: number;
  love: number;
  nervousness: number;
  optimism: number;
  pride: number;
  realization: number;
  relief: number;
  remorse: number;
  sadness: number;
  surprise: number;
  neutral: number;
}

export interface EmotionalAxes {
  warmth: number;

  engagement: number;

  playfulness: number;

  frustration: number;

  openness: number;

  valence: number;

  intensity: number;
}

export type DominantMood =
  | 'flirty'
  | 'playful'
  | 'friendly'
  | 'neutral'
  | 'curious'
  | 'vulnerable'
  | 'frustrated'
  | 'angry'
  | 'sad'
  | 'anxious'
  | 'loving'
  | 'excited'
  | 'grateful'
  | 'confused'
  | 'disappointed'
  | 'disgusted';

export interface SentimentResult {
  axes: EmotionalAxes;

  rawScores: EmotionScores;

  effectiveScores?: EmotionScores;

  labels: DominantMood[];

  dominant: DominantMood;

  drift: {
    direction: 'warming' | 'cooling' | 'escalating' | 'calming' | 'stable';
    magnitude: number;
  };

  confidence: number;

  topEmotions: Array<{ label: string; score: number }>;
}

export const EMOTION_KEYS: (keyof EmotionScores)[] = [
  'admiration',
  'amusement',
  'anger',
  'annoyance',
  'approval',
  'caring',
  'confusion',
  'curiosity',
  'desire',
  'disappointment',
  'disapproval',
  'disgust',
  'embarrassment',
  'excitement',
  'fear',
  'gratitude',
  'grief',
  'joy',
  'love',
  'nervousness',
  'optimism',
  'pride',
  'realization',
  'relief',
  'remorse',
  'sadness',
  'surprise',
  'neutral',
];

export function buildScores(
  raw: Array<{ label: string; score: number }>,
): EmotionScores {
  const scores: Record<string, number> = {};
  for (const key of EMOTION_KEYS) scores[key] = 0;
  for (const { label, score } of raw) scores[label] = score;
  return scores as unknown as EmotionScores;
}

export function computeAxes(
  scores: EmotionScores,
  text: string,
): EmotionalAxes {
  const warmthPositive =
    scores.love * 1.0 +
    scores.caring * 0.8 +
    scores.admiration * 0.6 +
    scores.gratitude * 0.7 +
    scores.desire * 0.5 +
    scores.approval * 0.3;
  const warmthNegative =
    scores.anger * 1.0 +
    scores.annoyance * 0.7 +
    scores.disapproval * 0.6 +
    scores.disgust * 0.8;
  const warmth = clamp(50 + (warmthPositive - warmthNegative) * 60);

  const engagementPositive =
    scores.curiosity * 0.9 +
    scores.excitement * 0.8 +
    scores.surprise * 0.6 +
    scores.confusion * 0.4 +
    scores.realization * 0.5;
  const engagementNegative = scores.neutral * 0.8;

  const lengthBonus = Math.min(text.split(/\s+/).length / 30, 1) * 0.15;
  const engagement = clamp(
    50 + (engagementPositive - engagementNegative + lengthBonus) * 55,
  );

  const playfulnessPositive =
    scores.amusement * 1.0 + scores.joy * 0.6 + scores.excitement * 0.5;
  const playfulnessNegative =
    scores.sadness * 0.7 +
    scores.grief * 0.8 +
    scores.fear * 0.5 +
    scores.anger * 0.4;
  const playfulness = clamp(
    50 + (playfulnessPositive - playfulnessNegative) * 60,
  );

  const frustrationPositive =
    scores.anger * 1.0 +
    scores.annoyance * 0.8 +
    scores.disappointment * 0.7 +
    scores.disapproval * 0.6;
  const frustrationNegative =
    scores.joy * 0.5 + scores.amusement * 0.4 + scores.relief * 0.6;
  const frustration = clamp(
    50 + (frustrationPositive - frustrationNegative) * 55,
  );

  const opennessPositive =
    scores.love * 0.5 +
    scores.caring * 0.6 +
    scores.grief * 0.8 +
    scores.sadness * 0.6 +
    scores.nervousness * 0.5 +
    scores.embarrassment * 0.7 +
    scores.remorse * 0.7;
  const opennessNegative = scores.neutral * 0.6;
  const openness = clamp(50 + (opennessPositive - opennessNegative) * 50);

  const valencePositive =
    scores.joy +
    scores.love +
    scores.admiration +
    scores.amusement +
    scores.excitement +
    scores.gratitude +
    scores.optimism +
    scores.pride +
    scores.relief +
    scores.approval +
    scores.caring;
  const valenceNegative =
    scores.anger +
    scores.annoyance +
    scores.disappointment +
    scores.disapproval +
    scores.disgust +
    scores.embarrassment +
    scores.fear +
    scores.grief +
    scores.nervousness +
    scores.remorse +
    scores.sadness;
  const valence = clamp(50 + (valencePositive - valenceNegative) * 30);

  const nonNeutralMax = Math.max(
    ...Object.entries(scores as unknown as Record<string, number>)
      .filter(([key]) => key !== 'neutral')
      .map(([, score]) => score),
  );

  const capsRatio =
    text.replace(/[^A-Z]/g, '').length /
    (text.replace(/[^a-zA-Z]/g, '').length || 1);
  const exclCount = (text.match(/!/g) || []).length;
  const intensity = clamp(
    nonNeutralMax * 80 +
      (capsRatio > 0.4 ? 15 : 0) +
      Math.min(exclCount, 5) * 4,
  );

  return {
    warmth: Math.round(warmth),
    engagement: Math.round(engagement),
    playfulness: Math.round(playfulness),
    frustration: Math.round(frustration),
    openness: Math.round(openness),
    valence: Math.round(valence),
    intensity: Math.round(intensity),
  };
}

export function deriveLabels(
  scores: EmotionScores,
  axes: EmotionalAxes,
): DominantMood[] {
  const labels: DominantMood[] = [];
  const threshold = 0.25;
  const softThreshold = 0.15;

  if (scores.love > threshold || scores.desire > threshold)
    labels.push('loving');
  if (
    (scores.desire > softThreshold || scores.love > softThreshold) &&
    axes.playfulness > 55
  )
    labels.push('flirty');
  if (scores.amusement > threshold) labels.push('playful');
  if (scores.curiosity > threshold) labels.push('curious');
  if (scores.excitement > threshold) labels.push('excited');
  if (scores.gratitude > threshold) labels.push('grateful');
  if (scores.anger > threshold) labels.push('angry');
  if (scores.annoyance > threshold) labels.push('frustrated');
  if (scores.disappointment > threshold) labels.push('disappointed');
  if (scores.sadness > threshold || scores.grief > threshold)
    labels.push('sad');
  if (scores.fear > threshold || scores.nervousness > threshold)
    labels.push('anxious');
  if (scores.confusion > threshold) labels.push('confused');
  if (scores.disgust > threshold) labels.push('disgusted');
  if (
    (scores.embarrassment > softThreshold ||
      scores.nervousness > softThreshold ||
      scores.remorse > softThreshold) &&
    axes.openness > 60
  ) {
    labels.push('vulnerable');
  }

  const friendlySignal = Math.max(
    scores.joy,
    scores.admiration,
    scores.approval,
    scores.caring,
    scores.optimism,
    scores.pride,
    scores.relief,
  );
  if (labels.length === 0 && axes.valence > 52 && friendlySignal > threshold)
    labels.push('friendly');

  if (labels.length === 0) labels.push('neutral');

  return labels;
}

export function pickDominant(
  labels: DominantMood[],
  scores: EmotionScores,
): DominantMood {
  if (labels.length === 1) return labels[0];

  const signalMap: Record<DominantMood, number> = {
    angry: scores.anger,
    frustrated: scores.annoyance,
    sad: Math.max(scores.sadness, scores.grief),
    anxious: Math.max(scores.fear, scores.nervousness),
    disgusted: scores.disgust,
    disappointed: scores.disappointment,
    vulnerable: Math.max(scores.embarrassment, scores.remorse),
    confused: scores.confusion,
    excited: scores.excitement,
    loving: scores.love,
    flirty: Math.max(scores.desire, scores.love * 0.5),
    grateful: scores.gratitude,
    playful: scores.amusement,
    curious: scores.curiosity,
    friendly: scores.approval,
    neutral: scores.neutral,
  };

  const negativePriority = new Set<DominantMood>([
    'angry',
    'frustrated',
    'sad',
    'anxious',
    'disgusted',
    'disappointed',
  ]);

  return labels.reduce((best, label) => {
    const boost = negativePriority.has(label) ? 1.3 : 1.0;
    const score = (signalMap[label] ?? 0) * boost;
    const bestScore =
      (signalMap[best] ?? 0) * (negativePriority.has(best) ? 1.3 : 1.0);
    return score > bestScore ? label : best;
  });
}

export function computeConfidence(
  raw: Array<{ label: string; score: number }>,
): number {
  const sorted = raw.map((entry) => entry.score).sort((a, b) => b - a);
  const topScore = sorted[0];
  const secondScore = sorted[1] ?? 0;

  const separation = topScore - secondScore;
  const confidence = Math.min(1, topScore * 0.6 + separation * 0.4 + 0.2);

  return Math.round(confidence * 100) / 100;
}

export function computeDrift(
  current: EmotionalAxes,
  history: EmotionalAxes[],
): SentimentResult['drift'] {
  if (history.length === 0) {
    return { direction: 'stable', magnitude: 0 };
  }

  const avg = averageAxes(history);
  const warmthDelta = current.warmth - avg.warmth;
  const frustrationDelta = current.frustration - avg.frustration;
  const valenceDelta = current.valence - avg.valence;
  const intensityDelta = current.intensity - avg.intensity;

  const magnitude = Math.min(
    100,
    Math.round(
      (Math.abs(warmthDelta) +
        Math.abs(frustrationDelta) +
        Math.abs(valenceDelta) +
        Math.abs(intensityDelta)) /
        4,
    ),
  );

  let direction: SentimentResult['drift']['direction'] = 'stable';
  if (magnitude < 8) {
    direction = 'stable';
  } else if (frustrationDelta > 10) {
    direction = 'escalating';
  } else if (valenceDelta > 10 || (warmthDelta > 10 && valenceDelta > 5)) {
    direction = 'warming';
  } else if (valenceDelta < -10 || (warmthDelta < -10 && valenceDelta < -5)) {
    direction = 'cooling';
  } else if (frustrationDelta < -10) {
    direction = 'calming';
  }

  void intensityDelta;

  return { direction, magnitude };
}

export function averageAxes(list: EmotionalAxes[]): EmotionalAxes {
  const sum: EmotionalAxes = {
    warmth: 0,
    engagement: 0,
    playfulness: 0,
    frustration: 0,
    openness: 0,
    valence: 0,
    intensity: 0,
  };
  for (const axes of list) {
    for (const key of Object.keys(sum) as (keyof EmotionalAxes)[]) {
      sum[key] += axes[key];
    }
  }
  const count = list.length;
  for (const key of Object.keys(sum) as (keyof EmotionalAxes)[]) {
    sum[key] = Math.round(sum[key] / count);
  }
  return sum;
}

export function neutralResult(): SentimentResult {
  const axes: EmotionalAxes = {
    warmth: 50,
    engagement: 50,
    playfulness: 50,
    frustration: 50,
    openness: 50,
    valence: 50,
    intensity: 50,
  };

  const rawScores = Object.fromEntries(
    EMOTION_KEYS.map((k) => [k, k === 'neutral' ? 1 : 0]),
  ) as unknown as EmotionScores;

  return {
    axes,
    rawScores,
    labels: ['neutral'],
    dominant: 'neutral',
    drift: { direction: 'stable', magnitude: 0 },
    confidence: 0,
    topEmotions: [{ label: 'neutral', score: 1 }],
  };
}

export function analyzeScores(
  raw: Array<{ label: string; score: number }>,
  text: string,
  history: EmotionalAxes[],
): SentimentResult {
  const scores = buildScores(raw);
  const axes = computeAxes(scores, text);
  const labels = deriveLabels(scores, axes);

  return {
    axes,
    rawScores: scores,
    labels,
    dominant: pickDominant(labels, scores),
    drift: computeDrift(axes, history),
    confidence: computeConfidence(raw),
    topEmotions: [...raw]
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(({ label, score }) => ({
        label,
        score: Math.round(score * 1000) / 1000,
      })),
  };
}

export function clamp(value: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, value));
}
