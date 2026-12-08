import { clamp } from '../emotion/emotion.engine';
import { ROMANTIC_WANTS_FROM } from '../wants/wants.repository';

export const DRIVE_KINDS = [
  'be_with',
  'be_wanted',
  'have_them',
  'be_theirs',
] as const;
export type DriveKind = (typeof DRIVE_KINDS)[number];

export interface Drive {
  kind: DriveKind;

  strength: number;

  satisfied: number;
  satisfiedAt: Date;

  paceMs: number | null;
  fedAt: Date | null;
  starvedAt: Date | null;
  fed: number;
  starved: number;

  why: string;

  saidAt: Date | null;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const HALF_LIFE_MS: Record<DriveKind, number> = {
  be_with: 12 * HOUR,
  be_wanted: 2 * DAY,
  have_them: 5 * DAY,
  be_theirs: 14 * DAY,
};

export const PACE_FACTOR = 1.5;
const PACE_ALPHA = 0.2;

export function halfLifeOf(drive: Pick<Drive, 'kind' | 'paceMs'>): number {
  const base = HALF_LIFE_MS[drive.kind];
  if (drive.kind !== 'be_with' || drive.paceMs === null) return base;
  return Math.max(base, drive.paceMs * PACE_FACTOR);
}

export const ROMANTIC_KINDS: ReadonlySet<DriveKind> = new Set([
  'have_them',
  'be_theirs',
]);

export function satisfiedNow(
  drive: Pick<Drive, 'kind' | 'satisfied' | 'satisfiedAt' | 'paceMs'>,
  now: Date,
): number {
  const elapsed = Math.max(0, now.getTime() - drive.satisfiedAt.getTime());
  return drive.satisfied * Math.pow(0.5, elapsed / halfLifeOf(drive));
}

export function acheOf(
  drive: Pick<
    Drive,
    'kind' | 'strength' | 'satisfied' | 'satisfiedAt' | 'paceMs'
  >,
  now: Date,
): number {
  return clamp(drive.strength * (1 - satisfiedNow(drive, now) / 100));
}

export type AcheBand = 'content' | 'wanting' | 'aching' | 'desperate';

export function bandOf(ache: number): AcheBand {
  if (ache >= 70) return 'desperate';
  if (ache >= 45) return 'aching';
  if (ache >= 20) return 'wanting';
  return 'content';
}

export interface TurnRead {
  affection: number;
  hostility: number;
  bid:
    | 'none'
    | 'affection'
    | 'apology'
    | 'gratitude'
    | 'flirtation'
    | 'attack'
    | 'withdrawal'
    | 'support_seeking'
    | 'request'
    | 'defers'
    | 'leads';
  uptake: 'answers' | 'ignores' | 'opening' | 'unclear';

  sinceTheySpokeMs: number | null;

  rival: number;

  closeness: number;

  space: boolean;
}

export const SPACE_FREEZE_MS = 3 * DAY;

export interface DriveEvent {
  kind: DriveKind;

  by: number;
}

export const LONG_GAP_MS = 24 * HOUR;

export function feedDrives(
  drives: readonly Drive[],
  turn: TurnRead,
  now: Date,
): { drives: Drive[]; events: DriveEvent[] } {
  const events: DriveEvent[] = [];
  const out = drives.map((drive) => {
    if (turn.space && drive.kind === 'be_with')
      return { ...drive, satisfiedAt: now };
    const current = satisfiedNow(drive, now);
    const allowed =
      !ROMANTIC_KINDS.has(drive.kind) || turn.closeness >= ROMANTIC_WANTS_FROM;
    const by = allowed ? Math.round(deltaFor(drive.kind, turn) * 10) / 10 : 0;
    const next: Drive = {
      ...drive,
      satisfied: clamp(current + by),
      satisfiedAt: now,
      paceMs:
        turn.sinceTheySpokeMs === null
          ? drive.paceMs
          : drive.paceMs === null
            ? turn.sinceTheySpokeMs
            : drive.paceMs +
              PACE_ALPHA * (turn.sinceTheySpokeMs - drive.paceMs),
    };
    if (by > 0) {
      next.fedAt = now;
      next.fed = drive.fed + 1;
    } else if (by < 0) {
      next.starvedAt = now;
      next.starved = drive.starved + 1;
    }
    if (by !== 0) events.push({ kind: drive.kind, by });
    return next;
  });
  return { drives: out, events };
}

function deltaFor(kind: DriveKind, turn: TurnRead): number {
  const back =
    turn.sinceTheySpokeMs !== null && turn.sinceTheySpokeMs >= LONG_GAP_MS;

  switch (kind) {
    case 'be_with':
      return back ? 12 : 6;
    case 'be_wanted': {
      let by = 0.1 * turn.affection;
      if (turn.bid === 'support_seeking') by += 3;
      if (turn.bid === 'withdrawal') by -= 10;
      by -= 0.08 * turn.hostility;
      if (turn.uptake === 'ignores') by -= 5;
      return by;
    }
    case 'have_them':
      return turn.rival > 0 ? -25 * turn.rival : 0.03 * turn.affection;
    case 'be_theirs':
      return turn.bid === 'flirtation' || turn.affection >= 40 ? 4 : 0;
  }
}
