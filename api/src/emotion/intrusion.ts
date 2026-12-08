import { ScheduleState } from '../schedule/schedule.service';

export interface Intrusion {
  level: number;

  interrupted: string | null;
}

export const NO_INTRUSION: Intrusion = { level: 0, interrupted: null };

const DROWSY_ENERGY = 2;

export function intrusionOf(state: ScheduleState | null): Intrusion {
  const current = state?.current;
  if (!current || current.energyLevel > DROWSY_ENERGY) return NO_INTRUSION;

  return {
    level: current.energyLevel <= 1 ? 1 : 0.5,
    interrupted: current.activity,
  };
}

export function unwelcomeness(
  intrusion: Intrusion,
  interruptionTolerance: number,
  distress: number,
  closeness: number,
): number {
  if (intrusion.level === 0) return 0;

  const reluctance = Math.max(0, -interruptionTolerance);

  const needed = Math.min(1, distress / 60);

  const forgiven = 1 - Math.min(1, closeness / 100) * 0.5;

  return intrusion.level * reluctance * (1 - needed) * forgiven;
}

export function gladness(
  intrusion: Intrusion,
  interruptionTolerance: number,
  empathy: number,
  distress: number,
): number {
  if (intrusion.level === 0) return 0;

  const doesNotMind = Math.max(0, interruptionTolerance);
  const needed = Math.min(1, distress / 60);

  return intrusion.level * (doesNotMind * 0.5 + empathy * needed * 0.7);
}
