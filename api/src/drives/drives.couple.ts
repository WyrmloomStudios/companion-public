import { acheOf, Drive } from './drives';
import { QUIET_IN_DISTRESS } from './drives.narrate';

export interface RestingOffsets {
  valence: number;
  energy: number;
  guard: number;
}

export const NO_REST: RestingOffsets = {
  valence: 0,
  energy: 0,
  guard: 0,
};

export const REST_MOST = {
  valence: -4,
  energy: -2,

  guard: 3,
} as const;

export interface RestGates {
  distress: number;
}

export function restingOffsets(
  drives: readonly Drive[],
  at: Date,
  gates: RestGates,
): RestingOffsets {
  if (gates.distress >= QUIET_IN_DISTRESS) return NO_REST;

  const ache = (kind: Drive['kind']): number => {
    const drive = drives.find((d) => d.kind === kind);
    return drive ? acheOf(drive, at) / 100 : 0;
  };

  const company = ache('be_with');
  const wanted = ache('be_wanted');

  return {
    valence: plain(REST_MOST.valence * company),
    energy: plain(REST_MOST.energy * company),
    guard: plain(REST_MOST.guard * wanted),
  };
}

function plain(n: number): number {
  return n === 0 ? 0 : n;
}

export type RestClock = ((elapsedMs: number) => RestingOffsets) & {
  edges?: (fromMs: number, toMs: number) => number[];
};

export function restingFrom(
  drives: readonly Drive[],
  from: Date,
  gates: RestGates,
): RestClock {
  const start = from.getTime();
  return (elapsedMs) =>
    restingOffsets(drives, new Date(start + Math.max(0, elapsedMs)), gates);
}

export const AT_BASELINE: RestClock = () => NO_REST;
