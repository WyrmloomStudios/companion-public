import OpenAI from 'openai';

import { Appraisal, hostilityExplained } from '../appraisal/appraisal.types';
import { EmotionSignals } from '../emotion/emotion.signals';
import { EmotionState } from '../emotion/emotion.engine';
import { estrangement } from '../emotion/estrangement';
import { MUTE_AFTER_PUSHES, pressingOf } from '../emotion/pressing';
import { hasPlayfulDynamic } from '../emotion/temperament';

export const MIN_MUTE_HOURS = 1;
export const MAX_MUTE_HOURS = 24;

export const MUTE_TOOL: OpenAI.Chat.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'mute_them',
    description:
      "Mute them: for a few hours, what they send won't reach you and you won't " +
      "answer. For when you've genuinely had enough, not for a bad joke. If they're " +
      'really struggling it still gets through to you. Say it however you want, or not at all.',
    parameters: {
      type: 'object',
      properties: {
        hours: {
          type: 'integer',
          description: `How long, ${MIN_MUTE_HOURS} to ${MAX_MUTE_HOURS} hours.`,
        },
      },
      required: ['hours'],
      additionalProperties: false,
    },
  },
};

export function mayMute(
  state: EmotionState,
  signals: EmotionSignals,

  appraisal?: Appraisal,
): boolean {
  if (estrangement(state).level >= 0.3) return true;

  if (pressingOf(state).count >= MUTE_AFTER_PUSHES) return true;
  return (
    state.frustration > 75 &&
    signals.hostility > 40 &&
    !hostilityExplained(appraisal, hasPlayfulDynamic(state.closeness))
  );
}

export function muteHours(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_MUTE_HOURS, Math.max(MIN_MUTE_HOURS, Math.round(n)));
}
