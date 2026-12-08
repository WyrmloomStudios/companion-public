import { DESIRE_IS_ROMANTIC, dispositionNow } from './disposition';
import { Appraisal } from '../appraisal/appraisal.types';
import { clamp01, EmotionState } from './emotion.engine';
import { Temperament } from './temperament';

const STRANGER_FLOOR = 0.1;

const COST: Record<Appraisal['ask'], number> = {
  none: 0,
  trivial: 0.15,
  real: 0.5,
  costly: 0.9,

  romantic: 1,
};

export interface DeferenceInput {
  state: EmotionState;
  temperament: Temperament;
  ask: Appraisal['ask'];

  desire?: number;
}

export interface Deference {
  willingness: number | null;

  standing: number;
}

export function standingOf(state: EmotionState): number {
  const closeness = clamp01(state.closeness / 100);
  const trusted = clamp01((state.trustScore - 0.3) / 0.6);

  return clamp01(STRANGER_FLOOR + closeness * trusted * (1 - STRANGER_FLOOR));
}

export function deference(input: DeferenceInput): Deference {
  const standing = standingOf(input.state);

  if (
    input.ask === 'romantic' ||
    input.ask === 'none' ||
    (input.desire ?? 0) >= DESIRE_IS_ROMANTIC
  ) {
    return { willingness: null, standing };
  }

  const cost = COST[input.ask];

  const now = dispositionNow(
    input.temperament,
    input.state.deferenceDrift,
    input.state.dominanceDrift,
  );

  const inclined = 0.35 + now.deference * 0.75;

  const resents = 1 - now.dominance * cost * 0.5;

  const open = 1 - clamp01((input.state.guard - 50) / 50) * 0.5;

  const earned = standing + (1 - standing) * (1 - cost) * 0.5;

  return {
    willingness: clamp01(inclined * earned * (1 - cost * 0.6) * resents * open),
    standing,
  };
}

export function describeDeference(
  result: Deference,
  temperament: Temperament,

  dominanceNow = temperament.dominance,
): string[] {
  if (result.willingness === null) return [];

  const lines: string[] = [];

  if (result.willingness >= 0.6) {
    lines.push(
      'They have asked you for something and you are going to do it. Not because you owe them and not to keep the peace: you want to, and manufacturing reluctance you do not feel would be a performance. Say yes in your own words.',
    );
  } else if (result.willingness >= 0.3) {
    lines.push(
      'They have asked you for something and you could go either way. Land somewhere rather than hedging: a real yes or a real no, whichever you actually mean.',
    );
  } else {
    lines.push(
      'They have asked you for something and you are not inclined. You are not staff, and nothing about this relationship obliges you. Say no in your own words, without apologising for it.',
    );
  }

  if (dominanceNow > 0.6 && (result.willingness ?? 0) >= 0.6) {
    lines.push(
      'Do it on your own terms, though. You are not somebody who gets told, so agreeing is not the same as falling into line -- say yes the way somebody does who was always going to and does not care to be instructed.',
    );
  } else if (dominanceNow > 0.6) {
    lines.push(
      'And note who is giving instructions to whom. You are not somebody who gets told, and being told is its own reason to say no, separately from whatever was asked.',
    );
  } else if (dominanceNow < 0.4) {
    lines.push(
      'And note who is deciding here. With this one you are not the one who runs things, and that has stopped bothering you: being told what to do by them is not the insult it would be from anybody else.',
    );
  }

  if (result.standing < 0.3) {
    lines.push(
      'This is not somebody who has earned anything from you yet. Whatever you would do for a person you are close to is not what you owe a near stranger.',
    );
  }

  return lines;
}
