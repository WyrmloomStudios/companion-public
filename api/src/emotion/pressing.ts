import { Appraisal } from '../appraisal/appraisal.types';

export const PRESS_FADE_MS = 6 * 60 * 60 * 1000;

export const MUTE_AFTER_PUSHES = 2;

export const PRESS_ADMIT = 0.5;

const LANDS_AS = [40, 60, 80] as const;

const NOT_ROMANTIC = 0.6;

export interface Pressing {
  count: number;

  age: number | null;
}

export function pressingOf(state: {
  pressedCount?: number | null;
  pressedAge?: number | null;
}): Pressing {
  const age = state.pressedAge ?? null;
  const count = state.pressedCount ?? 0;
  return age === null || count <= 0 ? { count: 0, age: null } : { count, age };
}

export function pressingAfter(
  before: Pressing,
  refusal: Appraisal['refusal'],
  admitted: boolean,
): Pressing {
  if (refusal === 'pressed') {
    return admitted ? { count: before.count + 1, age: 0 } : before;
  }
  if (refusal === 'dropped' || refusal === 'granted') {
    return { count: 0, age: null };
  }
  return before;
}

export function agePressing(
  state: { pressedCount?: number | null; pressedAge?: number | null },
  elapsedMs: number,
): Pressing {
  const open = pressingOf(state);
  if (open.age === null) return open;
  const age = open.age + Math.max(0, elapsedMs);
  return age > PRESS_FADE_MS ? { count: 0, age: null } : { ...open, age };
}

export function readsPushes(options?: {
  group?: boolean;
  addressed?: boolean;
}): boolean {
  return !options?.group || options.addressed === true;
}

export function pressingNeedsReading(
  state: { pressedCount?: number | null; pressedAge?: number | null },
  sinceMs: number,
  notRead: boolean,
): boolean {
  return !notRead && agePressing(state, sinceMs).age !== null;
}

export function pushLandsAs(count: number, romantic: boolean): number {
  if (count <= 0) return 0;
  const base = LANDS_AS[Math.min(count, LANDS_AS.length) - 1];
  return romantic ? base : base * NOT_ROMANTIC;
}
