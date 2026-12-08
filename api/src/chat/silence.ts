import {
  Appraisal,
  attributionFrom,
  hostilityExplained,
} from '../appraisal/appraisal.types';
import { EmotionState } from '../emotion/emotion.engine';
import { EmotionSignals } from '../emotion/emotion.signals';
import { estrangement } from '../emotion/estrangement';
import { echoCount } from '../emotion/habituation';
import { hasPlayfulDynamic, Temperament } from '../emotion/temperament';

const ALWAYS_ANSWER_DISTRESS = 30;

const MAX_CONSECUTIVE = 2;

export interface SilenceInput {
  state: EmotionState;
  signals: EmotionSignals;
  appraisal: Appraisal;
  temperament: Temperament;

  consecutiveSilences: number;

  roll: number;

  muted?: boolean;
}

export function answersAnyway(input: SilenceInput): string | null {
  const { signals, appraisal, state } = input;

  if (!signals.observed) return 'nothing was read';

  if (signals.distress >= ALWAYS_ANSWER_DISTRESS) {
    return 'they are struggling';
  }

  if (appraisal.bid === 'apology') return 'they are apologising';

  if (
    attributionFrom(appraisal, hasPlayfulDynamic(state.closeness)).reproach >=
      0.5 &&
    estrangement(state).level < 0.3
  )
    return 'they said the companion hurt them';

  if (appraisal.bid === 'withdrawal') return 'they asked for space';

  if (echoCount(input.state.recentBids ?? [], 'apology') > 0.1) {
    return 'they are trying to come back';
  }

  if (input.consecutiveSilences >= MAX_CONSECUTIVE) {
    return 'the companion has already let two go';
  }

  if (state.interactionCount <= 3) return 'barely spoken';

  return null;
}

export function breaksMute(input: {
  signals: Pick<SilenceInput['signals'], 'observed' | 'distress'>;
}): boolean {
  return !input.signals.observed || isStruggling(input.signals);
}

export function isStruggling(
  signals: Pick<SilenceInput['signals'], 'observed' | 'distress'>,
): boolean {
  return (
    signals.observed === true && signals.distress >= ALWAYS_ANSWER_DISTRESS
  );
}

export function silenceChance(input: SilenceInput): number {
  const done = estrangement(input.state);

  const settled = done.spent ? 0.55 : done.level * 0.25;

  const acute =
    input.state.frustration > 75 &&
    input.signals.hostility > 40 &&
    !hostilityExplained(
      input.appraisal,
      hasPlayfulDynamic(input.state.closeness),
    )
      ? 0.3
      : 0;

  const appetite =
    1 - Math.max(0, Math.min(1, input.temperament.conflictActivation));

  return Math.max(
    0,
    Math.min(0.8, (settled + acute) * (0.35 + 0.65 * appetite)),
  );
}

export function decideSilence(input: SilenceInput): string | null {
  if (input.muted)
    return breaksMute(input) ? null : 'the companion has them muted';

  if (answersAnyway(input) !== null) return null;

  const chance = silenceChance(input);
  if (chance <= 0) return null;
  if (input.roll >= chance) return null;

  return estrangement(input.state).spent
    ? 'the companion is finished with them'
    : 'the companion is not doing this right now';
}

export type Receipt = 'sent' | 'read';

export interface ReceiptInput {
  muted?: boolean;

  drowsiness: number;
}

const ASLEEP = 0.5;

export function receiptFor(input: ReceiptInput): Receipt {
  if (input.muted) return 'sent';
  return input.drowsiness >= ASLEEP ? 'sent' : 'read';
}

export const SILENT_TURN = '(you read this and chose not to reply)';

interface HistoryTurn {
  role: string;
  content: string | null;
}

export function markSilences<T extends HistoryTurn>(
  history: readonly T[],
): T[] {
  const out: T[] = [];
  const marker = { role: 'assistant', content: SILENT_TURN } as unknown as T;

  for (const [index, turn] of history.entries()) {
    const previous = history[index - 1];

    if (previous && previous.role === 'user' && turn.role === 'user') {
      out.push(marker);
    }
    out.push(turn);
  }

  return out;
}
