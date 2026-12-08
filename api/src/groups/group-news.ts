import { Random } from '../chat/texting';
import { Temperament } from '../emotion/temperament';
import {
  COMPANION_UP_FROM,
  COMPANION_UP_UNTIL,
  COOLDOWN_MS,
  lifeNewsUrge,
  NEWS_KEEPS_MS,
  NOT_AFTER_HOUR,
  NOT_BEFORE_HOUR,
  SETTLE_MS,
  SPACE_MS,
  FINISHED,
  UntoldEvent,
  UntoldLifeChange,
  urge,
  WORTH_A_MESSAGE,
} from '../initiation/initiation.decide';

export const GROUP_SHARE = 0.5;

export const GROUP_NEWS_GAP_MS = 20 * 60 * 60 * 1000;

export const GROUP_ALIVE_MS = 14 * 24 * 60 * 60 * 1000;

export interface GroupNewsInput {
  companionIsResting: boolean;

  companionHour: number;

  hourForThem: number;
  muted: boolean;

  askedForSpaceMs: number | null;

  estrangement: number;

  dmUnanswered: boolean;

  sinceDmMs: number | null;

  sinceLastInitiationMs: number | null;

  untold: UntoldEvent[];

  untoldLife: UntoldLifeChange[];
  temperament: Temperament;
  state: {
    energy: number;
    warmth: number;
    guard: number;
    inhibition: number;
  };
}

export interface GroupStanding {
  groupId: string;

  sinceLastLineMs: number | null;

  userLineUnanswered: boolean;

  sinceUserWroteMs: number | null;

  sinceNewsMs: number | null;
}

export interface GroupNews {
  reason: 'daily_event' | 'life_news';
  eventId: string | null;

  dedupeKey: string;

  because: string;
}

export function newsGoesTo(
  userLastDmAt: Date | null,
  userLastGroupTextAt: Date | null,
): 'dm' | 'group' {
  if (!userLastGroupTextAt) return 'dm';
  if (!userLastDmAt) return 'group';
  return userLastGroupTextAt > userLastDmAt ? 'group' : 'dm';
}

export function blockedFromNews(input: GroupNewsInput): string | null {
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
  if (input.estrangement >= FINISHED) {
    return 'the companion is finished with them';
  }
  if (input.dmUnanswered) {
    return 'their last one-to-one message is unanswered';
  }
  if (input.sinceDmMs !== null && input.sinceDmMs < SETTLE_MS) {
    return 'they are talking one-to-one';
  }
  if (
    input.sinceLastInitiationMs !== null &&
    input.sinceLastInitiationMs < COOLDOWN_MS
  ) {
    return 'the companion reached out recently';
  }
  return null;
}

export function groupBlockedBy(group: GroupStanding): string | null {
  if (group.sinceLastLineMs === null) return 'nobody has said anything there';
  if (
    group.sinceUserWroteMs === null ||
    group.sinceUserWroteMs > GROUP_ALIVE_MS
  ) {
    return 'the user has not written there lately';
  }
  if (group.userLineUnanswered) return "the user's line there is unanswered";
  if (group.sinceLastLineMs < SETTLE_MS) return 'the group is talking';
  if (group.sinceNewsMs !== null && group.sinceNewsMs < GROUP_NEWS_GAP_MS) {
    return 'news dropped there recently';
  }
  return null;
}

export function decideGroupNews(
  input: GroupNewsInput,
  random: Random,
): GroupNews | null {
  if (blockedFromNews(input) !== null) return null;

  const change = input.untoldLife.find((c) => c.agoMs <= NEWS_KEEPS_MS);
  if (change) {
    if (random() < lifeNewsUrge(input) * GROUP_SHARE) {
      return {
        reason: 'life_news',
        eventId: null,
        dedupeKey: `life:${change.id}`,
        because: change.what,
      };
    }
    return null;
  }

  const worth = input.untold.filter(
    (e) => e.emotionalWeight >= WORTH_A_MESSAGE,
  );
  if (!worth.length) return null;
  const event = worth.reduce((best, next) =>
    next.emotionalWeight > best.emotionalWeight ? next : best,
  );
  if (random() < urge(event, input) * GROUP_SHARE) {
    return {
      reason: 'daily_event',
      eventId: event.id,
      dedupeKey: event.id,
      because: event.activity,
    };
  }
  return null;
}

export function groupFor<T extends GroupStanding>(
  groups: readonly T[],
): T | null {
  return groups.find((g) => groupBlockedBy(g) === null) ?? null;
}

export function groupNewsLine(because: string): string {
  return `Nothing prompted this: you have news for the group -- ${because.replace(/\.$/, '')}. Drop it in the way you would in a group chat, short, as yourself. Don't announce that you're reaching out, and don't apologise for it.`;
}
