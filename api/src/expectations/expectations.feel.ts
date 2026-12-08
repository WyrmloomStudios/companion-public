import { land } from '../concerns/concern.engine';
import type { RestClock } from '../drives/drives.couple';
import { EmotionConfig, EmotionState, clamp } from '../emotion/emotion.engine';
import { Temperament } from '../emotion/temperament';

export type Feeling =
  | 'waiting'
  | 'wanted_and_missed'
  | 'let_down'
  | 'own_promise_broken'
  | 'own_slip'
  | 'they_came_through'
  | 'own_promise_kept'
  | 'turned_down';

const EFFECT: Record<
  Feeling,
  Partial<Record<keyof EmotionConfig['baseline'], number>>
> = {
  waiting: { intensity: 2.0, energy: 0.8, frustration: 0.5 },

  wanted_and_missed: { valence: -2.4, frustration: 1.8, playfulness: -1.2 },

  let_down: {
    valence: -3.6,
    frustration: 2.0,
    playfulness: -2.0,
    warmth: -1.5,
    guard: 2.0,
  },

  own_promise_broken: {
    valence: -3.4,
    energy: -1.2,
    playfulness: -2.0,
    frustration: 1.0,
  },

  own_slip: { valence: -1.4, energy: -0.6, playfulness: -0.8 },

  they_came_through: {
    valence: 2.4,
    energy: 1.0,
    playfulness: 1.2,
    warmth: 1.0,
  },

  own_promise_kept: { valence: 2.0, energy: 0.8, playfulness: 1.0 },

  turned_down: { valence: -1.0, playfulness: -0.5 },
};

const IS_SETBACK: Record<Feeling, boolean> = {
  waiting: false,
  wanted_and_missed: true,
  let_down: true,
  own_promise_broken: true,
  own_slip: true,
  they_came_through: false,
  own_promise_kept: false,
  turned_down: true,
};

export interface FeltEvent {
  kind: string;
  outcome?: 'met' | 'failed' | 'unknown';

  footing?: 'requested' | 'intended' | 'committed';

  attribution?: 'actor' | 'circumstance' | 'unknown';
}

export interface FeltAbout {
  basis: 'requested' | 'intended' | 'committed';
  responsibleActor: 'user' | 'companion';
}

export function feelingFor(event: FeltEvent, about: FeltAbout): Feeling | null {
  switch (event.kind) {
    case 'window_closed':
      return 'waiting';

    case 'evidence':
      return about.responsibleActor === 'companion'
        ? 'own_promise_kept'
        : 'they_came_through';

    case 'assessed':
      if (event.outcome === 'met') {
        return about.responsibleActor === 'companion'
          ? 'own_promise_kept'
          : 'they_came_through';
      }
      if (event.outcome !== 'failed') {
        return null;
      }
      {
        const footing = event.footing ?? about.basis;
        const theirs = footing === 'committed' && event.attribution === 'actor';

        if (about.responsibleActor === 'companion') {
          return theirs ? 'own_promise_broken' : 'own_slip';
        }
        return theirs ? 'let_down' : 'wanted_and_missed';
      }

    case 'declined':
      return about.responsibleActor === 'user' ? 'turned_down' : null;

    default:
      return null;
  }
}

export type Landing =
  | { feeling: Feeling }
  | { before: Feeling; after: Feeling }
  | null;

export function whatLands(
  event: FeltEvent & { superseded?: boolean; revises?: FeltEvent | null },
  about: FeltAbout,
): Landing {
  if (event.superseded) return null;
  const after = feelingFor(event, about);
  if (!after) return null;
  if (!event.revises) return { feeling: after };
  const before = feelingFor(event.revises, about);
  if (!before) return { feeling: after };
  if (before === after) return null;
  return { before, after };
}

function gain(feeling: Feeling, weight: number, temperament: Temperament) {
  const scaled = clamp(weight, 0, 1);
  if (!IS_SETBACK[feeling]) return scaled;
  return scaled * (0.5 + temperament.setbackSensitivity);
}

export function feelAboutExpectation(
  state: EmotionState,
  feeling: Feeling,
  weight: number,
  config: EmotionConfig,
  temperament: Temperament,
  elapsedMs: number,

  rest?: RestClock,
): EmotionState {
  const scale = gain(feeling, weight, temperament);
  const next = land(
    state,
    EFFECT[feeling],
    scale,
    config,
    temperament,
    elapsedMs,
    rest,
  );

  return next;
}

function difference(
  before: Feeling,
  after: Feeling,
  wasScale: number,
  nowScale: number,
): Partial<Record<keyof EmotionConfig['baseline'], number>> {
  const out: Partial<Record<keyof EmotionConfig['baseline'], number>> = {};
  const axes = new Set([
    ...Object.keys(EFFECT[before]),
    ...Object.keys(EFFECT[after]),
  ]) as Set<keyof EmotionConfig['baseline']>;
  for (const axis of axes) {
    const delta =
      (EFFECT[after][axis] ?? 0) * nowScale -
      (EFFECT[before][axis] ?? 0) * wasScale;
    if (delta !== 0) out[axis] = delta;
  }
  return out;
}

export function feelRevision(
  state: EmotionState,
  before: Feeling,
  after: Feeling,
  weight: number,
  config: EmotionConfig,
  temperament: Temperament,
  elapsedMs: number,
  rest?: RestClock,
): EmotionState {
  return land(
    state,
    difference(
      before,
      after,
      gain(before, weight, temperament),
      gain(after, weight, temperament),
    ),
    1,
    config,
    temperament,
    elapsedMs,
    rest,
  );
}

export function revisionDeltas(
  before: Feeling,
  after: Feeling,
): Partial<Record<keyof EmotionConfig['baseline'], number>> {
  const raw = difference(before, after, 1, 1);
  return Object.fromEntries(
    Object.entries(raw).map(([axis, d]) => [axis, Math.round(d * 100) / 100]),
  );
}
