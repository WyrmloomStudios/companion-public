import { Vice } from '../companions/companion-persona';
import { withoutDisplaced } from '../schedule/schedule.time';

export const DAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;

export const RECENT_DAYS = 3;
export const MAX_RECENT_EVENTS = 12;

export interface PlanBlock {
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  activity: string;
  isRecurring: boolean;

  isDynamic?: boolean;
}

export function weekdayOf(date: string): (typeof DAYS)[number] {
  return DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
}

export function dayPlan(
  blocks: readonly PlanBlock[],
  weekday: string,
): string[] {
  return withoutDisplaced(
    blocks.map((b) => ({ ...b, isDynamic: b.isDynamic ?? false })),
  )
    .filter((b) => b.isRecurring && b.dayOfWeek === weekday)
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
    .map((b) => `${b.startTime}-${b.endTime} ${b.activity}`);
}

const SPEAKS_AS_ITSELF = /\b(I|I'm|I've|I'll|I'd|me|my|mine|myself)\b/;

export function inHerVoice(activity: string): boolean {
  const text = activity.trim();
  if (!/^you\b/i.test(text)) return false;
  return !SPEAKS_AS_ITSELF.test(text);
}

export function begunBy<T extends { startsAt: Date | null }>(
  events: readonly T[],
  at: Date,
): T[] {
  return events.filter(
    (e) => !e.startsAt || e.startsAt.getTime() <= at.getTime(),
  );
}

export function recentDaysBlock(
  previous: readonly { date: string; activity: string }[],
): string {
  if (!previous.length) return '- (nothing recorded)';
  return [...previous]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, MAX_RECENT_EVENTS)
    .map((e) => `- ${e.date}: ${e.activity}`)
    .join('\n');
}

export const VICE_SHARE = 1 / 3;

export function viceToday(
  companionId: string,
  date: string,
  vices: readonly (string | Vice)[] | undefined,
): Vice | null {
  const list = vicesOf(vices);
  if (!list.length) return null;
  const h = fnv1a(`${companionId}:${date}:vice`);
  if ((h % 1000) / 1000 >= VICE_SHARE) return null;
  return list[Math.floor(h / 1000) % list.length];
}

export function vicesOf(vices: readonly (string | Vice)[] | undefined): Vice[] {
  return (vices ?? []).map((one) =>
    typeof one === 'string'
      ? { id: `text:${fnv1a(one).toString(36)}`, text: one, feels: 'regret' }
      : one,
  );
}

export const CUE_SHARE = 1 / 2;

export function cueToday(
  userId: string,
  companionId: string,
  date: string,
  vice: Vice | null,
): boolean {
  if (!vice?.withThem) return false;
  const h = fnv1a(`${userId}:${companionId}:${date}:${vice.id}:cue:v1`);
  return (h % 1000) / 1000 < CUE_SHARE;
}

export function viceLine(vice: Vice | null): string {
  if (!vice) return '';
  return [
    "ONE OF TODAY'S EVENTS SHOWS A FLAW OF THEIRS:",
    vice.text,

    'Exactly one event shows it; the others are an ordinary day with no trace of it.',
    'Show it the ordinary, unglamorous way it really happens, with whatever small cost it has: regret, money, somebody mildly annoyed. Not a crisis, and not a lesson learned.',

    'Give that one event "showsFlaw": true and every other event "showsFlaw": false.',
  ].join('\n');
}

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}
