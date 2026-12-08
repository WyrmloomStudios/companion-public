import { asRecord, extractJson } from '../common/untrusted';
import { stableChance } from '../common/stable';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const REFLECTION_WINDOW_MS = 7 * DAY_MS;

export const SHARP_ABOVE = 20;

export const MIN_TURNS = 8;
export const MIN_SHARP = 6;

export const MIN_DAYS = 2;

export const SHARP_SHARE = 0.5;

export const REFLECTED_COOLDOWN_MS = 4 * DAY_MS;

export const QUIET_IN_DISTRESS = 30;
export const QUIET_WHEN_ESTRANGED = 0.3;

export interface TurnMood {
  frustration: number | null;
  at: Date | null;
}

export interface ShortPattern {
  sharp: number;
  days: number;
}

export function shortWithThem(
  turns: readonly TurnMood[],
  restingFrustration: number,
  now: Date,
): ShortPattern | null {
  const recent = turns.filter(
    (t): t is { frustration: number; at: Date } =>
      t.frustration !== null &&
      t.at !== null &&
      now.getTime() - t.at.getTime() <= REFLECTION_WINDOW_MS &&
      t.at.getTime() <= now.getTime(),
  );
  if (recent.length < MIN_TURNS) return null;

  const sharp = recent.filter(
    (t) => t.frustration >= restingFrustration + SHARP_ABOVE,
  );
  const days = new Set(sharp.map((t) => t.at.toISOString().slice(0, 10))).size;
  if (
    sharp.length < MIN_SHARP ||
    days < MIN_DAYS ||
    sharp.length / recent.length < SHARP_SHARE
  ) {
    return null;
  }
  return { sharp: sharp.length, days };
}

export function reflectionToShow(input: {
  pattern: ShortPattern | null;
  reflectedAt: Date | null;
  now: Date;
  distress: number;
  estrangement: number;
}): ShortPattern | null {
  if (!input.pattern) return null;

  if (input.distress >= QUIET_IN_DISTRESS) return null;

  if (input.estrangement >= QUIET_WHEN_ESTRANGED) return null;
  if (
    input.reflectedAt &&
    input.now.getTime() - input.reflectedAt.getTime() < REFLECTED_COOLDOWN_MS
  ) {
    return null;
  }
  return input.pattern;
}

export const OWNS_FROM = 0.3;
export const OWNS_MORE = 0.45;

export function ownsIt(key: string, date: string, empathy: number): boolean {
  const reach = Math.min(1, Math.max(0, empathy));
  return (
    stableChance(`reflection:v1:${key}:${date}`) < OWNS_FROM + OWNS_MORE * reach
  );
}

export function buildReflectionBlock(pattern: ShortPattern | null): string {
  if (!pattern) return '';
  const span = pattern.days >= 4 ? 'most of this week' : 'the last few days';
  return `LOOKING BACK: over ${span} you have been short with them, sharper than you meant, and on more than one day. You have noticed it about yourself, and you want them to know you have.`;
}

export const OWNING =
  /\b(short|snappy|snapped|snippy|sharp|cranky|grumpy|moody|mood|on edge|harsh|bitchy|off lately|been off|taking it out|sorry|apolog\w*|my bad|owe you)\b/i;

export function buildOwnedPrompt(said: string): string {
  return `Over the last few days, somebody has been short with the person they are texting -- sharper than they meant, more than once. This is what they just said to that person:
"""
${said.trim()}
"""

Did they own up to it -- acknowledge that they have been short, snappy, off or hard on that person lately? An apology for something else, a passing "sorry", or talking about a bad week without saying it landed on that person is not owning it.

Return JSON only: {"owned": true} or {"owned": false}`;
}

export function ownedFrom(raw: string): boolean {
  return asRecord(extractJson(raw, 'object'))?.owned === true;
}
