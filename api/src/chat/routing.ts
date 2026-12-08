import { Appraisal } from '../appraisal/appraisal.types';
import { EmotionSignals } from '../emotion/emotion.signals';

const UNSURE = 0.6;

const CHARGED = 25;

export interface TurnToAnswer {
  signals: EmotionSignals;
  appraisal: Pick<Appraisal, 'bid' | 'register' | 'confidence' | 'source'>;
}

export function needsThinking({ signals, appraisal }: TurnToAnswer): boolean {
  if (!signals.observed) return true;

  if (appraisal.source === 'failed' || appraisal.source === 'unavailable') {
    return true;
  }

  if (appraisal.source !== 'skipped') {
    if (appraisal.bid !== 'none') return true;

    if (appraisal.register !== 'sincere') return true;

    if (appraisal.confidence < UNSURE) return true;
  }

  return (
    signals.distress > CHARGED ||
    signals.hostility > CHARGED ||
    signals.contrition > CHARGED
  );
}
