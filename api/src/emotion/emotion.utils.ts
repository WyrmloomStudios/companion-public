import { emotionalState } from '../../db/schema';
import {
  DECAYING_AXES,
  DecayingAxis,
  DEFAULT_EMOTION_CONFIG,
  EmotionConfig,
  EmotionState,
  passTime,
} from './emotion.engine';
import { Temperament } from './temperament';
import type { RestClock } from '../drives/drives.couple';

type DbRow = typeof emotionalState.$inferSelect;

export function rowToEmotionState(row: DbRow): EmotionState {
  const { baseline } = DEFAULT_EMOTION_CONFIG;

  return {
    warmth: row.warmth ?? baseline.warmth,
    energy: row.energy ?? baseline.energy,
    guard: row.guard ?? baseline.guard,
    playfulness: row.playfulness ?? baseline.playfulness,
    frustration: row.frustration ?? baseline.frustration,
    valence: row.valence ?? baseline.valence,
    intensity: row.intensity ?? baseline.intensity,
    inhibition: row.inhibition ?? baseline.inhibition,
    closeness: row.closeness ?? 0,
    trustScore: row.trustScore ?? 0.5,
    familiarity: row.familiarity ?? 0,
    interactionCount: row.interactionCount ?? 0,
    userEmotionProfile: row.userEmotionProfile ?? {},

    recentBids: row.recentBids ?? [],
    askedForSpaceAge: row.askedForSpaceAge,
    hurtAge: row.hurtAge ?? null,
    rivalAge: row.rivalAge ?? null,
    pressedCount: row.pressedCount ?? 0,
    pressedAge: row.pressedAge ?? null,
    compliance: row.compliance ?? 0.5,
    askedOfCompanion: row.askedOfCompanion ?? false,
    learningAgeMs: row.learningAgeMs ?? 0,
    pendingDeference: row.pendingDeference,
    pendingDominance: row.pendingDominance,
    deferenceDrift: row.deferenceDrift ?? 0,
    dominanceDrift: row.dominanceDrift ?? 0,
  };
}

export function configFromRow(row: DbRow): EmotionConfig {
  const config: EmotionConfig = {
    baseline: { ...DEFAULT_EMOTION_CONFIG.baseline },
    decayRate: { ...DEFAULT_EMOTION_CONFIG.decayRate },
  };

  for (const axis of DECAYING_AXES) {
    const baseline = row[`${axis}Baseline` as const];
    const rate = row[`${axis}DecayRate` as const];
    if (baseline !== null && baseline !== undefined) {
      config.baseline[axis] = baseline;
    }
    if (rate !== null && rate !== undefined) {
      config.decayRate[axis] = rate;
    }
  }

  return config;
}

export function configFromCompanion(
  companion: Partial<
    Record<`default${Capitalize<DecayingAxis>}Baseline`, number | null>
  > &
    Partial<Record<`${DecayingAxis}DecayRate`, number | null>>,
): EmotionConfig {
  const config: EmotionConfig = {
    baseline: { ...DEFAULT_EMOTION_CONFIG.baseline },
    decayRate: { ...DEFAULT_EMOTION_CONFIG.decayRate },
  };

  for (const axis of DECAYING_AXES) {
    const capitalised = (axis[0].toUpperCase() +
      axis.slice(1)) as Capitalize<DecayingAxis>;
    const baseline = companion[`default${capitalised}Baseline` as const];
    const rate = companion[`${axis}DecayRate` as const];
    if (baseline !== null && baseline !== undefined) {
      config.baseline[axis] = baseline;
    }
    if (rate !== null && rate !== undefined) {
      config.decayRate[axis] = rate;
    }
  }

  return config;
}

export function currentState(
  row: DbRow,
  temperament: Temperament,
  now = Date.now(),

  rest?: RestClock,
): EmotionState {
  const lastFelt = row.updatedAt?.getTime();

  const elapsedMs = lastFelt === undefined ? 0 : Math.max(0, now - lastFelt);

  return passTime(
    rowToEmotionState(row),
    configFromRow(row),
    temperament,
    elapsedMs,
    rest,
  );
}
