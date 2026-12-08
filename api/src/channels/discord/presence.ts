import type { Presence } from './discord.gateway';

export interface DayNow {
  resting: boolean;

  activity: string | null;
}

const STATUS_CHARS = 60;

export function presenceFor(day: DayNow | null): Presence {
  if (!day) return { status: 'online' };
  if (day.resting) return { status: 'idle' };
  const activity = (day.activity ?? '').trim();
  if (!activity) return { status: 'online' };
  return { status: 'online', activity: activity.slice(0, STATUS_CHARS) };
}
