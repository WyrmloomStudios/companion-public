import { EmotionConfig } from './emotion.engine';

export interface Temperament {
  affectionSensitivity: number;

  empathy: number;

  conflictActivation: number;

  threatSensitivity: number;

  boredomIntolerance: number;

  playSensitivity: number;

  roughPlayAppetite: number;

  assertiveness: number;

  interruptionTolerance: number;

  deference: number;

  dominance: number;

  setbackSensitivity: number;

  initiative: number;

  flirtReceptivity: number;

  trustBuildRate: number;

  trustErodeRate: number;

  grudgeDays: number;
}

export const TEMPERAMENTS: Record<string, Temperament> = {
  Dawn: {
    affectionSensitivity: 0.6,

    empathy: 0.6,

    conflictActivation: 0.4,
    threatSensitivity: 0.2,

    boredomIntolerance: 0.85,
    playSensitivity: 0.8,
    roughPlayAppetite: 0.45,
    assertiveness: 0.75,
    interruptionTolerance: 0.5,
    deference: 0.2,
    dominance: 0.6,
    setbackSensitivity: 0.25,
    initiative: 0.65,

    flirtReceptivity: 0.75,
    trustBuildRate: 0.9,
    trustErodeRate: 1.0,
    grudgeDays: 7,
  },

  Blue: {
    affectionSensitivity: 0.7,

    empathy: 0.75,
    conflictActivation: 0.25,
    threatSensitivity: 0.4,
    boredomIntolerance: 0.6,
    playSensitivity: 0.85,

    roughPlayAppetite: 0.6,
    assertiveness: 0.5,
    interruptionTolerance: 0.6,
    deference: 0.4,
    dominance: 0.3,

    setbackSensitivity: 0.45,
    initiative: 0.55,

    flirtReceptivity: 0.5,
    trustBuildRate: 0.85,
    trustErodeRate: 0.9,
    grudgeDays: 3,
  },

  Nour: {
    affectionSensitivity: 0.65,

    empathy: 0.85,

    conflictActivation: -0.05,
    threatSensitivity: 0.45,

    boredomIntolerance: 0.25,
    playSensitivity: 0.6,
    roughPlayAppetite: 0.25,

    assertiveness: 0.55,
    interruptionTolerance: 0.45,
    deference: 0.35,
    dominance: 0.35,

    setbackSensitivity: 0.6,
    initiative: 0.35,

    flirtReceptivity: 0.25,
    trustBuildRate: 0.65,
    trustErodeRate: 0.85,
    grudgeDays: 7,
  },

  Brielle: {
    affectionSensitivity: 0.85,
    empathy: 0.7,

    conflictActivation: 0.4,

    threatSensitivity: 0.55,
    boredomIntolerance: 0.75,
    playSensitivity: 0.85,
    roughPlayAppetite: 0.35,
    assertiveness: 0.5,

    interruptionTolerance: 0.7,
    deference: 0.45,
    dominance: 0.25,
    setbackSensitivity: 0.6,

    initiative: 0.8,
    flirtReceptivity: 0.85,
    trustBuildRate: 1.3,
    trustErodeRate: 1.1,
    grudgeDays: 2,
  },

  Mika: {
    affectionSensitivity: 0.55,
    empathy: 0.85,

    conflictActivation: -0.1,
    threatSensitivity: 0.35,
    boredomIntolerance: 0.3,
    playSensitivity: 0.5,
    roughPlayAppetite: 0.3,

    assertiveness: 0.65,
    interruptionTolerance: 0.5,
    deference: 0.3,

    dominance: 0.45,
    setbackSensitivity: 0.4,

    initiative: 0.3,
    flirtReceptivity: 0.3,
    trustBuildRate: 0.6,
    trustErodeRate: 0.8,
    grudgeDays: 8,
  },

  Dani: {
    affectionSensitivity: 0.7,
    empathy: 0.75,

    conflictActivation: 0.45,
    threatSensitivity: 0.3,
    boredomIntolerance: 0.7,
    playSensitivity: 0.8,

    roughPlayAppetite: 0.7,
    assertiveness: 0.85,
    interruptionTolerance: 0.45,
    deference: 0.2,

    dominance: 0.8,
    setbackSensitivity: 0.35,

    initiative: 0.75,
    flirtReceptivity: 0.6,
    trustBuildRate: 1.1,
    trustErodeRate: 0.9,
    grudgeDays: 2,
  },

  Solène: {
    affectionSensitivity: 0.5,
    empathy: 0.65,

    conflictActivation: -0.2,
    threatSensitivity: 0.3,
    boredomIntolerance: 0.4,
    playSensitivity: 0.55,
    roughPlayAppetite: 0.2,
    assertiveness: 0.6,
    interruptionTolerance: 0.35,
    deference: 0.25,
    dominance: 0.6,
    setbackSensitivity: 0.35,

    initiative: 0.3,
    flirtReceptivity: 0.35,
    trustBuildRate: 0.55,
    trustErodeRate: 0.75,
    grudgeDays: 10,
  },

  Paloma: {
    affectionSensitivity: 0.55,
    empathy: 0.75,

    conflictActivation: 0.45,
    threatSensitivity: 0.35,
    boredomIntolerance: 0.65,
    playSensitivity: 0.75,

    roughPlayAppetite: 0.6,
    assertiveness: 0.85,
    interruptionTolerance: 0.5,
    deference: 0.2,

    dominance: 0.65,
    setbackSensitivity: 0.45,
    initiative: 0.65,
    flirtReceptivity: 0.5,
    trustBuildRate: 0.8,

    trustErodeRate: 1.2,
    grudgeDays: 3,
  },

  Hannah: {
    affectionSensitivity: 0.85,
    empathy: 0.9,

    conflictActivation: -0.1,
    threatSensitivity: 0.5,
    boredomIntolerance: 0.3,
    playSensitivity: 0.65,
    roughPlayAppetite: 0.25,
    assertiveness: 0.35,

    interruptionTolerance: 0.75,
    deference: 0.65,
    dominance: 0.25,
    setbackSensitivity: 0.6,

    initiative: 0.45,

    flirtReceptivity: 0.45,
    trustBuildRate: 1.0,
    trustErodeRate: 0.9,
    grudgeDays: 7,
  },

  Margo: {
    affectionSensitivity: 0.75,
    empathy: 0.7,

    conflictActivation: -0.25,
    threatSensitivity: 0.55,
    boredomIntolerance: 0.45,
    playSensitivity: 0.6,
    roughPlayAppetite: 0.35,
    assertiveness: 0.45,
    interruptionTolerance: 0.4,
    deference: 0.35,
    dominance: 0.3,
    setbackSensitivity: 0.65,

    initiative: 0.4,

    flirtReceptivity: 0.4,
    trustBuildRate: 0.6,

    trustErodeRate: 0.85,
    grudgeDays: 6,
  },

  Imogen: {
    affectionSensitivity: 0.8,
    empathy: 0.75,

    conflictActivation: 0.1,

    threatSensitivity: 0.65,
    boredomIntolerance: 0.55,
    playSensitivity: 0.7,
    roughPlayAppetite: 0.3,
    assertiveness: 0.5,
    interruptionTolerance: 0.55,
    deference: 0.5,
    dominance: 0.3,

    setbackSensitivity: 0.75,
    initiative: 0.55,

    flirtReceptivity: 0.45,
    trustBuildRate: 0.9,
    trustErodeRate: 1.0,
    grudgeDays: 4,
  },

  Akiko: {
    affectionSensitivity: 0.8,

    empathy: 0.85,

    conflictActivation: 0.15,

    threatSensitivity: 0.6,

    boredomIntolerance: 0.2,

    playSensitivity: 0.55,

    roughPlayAppetite: 0.15,

    assertiveness: 0.2,

    interruptionTolerance: 0.55,

    setbackSensitivity: 0.6,

    initiative: 0.15,

    deference: 0.8,

    dominance: 0.1,

    flirtReceptivity: 0.55,
    trustBuildRate: 0.7,
    trustErodeRate: 0.85,
    grudgeDays: 12,
  },

  Sap: {
    affectionSensitivity: 0.75,
    empathy: 0.7,
    conflictActivation: 0.55,
    threatSensitivity: 0.3,
    boredomIntolerance: 0.8,
    playSensitivity: 0.9,

    roughPlayAppetite: 0.85,

    assertiveness: 0.75,

    interruptionTolerance: 0.5,

    setbackSensitivity: 0.35,

    initiative: 0.85,

    deference: 0.4,

    dominance: 0.25,

    flirtReceptivity: 0.65,
    trustBuildRate: 1.15,
    trustErodeRate: 1.0,
    grudgeDays: 2,
  },

  Darek: {
    affectionSensitivity: 0.65,
    empathy: 0.8,
    conflictActivation: 0.25,
    threatSensitivity: 0.25,
    boredomIntolerance: 0.4,
    playSensitivity: 0.7,
    roughPlayAppetite: 0.5,

    assertiveness: 0.6,

    interruptionTolerance: 0.7,
    setbackSensitivity: 0.3,
    initiative: 0.55,
    deference: 0.45,

    dominance: 0.55,

    flirtReceptivity: 0.75,
    trustBuildRate: 1.0,
    trustErodeRate: 0.9,
    grudgeDays: 2,
  },

  Ember: {
    affectionSensitivity: 0.85,
    empathy: 0.95,
    conflictActivation: -0.3,
    threatSensitivity: 0.3,
    boredomIntolerance: 0.1,
    playSensitivity: 0.45,

    roughPlayAppetite: -0.25,

    assertiveness: 0.25,

    interruptionTolerance: 0.35,

    setbackSensitivity: 0.7,

    initiative: 0.5,

    deference: 0.6,

    dominance: 0.55,

    flirtReceptivity: 0.3,
    trustBuildRate: 0.9,
    trustErodeRate: 0.75,
    grudgeDays: 6,
  },

  Andrea: {
    affectionSensitivity: 0.45,
    empathy: 0.5,
    conflictActivation: 0.65,

    assertiveness: 0.85,
    threatSensitivity: 0.6,
    boredomIntolerance: 0.65,
    playSensitivity: 0.6,
    roughPlayAppetite: 0.7,

    interruptionTolerance: -0.55,

    setbackSensitivity: 0.8,

    initiative: 0.3,

    deference: 0.12,

    dominance: 0.85,

    flirtReceptivity: 0.45,
    trustBuildRate: 0.6,
    trustErodeRate: 1.2,
    grudgeDays: 21,
  },

  Maze: {
    affectionSensitivity: 0.7,
    empathy: 0.7,
    conflictActivation: 0.8,

    assertiveness: 0.45,
    threatSensitivity: 0.7,
    boredomIntolerance: 0.95,
    playSensitivity: 0.75,
    roughPlayAppetite: 0.9,
    interruptionTolerance: -0.2,

    setbackSensitivity: 0.75,

    initiative: 0.9,

    deference: 0.25,

    dominance: 0.35,

    flirtReceptivity: 0.5,
    trustBuildRate: 1.1,
    trustErodeRate: 1.15,
    grudgeDays: 4,
  },
};

export function deriveTemperament(config: EmotionConfig): Temperament {
  const warmth = config.baseline.warmth / 100;
  const guard = config.baseline.guard / 100;
  const energy = config.baseline.energy / 100;
  const playfulness = config.baseline.playfulness / 100;

  return {
    affectionSensitivity: warmth,
    empathy: 0.5,
    conflictActivation: 0,
    threatSensitivity: guard,
    boredomIntolerance: 0.5 * energy,
    playSensitivity: playfulness,

    roughPlayAppetite: 0,

    interruptionTolerance: 0,

    assertiveness: 0.7,

    setbackSensitivity: 0.5,

    initiative: 0.35,

    deference: 0.4,

    dominance: 0.3,

    flirtReceptivity: 0.3,
    trustBuildRate: 1 - 0.5 * guard,
    trustErodeRate: 1,
    grudgeDays: 5,
  };
}

export function hasPlayfulDynamic(closeness: number): boolean {
  return closeness > 25;
}

const STATED: Record<string, Partial<Temperament>> = {};

export function temperamentFor(
  companionName: string | null | undefined,
  config: EmotionConfig,
): Temperament {
  const authored = companionName ? TEMPERAMENTS[companionName] : undefined;
  if (authored) return authored;
  return {
    ...deriveTemperament(config),
    ...(companionName ? STATED[companionName] : undefined),
  };
}
