export type SearchKind = 'asked' | 'curious' | 'sharing';

export interface Ceiling {
  most: number;

  windowMs: number;
}

export interface Ceilings {
  asked: Ceiling;
  curious: Ceiling;

  sharing: Ceiling;

  everyone: Ceiling;
}

export interface Usage {
  used: number;

  oldestAt: number | null;
}

export type Decision =
  | { ok: true }
  | {
      ok: false;

      reason: 'pair' | 'everyone';

      retryAfterMs: number;
    };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export const DEFAULT_CEILINGS: Ceilings = {
  asked: { most: 40, windowMs: DAY },
  curious: { most: 3, windowMs: WEEK },
  sharing: { most: 3, windowMs: WEEK },
  everyone: { most: 10_000, windowMs: DAY },
};

export function decide(args: {
  kind: SearchKind;
  now: number;

  pair: Usage;

  everyone: Usage;
  ceilings: Ceilings;
}): Decision {
  const { kind, now, pair, everyone, ceilings } = args;

  const own = ceilings[kind];
  if (pair.used >= own.most) {
    return {
      ok: false,
      reason: 'pair',
      retryAfterMs: waitFor(pair, own, now),
    };
  }

  const all = ceilings.everyone;
  if (everyone.used >= all.most) {
    return {
      ok: false,
      reason: 'everyone',
      retryAfterMs: waitFor(everyone, all, now),
    };
  }

  return { ok: true };
}

function waitFor(usage: Usage, ceiling: Ceiling, now: number): number {
  if (usage.oldestAt === null) return ceiling.windowMs;

  const until = usage.oldestAt + ceiling.windowMs - now;
  return until > 0 ? until : 1;
}

export function windowStart(
  kind: SearchKind | 'everyone',
  now: number,
  ceilings: Ceilings,
): number {
  return now - ceilings[kind].windowMs;
}

export function ceilingsFrom(
  env: (key: string) => string | undefined,
  warn: (message: string) => void = () => {},
): Ceilings {
  const read = (key: string, fallback: number): number => {
    const raw = env(key);
    if (raw === undefined || raw.trim() === '') return fallback;

    const value = Number(raw);

    if (Number.isFinite(value) && value <= 0) {
      warn(`${key}="${raw}" disables this ceiling; nothing will be allowed`);
      return 0;
    }

    if (!Number.isFinite(value)) {
      warn(`${key}="${raw}" is not a usable ceiling; using ${fallback}`);
      return fallback;
    }

    return Math.floor(value);
  };

  return {
    asked: {
      most: read('SEARCH_MOST_ASKED_PER_DAY', DEFAULT_CEILINGS.asked.most),
      windowMs: DEFAULT_CEILINGS.asked.windowMs,
    },
    curious: {
      most: read('SEARCH_MOST_CURIOUS_PER_WEEK', DEFAULT_CEILINGS.curious.most),
      windowMs: DEFAULT_CEILINGS.curious.windowMs,
    },
    sharing: {
      most: read('SEARCH_MOST_SHARING_PER_WEEK', DEFAULT_CEILINGS.sharing.most),
      windowMs: DEFAULT_CEILINGS.sharing.windowMs,
    },
    everyone: {
      most: read(
        'SEARCH_MOST_EVERYONE_PER_DAY',
        DEFAULT_CEILINGS.everyone.most,
      ),
      windowMs: DEFAULT_CEILINGS.everyone.windowMs,
    },
  };
}

export const MOST_TOOL_CALLS_PER_TURN = 4;

export const NOTHING_LEFT_TODAY = [
  `You are not going to go and look this up now.`,
  ``,
  `Answer from what you already know. If you do not know, say so plainly`,
  `and ask them about it if you would be curious -- people do not look`,
  `everything up the moment it comes to mind.`,
  ``,
  `Do not mention searching, looking things up, or being unable to. Do not`,
  `apologise.`,
].join('\n');
