import {
  clamp,
  EmotionConfig,
  EmotionState,
  nudge,
  passTime,
} from '../emotion/emotion.engine';
import { Temperament } from '../emotion/temperament';
import type { RestClock } from '../drives/drives.couple';

export type ConcernEventKind =
  | 'progress'
  | 'setback'
  | 'blocked'
  | 'unblocked'
  | 'deadline_near'
  | 'achieved'
  | 'failed'
  | 'promise_kept'
  | 'promise_broken';

export interface ConcernEvent {
  kind: ConcernEventKind;

  weight: number;
}

const EFFECT: Record<
  ConcernEventKind,
  Partial<
    Record<
      'valence' | 'energy' | 'frustration' | 'playfulness' | 'intensity',
      number
    >
  >
> = {
  progress: { valence: 2.2, energy: 1.2, frustration: -1.4, playfulness: 1.0 },
  unblocked: { valence: 2.0, energy: 1.4, frustration: -2.2 },
  achieved: {
    valence: 4.0,
    energy: 2.4,
    frustration: -2.6,
    playfulness: 2.2,
    intensity: 1.6,
  },
  promise_kept: { valence: 2.0, energy: 0.8, playfulness: 1.0 },

  setback: { valence: -2.6, energy: -1.0, frustration: 2.2, playfulness: -1.4 },
  blocked: { valence: -2.0, energy: -1.4, frustration: 3.0, playfulness: -1.2 },
  failed: {
    valence: -4.2,
    energy: -2.4,
    frustration: 2.8,
    playfulness: -2.6,
    intensity: 1.4,
  },

  promise_broken: {
    valence: -3.4,
    energy: -1.2,
    playfulness: -2.0,
    frustration: 1.0,
  },

  deadline_near: { intensity: 2.2, energy: 1.0, frustration: 0.6 },
};

const IS_SETBACK: Record<ConcernEventKind, boolean> = {
  progress: false,
  unblocked: false,
  achieved: false,
  promise_kept: false,
  setback: true,
  blocked: true,
  failed: true,
  promise_broken: true,
  deadline_near: false,
};

function gain(event: ConcernEvent, temperament: Temperament): number {
  const weight = clamp(event.weight, 1, 10) / 10;

  if (!IS_SETBACK[event.kind]) return weight;

  return weight * (0.5 + temperament.setbackSensitivity);
}

export function feelAbout(
  state: EmotionState,
  event: ConcernEvent,
  config: EmotionConfig,
  temperament: Temperament,
  elapsedMs: number,

  rest?: RestClock,
): EmotionState {
  return land(
    state,
    EFFECT[event.kind],
    gain(event, temperament),
    config,
    temperament,
    elapsedMs,
    rest,
  );
}

export function land(
  state: EmotionState,
  deltas: Partial<Record<keyof EmotionConfig['baseline'], number>>,
  scale: number,
  config: EmotionConfig,
  temperament: Temperament,
  elapsedMs: number,

  rest?: RestClock,
): EmotionState {
  const relaxed = passTime(state, config, temperament, elapsedMs, rest);
  const next = { ...relaxed };

  for (const [axis, delta] of Object.entries(deltas)) {
    const key = axis as keyof EmotionConfig['baseline'];
    if (delta === undefined) continue;
    next[key] = clamp(
      nudge(relaxed[key], delta * scale, config.baseline[key]),
      0,
      100,
    );
  }

  return next;
}
