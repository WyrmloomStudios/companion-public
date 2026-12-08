export interface Undertaking {
  responsibleActor: string;

  basis: string;

  accepted: boolean;

  resolution: string;

  weight: number;

  noticed: boolean;

  attribution: string | null;

  settledAt: Date | null;
}

const MISSED = -0.03;
const KEPT = 0.015;

const ALL_TOGETHER = 0.25;

const FULL_FOR_MS = 14 * 24 * 60 * 60 * 1000;

const FADES_BY_MS = 90 * 24 * 60 * 60 * 1000;

export function trustOwed(
  undertakings: readonly Undertaking[],
  now: number,

  rates?: { build: number; erode: number },
): number {
  let total = 0;
  for (const one of undertakings) {
    const worth = contribution(one, now);
    if (worth === 0) continue;

    const rate = worth < 0 ? rates?.erode : rates?.build;
    total += worth * (rate ?? 1);
  }

  return clamp(total, -ALL_TOGETHER, ALL_TOGETHER);
}

function contribution(one: Undertaking, now: number): number {
  if (one.responsibleActor !== 'user') return 0;

  if (!one.noticed) return 0;

  const base = worth(one.resolution);
  if (base === 0) return 0;
  if (base < 0 && !(one.accepted && one.basis === 'committed')) return 0;

  if (base < 0 && one.attribution !== 'actor') return 0;

  const scale = clamp(one.weight, 0, 1);

  return base * (0.5 + scale * 0.5) * fade(one.settledAt, now);
}

function worth(resolution: string): number {
  if (resolution === 'missed') return MISSED;
  if (resolution === 'fulfilled') return KEPT;
  return 0;
}

function fade(settledAt: Date | null, now: number): number {
  if (!settledAt) return 1;

  const age = now - settledAt.getTime();
  if (age <= FULL_FOR_MS) return 1;
  if (age >= FADES_BY_MS) return 0;

  return 1 - (age - FULL_FOR_MS) / (FADES_BY_MS - FULL_FOR_MS);
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export { ALL_TOGETHER, MISSED, FULL_FOR_MS, FADES_BY_MS };
