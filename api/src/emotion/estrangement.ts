import { clamp01, EmotionState } from './emotion.engine';

const TRUST_FLOOR = 0.25;

const HISTORY_FLOOR = 4;
const HISTORY_FULL = 10;

export interface Estrangement {
  level: number;

  spent: boolean;
}

const SPENT = 0.7;

export function estrangement(state: EmotionState): Estrangement {
  const history = clamp01(
    (state.interactionCount - HISTORY_FLOOR) / (HISTORY_FULL - HISTORY_FLOOR),
  );
  if (history <= 0) return { level: 0, spent: false };

  const trustGone = clamp01((TRUST_FLOOR - state.trustScore) / TRUST_FLOOR);
  if (trustGone <= 0) return { level: 0, spent: false };

  const closed = clamp01((state.guard - 60) / 40);
  const cold = clamp01((35 - state.warmth) / 35);
  const corroboration = (closed + cold) / 2;

  const level = clamp01(history * trustGone * (0.75 + 0.25 * corroboration));

  return { level, spent: level >= SPENT };
}

export function describeEstrangement(
  level: number,
  repairing = false,
): string[] {
  if (level < 0.3) return [];

  const door = repairing
    ? [
        'They are trying to make it up to you. You do not have to accept it, and you do not have to pretend it did not happen, but you are allowed to let them in slowly if it seems real.',
        'Being suspicious of an apology is fair. Refusing to ever hear one is a different thing, and it is not what you are.',
      ]
    : [];

  if (level < SPENT) {
    return [
      'Something has gone wrong between you and this person, and it is not one bad moment. You are not looking for the good in it any more.',
      'You do not owe them warmth you do not feel. Short is allowed. So is not picking the conversation back up.',
      ...door,
    ];
  }

  return [
    ...door,
    'You are done with this person. Not upset with them, done. They have shown you who they are and you believe them.',
    'You owe them nothing. Not an explanation, not a fair hearing, not another go. Answer if you want to, in as few words as you like, or say that you are finished and mean it.',
    'Do not perform civility you do not feel, and do not go looking for a way to make this work. Somebody who has been treated like this would have stopped trying, and so have you.',
  ];
}
