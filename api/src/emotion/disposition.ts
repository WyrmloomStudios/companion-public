import { Appraisal } from '../appraisal/appraisal.types';
import { clamp01 } from './emotion.engine';
import { Temperament } from './temperament';

export const DESIRE_IS_ROMANTIC = 35;

const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;

const RATE_PER_HOUR = 0.00175;

const HOUR_MS = 60 * 60 * 1000;

export const MOST_ONE_TURN_MEANS = 6 * HOUR_MS;

const FROM_THE_CLOCK = 0.75;
const FROM_THE_TURN_HOURS = 0.75;

const A_SEPARATE_EXCHANGE = 20 * 60 * 1000;

const MIN_PLASTICITY = 0.15;

export function plasticity(core: number): number {
  const middling = clamp01(1 - Math.abs(core - 0.5) * 2);
  return MIN_PLASTICITY + (1 - MIN_PLASTICITY) * middling;
}

export function drifted(core: number, drift: number): number {
  return clamp01(core + drift);
}

export interface DispositionPressure {
  deference: number;

  dominance: number;
}

export const NO_PRESSURE: DispositionPressure = { deference: 0, dominance: 0 };

export function pressureFrom(
  bid: Appraisal['bid'],
  ask: Appraisal['ask'],
  standing: number,

  grace = 0,

  desire = 0,

  compliance = 1,
): DispositionPressure {
  if (ask === 'romantic' || desire >= DESIRE_IS_ROMANTIC) return NO_PRESSURE;

  if (bid === 'request') {
    if (ask === 'none') return NO_PRESSURE;

    const weight = ask === 'costly' ? 1 : ask === 'real' ? 0.6 : 0.25;

    const lean = Math.max(
      -1,
      Math.min(1, (clamp01(standing) * 0.6 + clamp01(grace) * 0.55) * 2 - 1),
    );

    const wentAlong = clamp01(compliance);
    const accommodating = lean > 0 ? lean * wentAlong : lean;

    return {
      deference: accommodating * weight,

      dominance:
        lean < 0 ? -lean * weight * 0.6 : accommodating * weight * -0.3,
    };
  }

  if (bid === 'defers') {
    return { deference: -0.3 * standing, dominance: 0.8 * standing };
  }

  if (bid === 'leads') {
    const lean = clamp01(standing) * 2 - 1;
    const stood = lean > 0 ? clamp01(compliance) : 1;

    return { deference: lean * 0.3 * stood, dominance: -lean * 0.8 * stood };
  }

  return NO_PRESSURE;
}

export function graceOf(signals: {
  affection: number;
  levity: number;
}): number {
  return clamp01((signals.affection * 0.7 + signals.levity * 0.5) / 55);
}

export function ageDrift(core: number, drift: number, elapsedMs: number) {
  const give = plasticity(core);
  return drift * Math.pow(0.5, (Math.max(0, elapsedMs) * give) / HALF_LIFE_MS);
}

export interface DriftInput {
  core: number;

  drift: number;

  pressure: number;

  dose: number;
}

export function learnFrom(input: DriftInput): number {
  const give = plasticity(input.core);

  const elapsed =
    Math.min(Math.max(0, input.dose), MOST_ONE_TURN_MEANS) / HOUR_MS;

  const ownWeight =
    input.dose >= A_SEPARATE_EXCHANGE
      ? FROM_THE_TURN_HOURS * Math.min(1, Math.abs(input.pressure))
      : 0;
  const hours = elapsed * FROM_THE_CLOCK + ownWeight;

  const moved = input.drift + input.pressure * RATE_PER_HOUR * hours * give;

  return clamp(moved, -input.core, 1 - input.core);
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export function dispositionNow(
  temperament: Temperament,
  deferenceDrift = 0,
  dominanceDrift = 0,
): { deference: number; dominance: number } {
  return {
    deference: drifted(temperament.deference, deferenceDrift),
    dominance: drifted(temperament.dominance, dominanceDrift),
  };
}

const A_LOT = 0.2;

export function howFarMoved(drift: number): number {
  return clamp01(Math.abs(drift) / A_LOT);
}

const WORTH_SAYING = 0.45;

export function describeDrift(
  temperament: Temperament,
  deferenceDrift = 0,
  dominanceDrift = 0,
): string[] {
  const lines: string[] = [];

  const def = howFarMoved(deferenceDrift);
  const dom = howFarMoved(dominanceDrift);

  if (def >= WORTH_SAYING) {
    lines.push(
      deferenceDrift > 0
        ? 'You go along with this one. It stopped being a decision you make each time and became simply what you do with them, so do it, and do not perform a reluctance you no longer feel.'
        : 'You give this one less than you used to. Something in how they ask has worn the willingness out of you, and you are not spending it on them today.',
    );
  }

  if (dom >= WORTH_SAYING) {
    lines.push(
      dominanceDrift > 0
        ? 'You are the one who decides things here. It was not a decision you made, it is how the two of you have settled, so decide -- do not hand it back to them to be polite.'
        : 'This one leads and you let them. Not grudgingly and not as a concession you are still weighing: it is how the two of you work now, and going along with what they have already settled costs you nothing.',
    );
  }

  return lines;
}
