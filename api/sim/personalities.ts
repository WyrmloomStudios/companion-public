import { EmotionConfig } from '../src/emotion/emotion.engine';

export interface Personality {
  name: string;

  note: string;
  config: EmotionConfig;
}

function personality(
  name: string,
  note: string,
  baseline: EmotionConfig['baseline'],
  decayRate: EmotionConfig['decayRate'],
): Personality {
  return { name, note, config: { baseline, decayRate } };
}

export const PERSONALITIES: Personality[] = [
  personality(
    'Sap',
    'chaotic, unfiltered, high energy',
    {
      warmth: 50,
      energy: 58,
      guard: 28,
      playfulness: 58,
      frustration: 15,
      valence: 58,
      intensity: 48,
      inhibition: 25,
    },
    {
      warmth: 0.06,
      energy: 0.1,
      guard: 0.01,
      playfulness: 0.05,
      frustration: 0.08,
      valence: 0.05,
      intensity: 0.09,
      inhibition: 0.02,
    },
  ),
  personality(
    'Ember',
    'warm, patient, protective',
    {
      warmth: 55,
      energy: 35,
      guard: 32,
      playfulness: 42,
      frustration: 10,
      valence: 60,
      intensity: 35,
      inhibition: 45,
    },
    {
      warmth: 0.03,
      energy: 0.05,
      guard: 0.015,
      playfulness: 0.05,
      frustration: 0.06,
      valence: 0.04,
      intensity: 0.08,
      inhibition: 0.02,
    },
  ),
  personality(
    'Andrea',
    'free-spirited, unpredictable — identical config to Maze',
    {
      warmth: 40,
      energy: 60,
      guard: 45,
      playfulness: 50,
      frustration: 18,
      valence: 52,
      intensity: 52,
      inhibition: 20,
    },
    {
      warmth: 0.04,
      energy: 0.09,
      guard: 0.025,
      playfulness: 0.06,
      frustration: 0.07,
      valence: 0.05,
      intensity: 0.08,
      inhibition: 0.02,
    },
  ),
  personality(
    'Maze',
    'same baselines as Andrea — only the temperament differs',
    {
      warmth: 40,
      energy: 60,
      guard: 45,
      playfulness: 50,
      frustration: 18,
      valence: 52,
      intensity: 52,
      inhibition: 20,
    },
    {
      warmth: 0.04,
      energy: 0.09,
      guard: 0.025,
      playfulness: 0.06,
      frustration: 0.07,
      valence: 0.05,
      intensity: 0.08,
      inhibition: 0.02,
    },
  ),
  personality(
    'Balanced',
    'not a real companion — the default config, to exercise the unused branch',
    {
      warmth: 50,
      energy: 45,
      guard: 35,
      playfulness: 48,
      frustration: 12,
      valence: 50,
      intensity: 45,
      inhibition: 50,
    },
    {
      warmth: 0.05,
      energy: 0.08,
      guard: 0.02,
      playfulness: 0.06,
      frustration: 0.07,
      valence: 0.05,
      intensity: 0.1,
      inhibition: 0.03,
    },
  ),
];

export function findPersonality(name: string): Personality | undefined {
  return PERSONALITIES.find((p) => p.name.toLowerCase() === name.toLowerCase());
}
