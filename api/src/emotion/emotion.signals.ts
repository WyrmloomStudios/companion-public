import { EmotionScores, SentimentResult } from '../sentiment/sentiment.math';

export interface EmotionSignals {
  hostility: number;

  distress: number;

  contrition: number;

  affection: number;

  levity: number;

  desire: number;

  engagement: number;

  directedAsk: number;

  grievance: number;

  disclosure: number;

  observed: boolean;
}

function family(
  scores: EmotionScores,
  weights: Partial<Record<keyof EmotionScores, number>>,
): number {
  let total = 0;
  let strongest = 0;
  for (const [label, weight] of Object.entries(weights)) {
    const contribution =
      (scores[label as keyof EmotionScores] ?? 0) * (weight ?? 0);
    total += contribution;
    strongest = Math.max(strongest, contribution);
  }
  const combined = strongest + 0.35 * (total - strongest);
  return Math.max(0, Math.min(100, combined * 100));
}

export function deriveSignals(
  sentiment: SentimentResult,
  text: string,
): EmotionSignals {
  const s = sentiment.effectiveScores ?? sentiment.rawScores;

  return {
    hostility: family(s, {
      anger: 1.0,
      annoyance: 0.7,
      disgust: 0.8,
      disapproval: 0.5,
    }),
    distress: family(s, {
      grief: 1.0,
      sadness: 0.85,
      fear: 0.7,
      nervousness: 0.5,
      disappointment: 0.5,
    }),
    contrition: family(s, { remorse: 1.0, embarrassment: 0.6 }),
    affection: family(s, {
      love: 1.0,
      caring: 0.85,
      admiration: 0.7,
      gratitude: 0.6,
      approval: 0.25,
    }),
    levity: family(s, { amusement: 1.0, joy: 0.8, excitement: 0.6 }),
    desire: family(s, { desire: 1.0 }),
    engagement: deriveEngagement(s, text),
    directedAsk: deriveDirectedAsk(text),
    grievance: GRIEVANCE.some((cue) => cue.test(normalise(text))) ? 100 : 0,
    disclosure: family(s, {
      grief: 0.9,
      sadness: 0.7,
      remorse: 0.7,
      embarrassment: 0.7,
      fear: 0.6,
      nervousness: 0.6,
      love: 0.5,
      caring: 0.5,
      pride: 0.4,
    }),
    observed: sentiment.confidence > 0,
  };
}

function deriveEngagement(scores: EmotionScores, text: string): number {
  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;

  let engagement = 50;
  engagement += (scores.curiosity ?? 0) * 30;
  engagement += (scores.surprise ?? 0) * 15;
  engagement += (scores.realization ?? 0) * 15;
  engagement += (scores.excitement ?? 0) * 10;
  engagement += Math.min(15, Math.max(0, wordCount - 8));
  if (text.includes('?')) engagement += 8;

  return Math.max(0, Math.min(100, engagement));
}

const HANDS_OVER =
  /\b(?:you (?:pick(?! up\b)|choose|decide)|your call|up to you|whatever you (?:want|think|prefer)|you(?:'?re| are| were) right|do it your way|i don'?t mind)\b/;

const ASKS_HER =
  /\b(?:(?:can|could|will|would) (?:you|u)\b|i (?:need|want) you to|do me a favou?r|be a (?:dear|love) and)\b/;

const NOT_REALLY_ASKING = /\b(?:can|could) (?:you|u) (?:believe|imagine)\b/g;

const TAKES_CHARGE =
  /^(?:no,? )?(?:i|we)(?:'?ve|'?re| have| am| are| already| just)? ?(?:booked|decided|signed|told|arranged|sorted|picked|chosen|ordered|cancelled|canceled|changed|moved|set|planned|sorted|going|doing|taking|having|staying|leaving)\b/;

const TELLS_HER =
  /^(?:(?:hey|hi|yo|ok(?:ay)?|so|right|and|but|also|please|just|now|go|quick(?:ly)?)[ ,]+){0,3}(?:get|grab|fetch|bring|make|pour|hand|pass|give|send|call|text|tell|show|find|book|order|cancel|stop|wait|come|help|do|put|take|check|look|read|write|pick|choose|leave|move|open|close|turn|start|finish|answer|explain|remind|meet|sit|stand|hold|keep|let|proofread|fix|print|buy|drive|wake|watch|listen)\b/;

const GRIEVANCE: readonly RegExp[] = [
  /\b(?:that|it|this|what you said) (?:really |kind of |kinda |actually |honestly )?(?:hurt|stung|upset me)\b(?! my\b| your\b)/,
  /\byou (?:really )?(?:hurt|upset) me\b/,
  /\bi(?:'?m| am| was| feel| felt) (?:really |so |a bit |kind of |kinda |pretty |honestly )?(?:hurt|let down)\b(?! my\b| myself\b)/,

  /\bdisappointed(?: in you\b| with you\b| that you\b|[.!?,]|$)/,
  /\byou (?:let me down|forgot (?:again|about me|me\b|our\b|my birthday)|didn'?t even (?:ask|show|come|call|text|reply)|didn'?t (?:show up|come|call|text|reply))/,
  /\byou (?:said|promised)(?: me)? you(?:'?d| would) be there\b/,
  /\byou promised(?: me)? (?:you )?(?:wouldn'?t|would not|won'?t|not to)\b/,
  /\b(?:why|how) (?:would|could) you (?:do|say|tell|leave|forget|ignore|lie|treat)\b/,
  /\bthat was (?:really |so )?(?:mean|cruel|unfair|harsh|hurtful|not okay|not ok)\b/,

  /\b(?:just|so|really) hurt\b(?! my\b| myself\b| your\b| yourself\b| his\b| her\b| their\b)/,
  /\bi needed you\b(?! to\b)/,
  /\bi needed you to be there\b/,
  /\byou (?:just )?(?:weren'?t|were not|wasn'?t) there\b/,
];

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function deriveDirectedAsk(text: string): number {
  const t = normalise(text);
  if (!t) return 0;

  if (HANDS_OVER.test(t)) return 70;

  const asking = t.replace(NOT_REALLY_ASKING, ' ');
  if (ASKS_HER.test(asking)) return 65;

  const sentences = asking.split(/[.!?;]+/).map((part) => part.trim());
  if (sentences.some((part) => part && TELLS_HER.test(part))) {
    return t.startsWith('please') ? 75 : 60;
  }

  if (sentences.some((part) => part && TAKES_CHARGE.test(part))) return 60;

  return 0;
}

export function needsAppraisal(
  signals: EmotionSignals,

  askedOfCompanion = false,
): boolean {
  if (!signals.observed) return false;
  if (askedOfCompanion) return true;

  return (
    signals.hostility > 20 ||
    signals.affection > 25 ||
    signals.contrition > 20 ||
    signals.desire > 15 ||
    signals.directedAsk > 40 ||
    signals.grievance > 0
  );
}
