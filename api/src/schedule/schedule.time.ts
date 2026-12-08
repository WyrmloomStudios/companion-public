export const RESTING_ENERGY = 2;

export function blockNow(
  current: { activity: string; energyLevel: number } | null | undefined,
): string | null {
  if (!current || current.energyLevel <= RESTING_ENERGY) return null;
  return current.activity.trim() || null;
}

export const WEEKLY_REDRAW = { weekday: 0, hour: 23 } as const;

export function weekDrawnFor(now: Date): string {
  const at = new Date(now.getTime() + (24 - WEEKLY_REDRAW.hour) * 3_600_000);
  at.setDate(at.getDate() - ((at.getDay() + 6) % 7));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export interface TimeSpan {
  startTime: string;
  endTime: string;
}

export const isOvernight = (block: TimeSpan): boolean =>
  block.endTime < block.startTime;

export function blockCovers(
  block: TimeSpan,
  at: string,
  row: 'today' | 'yesterday',
): boolean {
  const overnight = isOvernight(block);

  if (row === 'yesterday') {
    return overnight && at < block.endTime;
  }

  return overnight
    ? at >= block.startTime
    : at >= block.startTime && at < block.endTime;
}

export function minutesUntilEnd(
  block: TimeSpan,
  at: string,
  row: 'today' | 'yesterday',
): number {
  if (!blockCovers(block, at, row)) return 0;

  const now = minutesOf(at);
  const end = minutesOf(block.endTime);
  const overnight = isOvernight(block);

  if (row === 'yesterday') return Math.max(0, end - now);

  if (overnight) return DAY_MINUTES - now + end;

  return Math.max(0, end - now);
}

const DAY_MINUTES = 24 * 60;

function minutesOf(at: string): number {
  const [hours, minutes] = at.split(':');
  return Number(hours) * 60 + Number(minutes);
}

export interface DayBlock extends TimeSpan {
  dayOfWeek: string;
  isDynamic: boolean;
}

function rangeOf(block: TimeSpan): [number, number] {
  const start = minutesOf(block.startTime);
  const end = minutesOf(block.endTime);
  return [start, isOvernight(block) ? end + DAY_MINUTES : end];
}

export function withoutDisplaced<T extends DayBlock>(
  blocks: readonly T[],
): T[] {
  const drawn = blocks.filter((b) => b.isDynamic);
  if (!drawn.length) return [...blocks];
  return blocks.filter((b) => {
    if (b.isDynamic) return true;
    const [start, end] = rangeOf(b);
    return !drawn.some((d) => {
      if (d.dayOfWeek !== b.dayOfWeek) return false;
      const [dStart, dEnd] = rangeOf(d);
      return dStart < dEnd && start < dEnd && dStart < end;
    });
  });
}

export function secondsUntilTransition(
  at: string,
  current: { block: TimeSpan; row: 'today' | 'yesterday' } | null,
  nextStart: string | null,
): number {
  const ends = current ? minutesUntilEnd(current.block, at, current.row) : null;
  const starts =
    nextStart !== null
      ? Math.max(0, minutesOf(nextStart) - minutesOf(at))
      : null;

  const midnight = DAY_MINUTES - minutesOf(at);
  return (
    Math.min(
      ...[ends, starts, midnight].filter((m): m is number => m !== null),
    ) * 60
  );
}
