import { Temperament } from '../emotion/temperament';

const BASE = 0.25;

const CERTAIN_AFTER_MS = 2 * 60 * 60 * 1000;

export interface GlanceInput {
  resting: boolean;

  waitingMs: number;
  temperament: Temperament;

  roll: number;
}

export function glanceRate(input: GlanceInput): number {
  if (input.resting) return 0;

  const restless = 0.6 + input.temperament.boredomIntolerance * 0.8;
  const overdue = Math.min(1, Math.max(0, input.waitingMs) / CERTAIN_AFTER_MS);

  return Math.min(1, BASE * restless + overdue * 0.75);
}

export function glanced(input: GlanceInput): boolean {
  const rate = glanceRate(input);
  return rate > 0 && input.roll < rate;
}
