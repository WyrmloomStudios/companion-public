import { Appraisal } from '../appraisal/appraisal.types';
import { EmotionSignals } from './emotion.signals';
import { Temperament } from './temperament';

export const ECHO_HALF_LIFE_MS = 2 * 60 * 60 * 1000;

export const MAX_ECHOES = 12;

const PATTERN_FLOOR = 4;

const IGNORED_FLOOR = 2;

const PRESSURE = 0.9;

const GRATING = 0.5;

const IGNORED_MULTIPLIER = 3;

const MAX_PRESSURE = 6;

const BASE_SATIATION = 0.25;

export interface BidEcho {
  bid: Appraisal['bid'];

  age: number;
}

type SignalChannel = Exclude<keyof EmotionSignals, 'observed'>;

const CHANNEL: Partial<Record<Appraisal['bid'], SignalChannel>> = {
  affection: 'affection',
  gratitude: 'affection',
  flirtation: 'desire',
  apology: 'contrition',
};

const APPROACH: ReadonlySet<Appraisal['bid']> = new Set<Appraisal['bid']>([
  'affection',
  'gratitude',
  'flirtation',
]);

export function satiationRate(
  temperament: Temperament,
  bid: Appraisal['bid'],
): number {
  const boredom = 0.5 + temperament.boredomIntolerance;
  const appetite = APPROACH.has(bid)
    ? 1.4 - temperament.affectionSensitivity
    : 1;
  return BASE_SATIATION * boredom * Math.max(0.1, appetite);
}

export function echoCount(
  echoes: readonly BidEcho[],
  bid: Appraisal['bid'],
): number {
  let count = 0;
  for (const echo of echoes) {
    if (echo.bid !== bid) continue;
    count += Math.pow(0.5, Math.max(0, echo.age) / ECHO_HALF_LIFE_MS);
  }
  return count;
}

export function ageEchoes(
  echoes: readonly BidEcho[],
  elapsedMs: number,
): BidEcho[] {
  const gap = Math.max(0, elapsedMs);
  const aged: BidEcho[] = [];
  for (const echo of echoes) {
    const age = echo.age + gap;

    if (age <= ECHO_HALF_LIFE_MS * 4) aged.push({ bid: echo.bid, age });
  }
  return aged;
}

export interface Habituation {
  signals: EmotionSignals;

  count: number;

  damp: number;

  hollow: number;

  grating: number;
}

export function habituate(
  signals: EmotionSignals,
  echoes: readonly BidEcho[],
  bid: Appraisal['bid'],
  uptake: Appraisal['uptake'],
  temperament: Temperament,
  closeness: number,
): Habituation {
  const channel = CHANNEL[bid];
  const none: Habituation = {
    signals,
    count: 0,
    damp: 1,
    hollow: 0,
    grating: 0,
  };

  if (!channel) return none;

  const count = echoCount(echoes, bid);
  if (count <= 0) return none;

  const damp = 1 / (1 + count * satiationRate(temperament, bid));

  const damped: Habituation = {
    signals: { ...signals, [channel]: signals[channel] * damp },
    count,
    damp,
    hollow: 0,
    grating: 0,
  };

  if (!APPROACH.has(bid)) return damped;

  const ignored = uptake === 'ignores';
  const pressure = Math.min(
    MAX_PRESSURE,
    Math.max(0, count - (ignored ? IGNORED_FLOOR : PATTERN_FLOOR)),
  );
  if (pressure === 0) return damped;

  const familiar = 1 - Math.min(0.6, closeness / 150);

  const irritability = 0.3 + Math.max(0, temperament.conflictActivation);

  return {
    ...damped,
    hollow: pressure * PRESSURE * temperament.threatSensitivity * familiar,
    grating:
      pressure * GRATING * irritability * (ignored ? IGNORED_MULTIPLIER : 1),
  };
}

export function recordEcho(
  echoes: readonly BidEcho[],
  bid: Appraisal['bid'],
): BidEcho[] {
  if (!CHANNEL[bid]) return [...echoes];
  return [...echoes, { bid, age: 0 }].slice(-MAX_ECHOES);
}
