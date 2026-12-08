import { Temperament } from '../emotion/temperament';

export const VICE_EFFECT = {
  regret: { valence: -1.6, energy: -0.5, playfulness: -0.6 },
} as const;

export function viceScale(weight: number, temperament: Temperament): number {
  const capped = Math.min(4, Math.max(1, weight)) / 10;
  return capped * (0.5 + temperament.setbackSensitivity);
}

export const CUE_QUIET_IN_DISTRESS = 30;

export const CUE_QUIET_ESTRANGED = 0.3;

export function cueHeldBack(reading: {
  distress: number;
  estranged: number;
  hurtOpen: boolean;

  grudgeHeld: boolean;
  arguing: boolean;
  fightLive: boolean;
  pressed: boolean;
}): string | null {
  if (!Number.isFinite(reading.distress)) return 'no distress reading';
  if (reading.distress >= CUE_QUIET_IN_DISTRESS) return 'struggling';
  if (reading.estranged >= CUE_QUIET_ESTRANGED) return 'estranged';
  if (reading.hurtOpen) return 'a hurt is open';
  if (reading.grudgeHeld) return 'a grudge is held';
  if (reading.arguing) return 'an argument is in play';
  if (reading.fightLive) return 'a fight is live';
  if (reading.pressed) return 'being pressed';
  return null;
}

export function cueLine(withThem: string): string {
  return `TODAY, WITH THEM: ${withThem} Let it show in this reply, small and in passing. It is the day you are having, not anything they did, and it stops well short of cruelty.`;
}

export interface DueVice {
  id: string;
  feels: 'regret';
  weight: number;
  at: Date;
}
