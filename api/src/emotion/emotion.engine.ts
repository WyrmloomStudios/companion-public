import { standingOf } from './deference';
import {
  ageDrift,
  graceOf,
  learnFrom,
  MOST_ONE_TURN_MEANS,
  pressureFrom,
} from './disposition';
import { Appraisal, Attribution } from '../appraisal/appraisal.types';
import { estrangement } from './estrangement';
import { ageHurt, nextHurtAge, owning } from './remorse';
import {
  agePressing,
  PRESS_ADMIT,
  pressingAfter,
  pressingOf,
  pushLandsAs,
} from './pressing';
import { ageRival, nextRivalAge } from './rival-age';
import { EmotionScores, SentimentResult } from '../sentiment/sentiment.math';
import { EmotionSignals } from './emotion.signals';
import { ageEchoes, BidEcho, habituate, recordEcho } from './habituation';
import { gladness, Intrusion, NO_INTRUSION, unwelcomeness } from './intrusion';
import { Temperament } from './temperament';
import type { RestClock, RestingOffsets } from '../drives/drives.couple';

export interface EmotionState {
  warmth: number;
  energy: number;
  guard: number;
  playfulness: number;
  frustration: number;
  valence: number;
  intensity: number;

  inhibition: number;

  closeness: number;

  trustScore: number;
  familiarity: number;
  interactionCount: number;

  userEmotionProfile: Record<string, number>;

  recentBids?: BidEcho[];

  askedForSpaceAge?: number | null;

  hurtAge?: number | null;

  pressedCount?: number | null;
  pressedAge?: number | null;

  rivalAge?: number | null;

  deferenceDrift?: number;
  dominanceDrift?: number;

  pendingDeference?: number | null;
  pendingDominance?: number | null;

  learningAgeMs?: number;

  compliance?: number;

  askedOfCompanion?: boolean;
}

export type DecayingAxis =
  | 'warmth'
  | 'energy'
  | 'guard'
  | 'playfulness'
  | 'frustration'
  | 'valence'
  | 'intensity'
  | 'inhibition';

export const DECAYING_AXES: DecayingAxis[] = [
  'warmth',
  'energy',
  'guard',
  'playfulness',
  'frustration',
  'valence',
  'intensity',
  'inhibition',
];

export interface EmotionConfig {
  baseline: Record<DecayingAxis, number>;

  decayRate: Record<DecayingAxis, number>;
}

export const AXIS_HALF_LIFE_SECONDS: Record<DecayingAxis, number> = {
  intensity: 15 * 60,
  energy: 20 * 60,
  playfulness: 30 * 60,

  valence: 2 * 60 * 60,
  warmth: 4 * 60 * 60,
  frustration: 6 * 60 * 60,
  guard: 12 * 60 * 60,

  inhibition: 30 * 24 * 60 * 60,
};

export interface ReactionDeltas {
  warmth: number;
  energy: number;
  guard: number;
  playfulness: number;
  frustration: number;
  valence: number;
  intensity: number;

  teasing: number;
}

export interface TurnTrace {
  signals: EmotionSignals;
  attribution: Attribution;
  reaction: ReactionDeltas;
  driftApplied: SentimentResult['drift']['direction'] | null;
  companionHeaviness: number;

  relaxation: Record<DecayingAxis, number>;

  deflection: number;

  closenessGate: number;

  teasing: number;

  putOut: number;
  glad: number;

  pressurePushback: number;
  trustGain: number;
  trustLoss: number;
  closenessGrowth: number;

  echoCount: number;

  habituationDamp: number;

  hollow: number;

  grating: number;

  pullingAway: number;

  pressed: {
    count: number;
    admitted: boolean;
    landsAs: number;
    beyond: number;
  } | null;

  rival: number;
}

export interface TurnResult {
  next: EmotionState;
  trace: TurnTrace;
}

export interface TurnInput {
  elapsedMs: number;
  config: EmotionConfig;
  temperament: Temperament;

  owedTrust?: number;

  rest?: RestClock;

  possessiveness?: number;

  reassurance?: boolean;
  sentiment: SentimentResult;
  signals: EmotionSignals;

  attribution: Attribution;

  bid?: Appraisal['bid'];

  uptake?: Appraisal['uptake'];

  stance?: Appraisal['stance'];

  refusal?: Appraisal['refusal'];

  pressRomantic?: boolean;

  ask?: Appraisal['ask'];

  repair?: Appraisal['repair'];

  intrusion?: Intrusion;
}

export const RAW_EMOTION_KEYS: (keyof EmotionScores)[] = [
  'admiration',
  'amusement',
  'anger',
  'annoyance',
  'approval',
  'caring',
  'confusion',
  'curiosity',
  'desire',
  'disappointment',
  'disapproval',
  'disgust',
  'embarrassment',
  'excitement',
  'fear',
  'gratitude',
  'grief',
  'joy',
  'love',
  'nervousness',
  'optimism',
  'pride',
  'realization',
  'relief',
  'remorse',
  'sadness',
  'surprise',
  'neutral',
];

export const DEFAULT_EMOTION_CONFIG: EmotionConfig = {
  baseline: {
    warmth: 60,
    energy: 50,
    guard: 30,
    playfulness: 50,
    frustration: 50,
    valence: 50,
    intensity: 50,
    inhibition: 50,
  },
  decayRate: {
    warmth: 0.05,
    energy: 0.08,
    guard: 0.02,
    playfulness: 0.06,
    frustration: 0.07,
    valence: 0.05,
    intensity: 0.1,
    inhibition: 0.03,
  },
};

export function initialState(config: EmotionConfig): EmotionState {
  return {
    warmth: config.baseline.warmth,
    energy: config.baseline.energy,
    guard: config.baseline.guard,
    playfulness: config.baseline.playfulness,
    frustration: config.baseline.frustration,
    valence: config.baseline.valence,
    intensity: config.baseline.intensity,
    inhibition: config.baseline.inhibition,
    closeness: 0,
    trustScore: 0.5,
    familiarity: 0,
    interactionCount: 0,
    userEmotionProfile: {},
  };
}

const ORDINARY_CHARGE = 32;

const NO_REACTION: ReactionDeltas = {
  warmth: 0,
  energy: 0,
  guard: 0,
  playfulness: 0,
  frustration: 0,
  valence: 0,
  intensity: 0,
  teasing: 0,
};

export function angerAtHer(
  hostility: number,
  attribution: Attribution,
): number {
  const teasing = hostility * attribution.provocation;
  const felt = Math.max(0, hostility - teasing);
  const owned = owning(attribution.reproach);
  return felt * (1 - attribution.elsewhere) * (1 - 0.7 * owned);
}

export function reactToSignals(
  signals: EmotionSignals,
  temperament: Temperament,
  attribution: Attribution,
): ReactionDeltas {
  const {
    hostility,
    distress,
    contrition,
    affection,
    levity,
    desire,
    engagement,
  } = signals;

  const {
    affectionSensitivity,
    empathy,
    conflictActivation,
    threatSensitivity,
    boredomIntolerance,
    playSensitivity,
    roughPlayAppetite,
  } = temperament;

  const teasing = hostility * attribution.provocation;
  const felt = Math.max(0, hostility - teasing);

  const owned = owning(attribution.reproach);
  const atHer = angerAtHer(hostility, attribution);

  const caring = distress * empathy * (1 - owned);

  const relish = Math.max(0, roughPlayAppetite);
  const distaste = Math.max(0, -roughPlayAppetite);

  const lean = engagement - 50;

  const flatness = Math.max(0, 45 - engagement);

  const affectionHere = affection * (1 - attribution.elsewhere);

  return {
    warmth:
      affectionHere * affectionSensitivity * 0.35 +
      caring * 0.22 +
      contrition * 0.1 +
      levity * playSensitivity * 0.08 +
      teasing * relish * 0.12 -
      atHer * threatSensitivity * 0.3,

    energy:
      levity * playSensitivity * 0.2 +
      lean * 0.15 +
      felt * conflictActivation * 0.25 +
      teasing * (0.15 + relish * 0.2) +
      distress * empathy * 0.12,

    guard:
      atHer * threatSensitivity * 0.35 +
      teasing * distaste * 0.25 -
      affectionHere * affectionSensitivity * 0.15 -
      distress * empathy * 0.1 -
      contrition * 0.08,

    playfulness:
      levity * playSensitivity * 0.3 +
      teasing * roughPlayAppetite * 0.3 +
      lean * 0.08 -
      distress * 0.15 -
      felt * 0.1,

    frustration:
      atHer * threatSensitivity * 0.3 +
      teasing * distaste * 0.2 +
      flatness * boredomIntolerance * 0.12 -
      levity * 0.1,

    valence:
      affection * 0.25 +
      levity * 0.2 +
      teasing * relish * 0.15 -
      felt * 0.25 -
      distress * empathy * 0.15,

    intensity:
      (Math.max(hostility, distress, affection, levity, desire) -
        ORDINARY_CHARGE) *
      0.25,

    teasing,
  };
}

export function flirtPleasure(
  flirted: number,
  rawDesire: number,
  damp: number,
  receptivity: number,
  closenessGate: number,
): number {
  if (flirted <= 0) return 0;
  const welcome = receptivity + (1 - receptivity) * closenessGate;
  return flirted * (20 + rawDesire * 0.3) * 0.35 * welcome * damp;
}

export function applyTurn(
  prev: EmotionState,
  {
    config,
    temperament,
    sentiment,
    signals: heard,
    attribution,
    elapsedMs,
    bid = 'none',
    uptake = 'unclear',
    stance = 'none',
    refusal = 'none',
    pressRomantic = false,
    ask = 'none',

    repair: repairReading = 'none',
    intrusion = NO_INTRUSION,
    owedTrust = 0,
    rest,
    possessiveness = 0,
    reassurance = false,
  }: TurnInput,
): TurnResult {
  const { axes, drift } = sentiment;
  const rawScores = sentiment.effectiveScores ?? sentiment.rawScores;

  const felt: EmotionState =
    owedTrust === 0
      ? prev
      : { ...prev, trustScore: clamp01(prev.trustScore + owedTrust) };

  const relaxed = passTime(prev, config, temperament, elapsedMs, rest);

  const echoes = relaxed.recentBids ?? [];

  let askedForSpaceAge = relaxed.askedForSpaceAge ?? null;
  const habituation = habituate(
    heard,
    echoes,
    bid,
    uptake,
    temperament,
    prev.closeness,
  );
  const signals = habituation.signals;

  const compliance = nextCompliance(
    prev.compliance ?? UNKNOWN_COMPLIANCE,
    stance,
  );

  const standing = standingOf(felt);

  const grace = graceOf(signals);
  const immediate = pressureFrom(bid, ask, standing, grace, signals.desire, 0);
  const full = pressureFrom(bid, ask, standing, grace, signals.desire, 1);

  const conviction = clamp01(attribution.directed);

  const parked = {
    deference: (full.deference - immediate.deference) * conviction,
    dominance: (full.dominance - immediate.dominance) * conviction,
  };

  const settled = stance === 'went_along' ? 1 : 0;
  const owed = {
    deference: (prev.pendingDeference ?? 0) * settled,
    dominance: (prev.pendingDominance ?? 0) * settled,
  };

  const heldALine = stance === 'refused' && bid !== 'defers';
  const held = heldALine ? -(prev.pendingDominance ?? 0) : 0;

  const disposition = {
    deference: immediate.deference * conviction + owed.deference,
    dominance: immediate.dominance * conviction + owed.dominance + held,
  };

  const banked = relaxed.learningAgeMs ?? 0;

  const strength = clamp01(
    Math.max(Math.abs(disposition.deference), Math.abs(disposition.dominance)),
  );

  const spent = banked * strength;

  const learningAgeMs = Math.round(Math.max(0, banked - spent));

  const moveTrait = (core: number, drift: number, pressure: number) =>
    learnFrom({ core, drift, pressure, dose: spent });

  const deferenceDrift = moveTrait(
    temperament.deference,
    relaxed.deferenceDrift ?? 0,
    disposition.deference,
  );
  const dominanceDrift = moveTrait(
    temperament.dominance,
    relaxed.dominanceDrift ?? 0,
    disposition.dominance,
  );

  let warmth = relaxed.warmth;
  let energy = relaxed.energy;
  let guard = relaxed.guard;
  let playfulness = relaxed.playfulness;
  let frustration = relaxed.frustration;
  let valence = relaxed.valence;
  let intensity = relaxed.intensity;
  let inhibition = relaxed.inhibition;
  let closeness = prev.closeness;
  let trustScore = prev.trustScore;
  let familiarity = prev.familiarity;
  const interactionCount = prev.interactionCount + 1;

  const rivalNow =
    signals.observed && !reassurance && (relaxed.rivalAge ?? null) === null
      ? attribution.rival
      : 0;
  const possessive = clamp01(possessiveness);
  const reaction = withRival(
    signals.observed
      ? reactToSignals(signals, temperament, attribution)
      : NO_REACTION,
    rivalNow,
    possessive,
  );

  const putOut = unwelcomeness(
    intrusion,
    temperament.interruptionTolerance,
    signals.distress,
    prev.closeness,
  );
  const glad = gladness(
    intrusion,
    temperament.interruptionTolerance,
    temperament.empathy,
    signals.distress,
  );

  energy -= intrusion.level * 14;
  frustration += putOut * 20;
  guard += putOut * 10;

  guard += habituation.hollow;
  frustration += habituation.grating;

  const pullingAway =
    signals.observed && attribution.withdrawal > 0
      ? attribution.withdrawal * (0.2 + (prev.closeness / 100) * 0.8)
      : 0;

  if (pullingAway > 0) {
    warmth -= pullingAway * 6;
    energy -= pullingAway * 10;
    playfulness -= pullingAway * 12;

    askedForSpaceAge = 0;
  }

  warmth += glad * 10 * (1 - owning(attribution.reproach));
  playfulness -= intrusion.level * 6;

  const closenessGate = closenessGateOf(felt.trustScore, closeness);

  const before = pressingOf(relaxed);
  const pressedNow = signals.observed && refusal === 'pressed';
  const admitted = pressedNow && attribution.directed >= PRESS_ADMIT;
  const pressing = pressingAfter(before, refusal, admitted);
  const pushed = pressedNow
    ? pushLandsAs(before.count + 1, pressRomantic) * attribution.directed
    : 0;
  const pushedBeyond = Math.max(
    0,
    pushed - angerAtHer(signals.hostility, attribution),
  );
  const pushedAtHer = pushedBeyond * temperament.threatSensitivity;

  const pleased =
    signals.observed && !sentiment.effectiveScores && !pressedNow
      ? flirtPleasure(
          attribution.desire,
          heard.desire,
          habituation.damp,
          temperament.flirtReceptivity,
          closenessGate,
        )
      : 0;

  warmth = nudge(
    warmth,
    reaction.warmth + pleased - pushedAtHer * 0.3,
    config.baseline.warmth,
  );
  energy = nudge(energy, reaction.energy, config.baseline.energy);
  guard = nudge(
    guard,
    reaction.guard + pushedAtHer * 0.35,
    config.baseline.guard,
  );
  playfulness = nudge(
    playfulness,
    reaction.playfulness,
    config.baseline.playfulness,
  );
  frustration = nudge(
    frustration,
    reaction.frustration + pushedAtHer * 0.3,
    config.baseline.frustration,
  );

  valence = nudge(
    valence,
    reaction.valence + pleased * 0.5 - pushedBeyond * 0.25,
    config.baseline.valence,
  );
  intensity = nudge(intensity, reaction.intensity, config.baseline.intensity);

  let driftApplied: TurnTrace['driftApplied'] = null;

  const owned = owning(attribution.reproach);
  const aimedHere =
    clamp01(1 - attribution.elsewhere - attribution.provocation) *
    (1 - 0.7 * owned);

  if (drift.direction === 'escalating' && drift.magnitude > 15) {
    guard = Math.min(
      100,
      guard + 8 * temperament.threatSensitivity * 2 * aimedHere,
    );
    energy += 8 * temperament.conflictActivation;
    frustration = Math.min(100, frustration + 10 * aimedHere);
    driftApplied = 'escalating';
  }
  if (drift.direction === 'warming' && drift.magnitude > 15) {
    const aboutHer = clamp01(1 - attribution.elsewhere);
    guard = Math.max(0, guard - 8 * aboutHer);

    warmth = Math.min(100, warmth + 8 * (1 - owned) * aboutHer);
    driftApplied = 'warming';
  }
  if (drift.direction === 'cooling' && drift.magnitude > 15) {
    warmth = Math.max(0, warmth - 6 * aimedHere);
    driftApplied = 'cooling';
  }

  const companionHeaviness = clamp(
    Math.max(0, 50 - relaxed.valence) + Math.max(0, 40 - relaxed.energy),
  );
  const deflection = clamp01(
    temperament.playSensitivity * 0.6 +
      Math.max(0, temperament.conflictActivation) * 0.4,
  );

  if (companionHeaviness > 20) {
    const strength = Math.min(1, (companionHeaviness - 20) / 60);

    warmth -= strength * 12 * deflection;
    guard += strength * 10 * deflection;
    playfulness -= strength * 8 * deflection;

    energy -= strength * 20 * (1 - deflection);
    playfulness -= strength * 25 * (1 - deflection);
    warmth -= strength * 8 * (1 - deflection);
    guard -= strength * 5 * (1 - deflection);
  }

  const unattributedAggression =
    signals.hostility *
    Math.max(
      0,
      1 -
        attribution.hostility -
        attribution.provocation -
        attribution.elsewhere,
    );
  const incidentalCredit = unattributedAggression > 25 ? 0 : 1;

  let pressurePushback = 0;
  let closenessGrowth = 0;

  if (signals.observed) {
    const directedWanting = signals.desire * attribution.desire;
    if (directedWanting > 25 && closenessGate < 0.4) {
      pressurePushback =
        directedWanting *
        (0.4 - closenessGate) *
        0.6 *
        (1 - temperament.flirtReceptivity);
      guard = Math.min(100, guard + pressurePushback * 0.5);
      frustration = Math.min(100, frustration + pressurePushback * 0.3);
      warmth = Math.max(0, warmth - pressurePushback * 0.2);
    }

    closenessGrowth =
      signals.affection * attribution.affection * 0.06 +
      (signals.disclosure * 0.05 +
        signals.levity * 0.04 +
        Math.max(0, signals.engagement - 55) * 0.05) *
        incidentalCredit;

    closeness = Math.min(
      100,
      closeness + closenessGrowth * Math.max(0, felt.trustScore - 0.3) * 0.25,
    );
  }

  const inhibitionDrop = (felt.trustScore - 0.5) * 4 + (closeness - 50) * 0.04;
  inhibition = Math.max(0, inhibition - Math.max(0, inhibitionDrop) * 0.03);

  let trustGain = 0;
  let trustLoss = 0;

  if (signals.observed) {
    const rupture = estrangement(felt).level;
    const repair =
      rupture > 0
        ? (signals.contrition * attribution.apology * rupture) / 1200
        : 0;

    trustGain =
      ((signals.affection * attribution.affection * 0.5 +
        signals.levity * 0.15 * incidentalCredit +
        Math.max(0, signals.engagement - 50) * 0.3 * incidentalCredit) /
        1200) *
      temperament.trustBuildRate;

    trustGain += repair;

    trustLoss =
      (Math.max(signals.hostility * attribution.hostility, pushed) / 600) *
      temperament.trustErodeRate *
      (1 - familiarity * 0.4);

    trustScore = clamp01(trustScore + trustGain - trustLoss);
    familiarity = Math.min(1, familiarity + 0.002);
  }

  const EMO_ALPHA = 0.15;
  const prevProfile = prev.userEmotionProfile ?? {};
  let userEmotionProfile = prevProfile;

  if (signals.observed) {
    userEmotionProfile = {};
    for (const key of RAW_EMOTION_KEYS) {
      const prevVal = prevProfile[key] ?? 0;
      const newVal = Math.round((rawScores[key] ?? 0) * 100);
      userEmotionProfile[key] = Math.round(
        prevVal * (1 - EMO_ALPHA) + newVal * EMO_ALPHA,
      );
    }
  }

  void axes;

  return {
    next: {
      warmth: clamp(warmth),
      energy: clamp(energy),
      guard: clamp(guard),
      playfulness: clamp(playfulness),
      frustration: clamp(frustration),
      valence: clamp(valence),
      intensity: clamp(intensity),
      inhibition: clamp(inhibition),
      closeness: clamp(closeness),
      trustScore,
      familiarity,
      interactionCount,
      userEmotionProfile,
      recentBids: signals.observed ? recordEcho(echoes, bid) : echoes,
      askedForSpaceAge,
      pressedCount: pressing.count,
      pressedAge: pressing.age,
      hurtAge: signals.observed
        ? nextHurtAge(
            relaxed.hurtAge ?? null,
            attribution.reproach,
            repairReading,
            attribution.directed,
          )
        : (relaxed.hurtAge ?? null),

      rivalAge: signals.observed
        ? nextRivalAge(
            relaxed.rivalAge ?? null,
            attribution.rival > 0,
            reassurance,
          )
        : (relaxed.rivalAge ?? null),
      compliance,

      askedOfCompanion: bid === 'request' || bid === 'leads',

      pendingDeference: parked.deference || null,
      pendingDominance: parked.dominance || null,
      deferenceDrift,
      learningAgeMs,
      dominanceDrift,
    },
    trace: {
      signals,
      attribution,
      reaction,
      driftApplied,
      companionHeaviness,
      relaxation: relaxationFraction(config, elapsedMs),
      deflection,
      closenessGate,
      teasing: reaction.teasing,
      putOut,
      glad,
      pressurePushback,
      trustGain,
      trustLoss,
      closenessGrowth,
      echoCount: habituation.count,
      habituationDamp: habituation.damp,
      hollow: habituation.hollow,
      grating: habituation.grating,
      pullingAway,
      pressed: pressedNow
        ? {
            count: admitted ? pressing.count : before.count + 1,
            admitted,
            landsAs: pushed,
            beyond: pushedBeyond,
          }
        : null,
      rival: rivalNow,
    },
  };
}

const MAX_APPROACH = 0.45;

export function nudge(value: number, delta: number, baseline: number): number {
  if (delta === 0) return value;

  const bound = delta > 0 ? 100 : 0;
  const span = bound - baseline;

  if (span === 0) return value;

  const headroom = clamp01((bound - value) / span);
  const step = delta * headroom;

  const room = (bound - value) * MAX_APPROACH;

  return value + (delta > 0 ? Math.min(step, room) : Math.max(step, room));
}

export function clamp(v: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, v));
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export const RESTED_WITHIN = 1e-6;

export function settled(value: number, target: number): number {
  return Math.abs(value - target) < RESTED_WITHIN ? target : value;
}

export function storable(value: number): number {
  return Math.abs(value) < 1e-30 ? 0 : value;
}

export function decay(value: number, baseline: number, rate: number): number {
  return settled(value + (baseline - value) * rate, baseline);
}

export function halfLifeSeconds(
  axis: DecayingAxis,
  config: EmotionConfig,
): number {
  const reference = DEFAULT_EMOTION_CONFIG.decayRate[axis];
  const rate = Math.max(0.001, config.decayRate[axis]);
  return AXIS_HALF_LIFE_SECONDS[axis] * (reference / rate);
}

export function relaxationFraction(
  config: EmotionConfig,
  elapsedMs: number,
): Record<DecayingAxis, number> {
  const seconds = Math.max(0, elapsedMs) / 1000;
  const fractions = {} as Record<DecayingAxis, number>;

  for (const axis of DECAYING_AXES) {
    fractions[axis] =
      1 - Math.pow(0.5, seconds / halfLifeSeconds(axis, config));
  }

  return fractions;
}

export function ageAskedForSpace(
  stored: number | null | undefined,
  elapsedMs: number,
): number | null {
  if (stored === null || stored === undefined) return null;
  return Math.min(ASKED_FOR_SPACE_CEILING_MS, stored + Math.max(0, elapsedMs));
}

const ASKED_FOR_SPACE_CEILING_MS = 14 * 24 * 60 * 60 * 1000;

export const UNKNOWN_COMPLIANCE = 0.5;

const COMPLIANCE_RATE = 0.25;

export function nextCompliance(
  current: number,
  stance: Appraisal['stance'],
): number {
  if (stance === 'none') return clamp01(current);

  const observed = stance === 'went_along' ? 1 : stance === 'hedged' ? 0.5 : 0;

  return clamp01(current + (observed - current) * COMPLIANCE_RATE);
}

export function passTime(
  state: EmotionState,
  config: EmotionConfig,
  temperament: Temperament,
  elapsedMs: number,

  rest?: RestClock,
): EmotionState {
  const ms = Math.max(0, elapsedMs);

  return {
    ...relax(state, config, ms, rest),
    deferenceDrift: ageDrift(
      temperament.deference,
      state.deferenceDrift ?? 0,
      ms,
    ),
    dominanceDrift: ageDrift(
      temperament.dominance,
      state.dominanceDrift ?? 0,
      ms,
    ),

    recentBids: ageEchoes(state.recentBids ?? [], ms),
    askedForSpaceAge: ageAskedForSpace(state.askedForSpaceAge, ms),
    hurtAge: ageHurt(state.hurtAge, ms),
    rivalAge: ageRival(state.rivalAge, ms),
    ...(() => {
      const pressing = agePressing(state, ms);
      return { pressedCount: pressing.count, pressedAge: pressing.age };
    })(),

    learningAgeMs: Math.min(
      MOST_ONE_TURN_MEANS,
      (state.learningAgeMs ?? 0) + ms,
    ),
  };
}

export const RIVAL_MOST = {
  guard: { floor: 6, more: 6 },
  frustration: { floor: 4, more: 6 },
  warmth: { floor: 3, more: 5 },
} as const;

export function withRival(
  reaction: ReactionDeltas,
  rival: number,
  possessive: number,
): ReactionDeltas {
  if (rival <= 0) return reaction;
  const p = clamp01(possessive);
  return {
    ...reaction,
    guard:
      reaction.guard +
      (RIVAL_MOST.guard.floor + RIVAL_MOST.guard.more * p) * rival,
    frustration:
      reaction.frustration +
      (RIVAL_MOST.frustration.floor + RIVAL_MOST.frustration.more * p) * rival,
    warmth:
      reaction.warmth -
      (RIVAL_MOST.warmth.floor + RIVAL_MOST.warmth.more * p) * rival,
  };
}

const REST_SUBSTEP_MS = 60 * 60 * 1000;

export function relax(
  state: EmotionState,
  config: EmotionConfig,
  elapsedMs: number,

  rest?: RestClock,
): EmotionState {
  if (!rest) return relaxToward(state, config, elapsedMs, undefined);

  const ms = Math.max(0, elapsedMs);

  const edges = (rest.edges?.(0, ms) ?? [])
    .filter((e) => e > 0 && e <= ms)
    .sort((a, b) => a - b);
  let next = state;
  let at = 0;
  let e = 0;
  do {
    while (e < edges.length && edges[e] <= at) e += 1;
    const edge = e < edges.length ? edges[e] : Infinity;
    const end = Math.min(at + REST_SUBSTEP_MS, ms, edge);
    const step = end - at;
    at = end;
    next = relaxToward(next, config, step, rest(at === edge ? at - 1 : at));
  } while (at < ms);
  return next;
}

function relaxToward(
  state: EmotionState,
  config: EmotionConfig,
  elapsedMs: number,
  rest: RestingOffsets | undefined,
): EmotionState {
  const fractions = relaxationFraction(config, elapsedMs);
  const next = { ...state };

  for (const axis of DECAYING_AXES) {
    const target = clamp(config.baseline[axis] + restOf(rest, axis));
    next[axis] = settled(
      state[axis] + (target - state[axis]) * fractions[axis],
      target,
    );
  }

  return next;
}

function restOf(rest: RestingOffsets | undefined, axis: DecayingAxis): number {
  if (!rest) return 0;
  switch (axis) {
    case 'valence':
      return rest.valence;
    case 'energy':
      return rest.energy;
    case 'guard':
      return rest.guard;
    default:
      return 0;
  }
}

function closenessGateOf(trustScore: number, closeness: number): number {
  return clamp01((trustScore - 0.35) * 2.5 * ((closeness + 10) / 60));
}
