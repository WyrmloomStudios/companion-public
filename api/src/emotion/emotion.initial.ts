import { companions, emotionalState } from '../../db/schema';
import { DEFAULT_EMOTION_CONFIG } from './emotion.engine';

export type EmotionInsert = typeof emotionalState.$inferInsert;
export type CompanionDefaults = typeof companions.$inferSelect;

export function initialEmotionRow(
  userId: string,
  companionId: string,
  c: CompanionDefaults | undefined,
): EmotionInsert {
  const fallback = DEFAULT_EMOTION_CONFIG;

  return {
    userId,
    companionId,

    warmth: c?.defaultWarmth ?? fallback.baseline.warmth,
    warmthBaseline: c?.defaultWarmthBaseline ?? fallback.baseline.warmth,
    warmthDecayRate: c?.warmthDecayRate ?? fallback.decayRate.warmth,

    energy: c?.defaultEnergy ?? fallback.baseline.energy,
    energyBaseline: c?.defaultEnergyBaseline ?? fallback.baseline.energy,
    energyDecayRate: c?.energyDecayRate ?? fallback.decayRate.energy,

    guard: c?.defaultGuard ?? fallback.baseline.guard,
    guardBaseline: c?.defaultGuardBaseline ?? fallback.baseline.guard,
    guardDecayRate: c?.guardDecayRate ?? fallback.decayRate.guard,

    playfulness: c?.defaultPlayfulness ?? fallback.baseline.playfulness,
    playfulnessBaseline:
      c?.defaultPlayfulnessBaseline ?? fallback.baseline.playfulness,
    playfulnessDecayRate:
      c?.playfulnessDecayRate ?? fallback.decayRate.playfulness,

    frustration: c?.defaultFrustration ?? fallback.baseline.frustration,
    frustrationBaseline:
      c?.defaultFrustrationBaseline ?? fallback.baseline.frustration,
    frustrationDecayRate:
      c?.frustrationDecayRate ?? fallback.decayRate.frustration,

    valence: c?.defaultValence ?? fallback.baseline.valence,
    valenceBaseline: c?.defaultValenceBaseline ?? fallback.baseline.valence,
    valenceDecayRate: c?.valenceDecayRate ?? fallback.decayRate.valence,

    intensity: c?.defaultIntensity ?? fallback.baseline.intensity,
    intensityBaseline:
      c?.defaultIntensityBaseline ?? fallback.baseline.intensity,
    intensityDecayRate: c?.intensityDecayRate ?? fallback.decayRate.intensity,

    inhibition: c?.defaultInhibition ?? fallback.baseline.inhibition,
    inhibitionBaseline:
      c?.defaultInhibitionBaseline ?? fallback.baseline.inhibition,
    inhibitionDecayRate:
      c?.inhibitionDecayRate ?? fallback.decayRate.inhibition,

    closeness: c?.defaultCloseness ?? 0,

    trustScore: 0.5,
    familiarity: 0.0,
    interactionCount: 0,

    userEmotionProfile: {},
    recentBids: [],
    askedForSpaceAge: null,
    hurtAge: null,
    rivalAge: null,
    pressedCount: 0,
    pressedAge: null,
    compliance: 0.5,
    askedOfCompanion: false,
    learningAgeMs: 0,
    deferenceDrift: 0,
    dominanceDrift: 0,
  };
}
