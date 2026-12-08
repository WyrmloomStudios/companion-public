import { Temperament } from '../emotion/temperament';
import { ROMANTIC_WANTS_FROM } from '../wants/wants.repository';
import { Random } from '../chat/texting';

export type InitiationReason =
  | 'daily_event'
  | 'life_news'
  | 'check_in'
  | 'repair'
  | 'follow_up'
  | 'amends'
  | 'asking'
  | 'sharing';

export interface RaisableEpisode {
  expectationId: string;
  conditionId: string;
  episode: string;
  action: string;
  what: string;

  mine: boolean;
  because: 'window_elapsed' | 'needs_clarification';
  said: string | null;
  agoMs: number | null;
}

export interface UntoldEvent {
  id: string;
  activity: string;

  emotionalWeight: number;
}

export interface UntoldLifeChange {
  id: string;

  what: string;

  agoMs: number;
}

export const SPACE_MS = 3 * 24 * 60 * 60 * 1000;

export const FINISHED = 0.7;

const STILL_SORE = 0.15;

const REPAIR_RATE = 0.5;

const AMENDS_KEEPS_MS = 2 * 24 * 60 * 60 * 1000;

const WENT_QUIET_WITHIN_MS = 30 * 60 * 1000;

const STILL_OWNS_IT = 0.3;

const AMENDS_RATE = 0.6;

export interface Wanted {
  id: string;
  shape: string;
  what: string;
  because: string;
  romantic: boolean;
  deadlineHint: string | null;
}

export interface Found {
  id: string;
  url: string;
  title: string;
  host: string;
  provider: string;
  why: string;
}

const SHARING_RATE = 0.6;

const QUIET_BEFORE_CHECKING_MS = 18 * 60 * 60 * 1000;

export const NEWS_KEEPS_MS = 3 * 24 * 60 * 60 * 1000;

const CHECK_IN_RATE = 0.35;

const PHOTO_RATE = 0.22;

const PHOTO_WARMTH = 45;

export interface InitiationInput {
  companionIsResting: boolean;

  companionHour: number;

  muted?: boolean;

  hourForThem: number;

  sinceLastMessageMs: number;

  sinceLastInitiationMs: number | null;

  askedForSpaceMs: number | null;

  theirMessageUnanswered: boolean;

  estrangement: number;

  todayForCompanion: string;

  theyApologised: boolean;

  openHurt?: { id: string; cause: string | null } | null;

  repairFight?: { id: string; summary: string } | null;

  untold: UntoldEvent[];

  untoldLife?: UntoldLifeChange[];

  raisable?: RaisableEpisode;

  hurtMs?: number | null;

  sinceTheySpokeMs?: number | null;

  wanted?: Wanted;

  found?: Found;

  closeness?: number;

  amendsSent?: boolean;

  theySaidSinceHurt?: number;
  temperament: Temperament;
  state: {
    energy: number;
    warmth: number;
    guard: number;
    inhibition: number;
  };
}

export interface Initiation {
  reason: InitiationReason;

  eventId: string | null;

  dedupeKey: string;

  raising?: RaisableEpisode;

  wanting?: Wanted;

  sharing?: Found;

  naming?: {
    hurtId?: string;
    cause?: string | null;
    fightId?: string;
    summary?: string;

    grudgeDays?: number;
  };

  because: string;

  photo: string | null;
}

export const NOT_BEFORE_HOUR = 9;
export const NOT_AFTER_HOUR = 22;

export const COMPANION_UP_FROM = 8;
export const COMPANION_UP_UNTIL = 23;

export const SETTLE_MS = 3 * 60 * 60 * 1000;

export const COOLDOWN_MS = 20 * 60 * 60 * 1000;

export const WORTH_A_MESSAGE = 5;

const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

export function urge(
  event: UntoldEvent,
  input: Pick<InitiationInput, 'temperament' | 'state'>,
): number {
  const { temperament, state } = input;

  const worthTelling = clamp01(
    (event.emotionalWeight - WORTH_A_MESSAGE + 1) / 5,
  );

  const reach =
    0.4 + (state.energy / 100) * 0.35 + clamp01(state.warmth / 100) * 0.25;

  const holdingBack = clamp01((state.guard + state.inhibition) / 200);

  return clamp01(
    temperament.initiative * worthTelling * reach * (1 - holdingBack * 0.6),
  );
}

function lifeNewsWorthSaying(input: InitiationInput): UntoldLifeChange | null {
  return (
    (input.untoldLife ?? []).find((change) => change.agoMs <= NEWS_KEEPS_MS) ??
    null
  );
}

export function lifeNewsUrge(
  input: Pick<InitiationInput, 'temperament' | 'state'>,
): number {
  const { temperament, state } = input;

  const reach =
    0.4 + (state.energy / 100) * 0.35 + clamp01(state.warmth / 100) * 0.25;
  const holdingBack = clamp01((state.guard + state.inhibition) / 200);

  return clamp01(temperament.initiative * reach * (1 - holdingBack * 0.6));
}

const SETTLE_BEFORE_ASKING_MS = 2 * 60 * 60 * 1000;

export function followUpUrge(input: InitiationInput): number {
  const raisable = input.raisable;
  if (!raisable) return 0;

  if (raisable.agoMs !== null && raisable.agoMs < SETTLE_BEFORE_ASKING_MS) {
    return 0;
  }

  const { temperament, state } = input;
  const reach =
    0.4 + (state.energy / 100) * 0.35 + clamp01(state.warmth / 100) * 0.25;
  const holdingBack = clamp01((state.guard + state.inhibition) / 200);

  return clamp01(temperament.initiative * reach * (1 - holdingBack * 0.6));
}

export function blockedBy(input: InitiationInput): string | null {
  if (input.muted) return 'the companion has them muted';

  if (input.companionIsResting) return 'the companion is resting';

  if (
    input.companionHour < COMPANION_UP_FROM ||
    input.companionHour >= COMPANION_UP_UNTIL
  ) {
    return "the middle of the companion's night";
  }

  if (
    input.hourForThem < NOT_BEFORE_HOUR ||
    input.hourForThem >= NOT_AFTER_HOUR
  ) {
    return 'the middle of their night';
  }

  if (input.askedForSpaceMs !== null && input.askedForSpaceMs < SPACE_MS) {
    return 'they asked for space';
  }

  if (input.theirMessageUnanswered) {
    return 'their last message is unanswered';
  }

  if (input.estrangement >= FINISHED)
    return 'the companion is finished with them';

  if (input.sinceLastMessageMs < SETTLE_MS) return 'they spoke recently';

  if (
    input.sinceLastInitiationMs !== null &&
    input.sinceLastInitiationMs < COOLDOWN_MS
  ) {
    return 'the companion reached out recently';
  }

  return null;
}

export function wouldPhotograph(
  event: UntoldEvent,
  input: InitiationInput,
  random: Random,
): boolean {
  if (input.state.warmth < PHOTO_WARMTH) return false;

  const mattered = clamp01((event.emotionalWeight - WORTH_A_MESSAGE + 1) / 5);

  return random() < PHOTO_RATE * mattered;
}

function worthSaying(input: InitiationInput): UntoldEvent | null {
  const worth = input.untold.filter(
    (event) => event.emotionalWeight >= WORTH_A_MESSAGE,
  );
  if (worth.length === 0) return null;

  return worth.reduce((best, next) =>
    next.emotionalWeight > best.emotionalWeight ? next : best,
  );
}

export function repairUrge(input: InitiationInput): number {
  if (!input.theyApologised) return 0;
  if (input.estrangement < STILL_SORE) return 0;

  const { temperament } = input;

  const wantsItOver = clamp01(0.5 - temperament.conflictActivation * 0.5);

  const cares = clamp01(
    temperament.empathy * 0.6 + temperament.affectionSensitivity * 0.4,
  );

  return clamp01(wantsItOver * cares * REPAIR_RATE);
}

export function wentQuietOnIt(input: InitiationInput): boolean {
  const { hurtMs, sinceTheySpokeMs } = input;
  if (hurtMs === null || hurtMs === undefined) return false;
  if (sinceTheySpokeMs === null || sinceTheySpokeMs === undefined) return false;
  return (
    (input.theySaidSinceHurt ?? 0) <= 1 &&
    sinceTheySpokeMs + WENT_QUIET_WITHIN_MS >= hurtMs
  );
}

export function holdsForAmends(input: InitiationInput): boolean {
  return (
    wentQuietOnIt(input) &&
    input.estrangement < STILL_OWNS_IT &&
    (input.amendsSent === true || (input.hurtMs ?? Infinity) <= AMENDS_KEEPS_MS)
  );
}

export function amendsDue(input: InitiationInput): boolean {
  return (
    wentQuietOnIt(input) &&
    !input.amendsSent &&
    (input.hurtMs ?? Infinity) <= AMENDS_KEEPS_MS &&
    input.estrangement < STILL_OWNS_IT
  );
}

export function amendsUrge(input: InitiationInput): number {
  if (!amendsDue(input)) return 0;
  const { temperament, state } = input;
  const cares = clamp01(
    temperament.empathy * 0.6 + temperament.affectionSensitivity * 0.4,
  );
  const reach = 0.4 + clamp01(temperament.initiative) * 0.6;
  const pride = 1 - clamp01(temperament.dominance) * 0.5;
  const fond = 0.5 + clamp01(state.warmth / 100) * 0.5;
  return clamp01(AMENDS_RATE * cares * reach * pride * fond);
}

export function askingUrge(input: InitiationInput): number {
  const wanted = input.wanted;
  if (!wanted) return 0;
  if (wanted.romantic && (input.closeness ?? 0) < ROMANTIC_WANTS_FROM) return 0;

  const { temperament, state } = input;
  const reach =
    0.4 + (state.energy / 100) * 0.35 + clamp01(state.warmth / 100) * 0.25;
  const holdingBack = clamp01((state.guard + state.inhibition) / 200);
  const telling =
    wanted.shape === 'task' || wanted.shape === 'change'
      ? 0.6 + clamp01(temperament.dominance) * 0.4
      : 1;

  return clamp01(
    temperament.initiative * reach * (1 - holdingBack * 0.6) * telling,
  );
}

export function sharingUrge(input: InitiationInput): number {
  if (!input.found) return 0;
  const { temperament, state } = input;
  const reach =
    0.3 + (state.energy / 100) * 0.3 + clamp01(state.warmth / 100) * 0.4;
  const holdingBack = clamp01((state.guard + state.inhibition) / 200);
  return clamp01(
    temperament.initiative * reach * (1 - holdingBack * 0.6) * SHARING_RATE,
  );
}

export function checkInUrge(input: InitiationInput): number {
  const { temperament, state } = input;

  const leads = clamp01(temperament.dominance);
  if (leads < 0.4) return 0;

  const quiet = clamp01(
    (input.sinceLastMessageMs - QUIET_BEFORE_CHECKING_MS) /
      QUIET_BEFORE_CHECKING_MS,
  );
  if (quiet <= 0) return 0;

  const warmth = clamp01(state.warmth / 100);

  return clamp01(leads * quiet * (0.3 + warmth * 0.7) * CHECK_IN_RATE);
}

export function decideInitiation(
  input: InitiationInput,
  random: Random,
): Initiation | null {
  if (blockedBy(input) !== null) return null;

  if (holdsForAmends(input)) {
    if (random() < amendsUrge(input)) {
      return {
        reason: 'amends',
        eventId: null,

        dedupeKey: `amends:${input.todayForCompanion}`,
        because: 'having hurt them',
        ...(input.openHurt
          ? {
              naming: {
                hurtId: input.openHurt.id,
                cause: input.openHurt.cause,
              },
            }
          : {}),

        photo: null,
      };
    }
    return null;
  }

  if (random() < repairUrge(input)) {
    return {
      reason: 'repair',
      eventId: null,
      dedupeKey: `repair:${input.todayForCompanion}`,
      because: 'the thing that went wrong between them',
      ...(input.repairFight
        ? {
            naming: {
              fightId: input.repairFight.id,
              summary: input.repairFight.summary,
              grudgeDays: input.temperament.grudgeDays,
            },
          }
        : {}),

      photo: null,
    };
  }

  const news = lifeNewsWorthSaying(input);
  if (news) {
    if (random() < lifeNewsUrge(input)) {
      return {
        reason: 'life_news',
        eventId: null,

        dedupeKey: `life:${news.id}`,
        because: news.what,
        photo: null,
      };
    }
    return null;
  }

  const raisable = input.raisable;
  if (raisable) {
    if (random() < followUpUrge(input)) {
      return {
        reason: 'follow_up',
        eventId: null,

        dedupeKey: `expect:${raisable.expectationId}:${raisable.episode}`,
        raising: raisable,
        because: raisable.what,
        photo: null,
      };
    }
    return null;
  }

  if (input.wanted && askingUrge(input) > 0) {
    if (random() < askingUrge(input)) {
      return {
        reason: 'asking',
        eventId: null,

        dedupeKey: `want:${input.wanted.id}`,
        wanting: input.wanted,
        because: input.wanted.what,

        photo: null,
      };
    }
    return null;
  }

  const event = worthSaying(input);
  if (event) {
    if (random() < urge(event, input)) {
      return {
        reason: 'daily_event',
        eventId: event.id,
        dedupeKey: event.id,
        because: event.activity,
        photo: wouldPhotograph(event, input, random) ? event.activity : null,
      };
    }
    return null;
  }

  if (input.found) {
    if (random() < sharingUrge(input)) {
      return {
        reason: 'sharing',
        eventId: null,

        dedupeKey: `found:${input.found.id}`,
        sharing: input.found,
        because: `${input.found.title} (${input.found.host})`,

        photo: null,
      };
    }
    return null;
  }

  if (random() < checkInUrge(input)) {
    return {
      reason: 'check_in',
      eventId: null,

      dedupeKey: `check_in:${input.todayForCompanion}`,
      because: 'checking on them',

      photo: null,
    };
  }

  return null;
}
