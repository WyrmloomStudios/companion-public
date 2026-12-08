import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import { asInt, asRecord, asTimeZone } from '../common/untrusted';
import { RESTING_ENERGY } from '../schedule/schedule.time';

dayjs.extend(utc);
dayjs.extend(timezone);

const DAY_MS = 24 * 60 * 60 * 1000;

export const MOST_NIGHTS = 21;

export const MOST_DAYS_AHEAD = 60;

export const SOON_DAYS = 14;

export const TRIP_CHANCE = 0.06;

export const TRIP_GAP_DAYS = 45;

export const LEAVES_AT = '09:00';
export const LANDS_AT = '18:00';

export interface Trip {
  id: string;
  place: string;
  timezone: string;
  why: string;
  departsAt: Date;
  returnsAt: Date;
  source: 'life' | 'chat';
}

export interface WeekBlock {
  id: string;
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  activity: string;
  energyLevel: number;
  adherence: number;
  isRecurring: boolean;
  isDynamic: boolean;
}

export function awayActivity(trip: Pick<Trip, 'place' | 'why'>): string {
  return `Away in ${trip.place}, for ${trip.why}`;
}

export function tripWeek<T extends WeekBlock>(
  home: readonly T[],
  trip: Pick<Trip, 'id' | 'place' | 'why'>,
): T[] {
  return home.map((b) =>
    b.energyLevel <= RESTING_ENERGY
      ? b
      : {
          ...b,
          id: `${b.id}:${trip.id}`,
          activity: awayActivity(trip),
          energyLevel: 3,
          adherence: 0.9,
          isDynamic: false,
        },
  );
}

export type Proposed = Omit<Trip, 'id' | 'source'>;

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(/\.$/, '');
  return t && t.length <= max ? t : null;
}

function at(date: string, hhmm: string, zone: string): Date {
  return dayjs.tz(`${date} ${hhmm}`, zone).toDate();
}

export function toDoorTrip(
  value: unknown,
  homeZone: string,
  now: Date,
): Proposed | null {
  const record = asRecord(value);
  if (!record || record.going !== true) return null;
  const place = text(record.place, 80);
  const zone = asTimeZone(record.timezone);
  const why = text(record.why, 120);
  const leavesIn = asInt(record.leaves_in_days, 0, 999);
  const nights = asInt(record.nights, 0, 999);
  if (!place || !zone || !why || leavesIn === null || nights === null) {
    return null;
  }
  if (leavesIn < 2 || leavesIn > 21 || nights < 1 || nights > 14) return null;
  const leaves = dayjs(now).tz(homeZone).add(leavesIn, 'day');
  const back = leaves.add(nights, 'day');
  return {
    place,
    timezone: zone,
    why,
    departsAt: at(leaves.format('YYYY-MM-DD'), LEAVES_AT, homeZone),
    returnsAt: at(back.format('YYYY-MM-DD'), LANDS_AT, homeZone),
  };
}

export function toChatTrip(
  args: Record<string, unknown>,
  homeZone: string,
  now: Date,
): Proposed | { refused: string } {
  const place = text(args.place, 80);
  const zone = asTimeZone(args.timezone);
  const why = text(args.why, 120);
  const leavesOn = typeof args.leaves_on === 'string' ? args.leaves_on : '';
  const backOn = typeof args.back_on === 'string' ? args.back_on : '';
  if (!place) return { refused: 'Say where you are going.' };
  if (!zone) {
    return {
      refused:
        'Give the time zone of the place as an IANA name, like "Europe/Lisbon".',
    };
  }
  if (!why) return { refused: 'Say what the trip is for, in a few words.' };
  const dated = /^\d{4}-\d{2}-\d{2}$/;
  if (!dated.test(leavesOn) || !dated.test(backOn)) {
    return { refused: 'Give both dates as YYYY-MM-DD.' };
  }
  const today = dayjs(now).tz(homeZone).format('YYYY-MM-DD');
  if (leavesOn < today) return { refused: 'That date has already passed.' };
  const ahead = dayjs(leavesOn).diff(dayjs(today), 'day');
  if (ahead > MOST_DAYS_AHEAD) {
    return { refused: 'That is too far off to plan as a trip yet.' };
  }
  const nights = dayjs(backOn).diff(dayjs(leavesOn), 'day');
  if (nights < 1) return { refused: 'You have to come back after you leave.' };
  if (nights > MOST_NIGHTS) {
    return {
      refused:
        'That is longer than a trip. A move or a long stay is a change in your life, not this.',
    };
  }

  const departs =
    leavesOn === today
      ? new Date(now.getTime() + 60 * 60 * 1000)
      : at(leavesOn, LEAVES_AT, homeZone);
  return {
    place,
    timezone: zone,
    why,
    departsAt: departs,
    returnsAt: at(backOn, LANDS_AT, homeZone),
  };
}

export const MOST_NIGHTS_AWAY = 30;

export const AWAY_WINDOW_DAYS = 60;

function nights(t: Pick<Trip, 'departsAt' | 'returnsAt'>): number {
  return Math.round((t.returnsAt.getTime() - t.departsAt.getTime()) / DAY_MS);
}

export function mayPlanChat(input: {
  proposed: Proposed;
  trips: readonly Trip[];
  userZone: string | null;
  now: Date;
}): { ok: true } | { refused: string } {
  const { proposed, now } = input;
  const ahead = input.trips.find((t) => t.returnsAt.getTime() > now.getTime());
  if (ahead) {
    return {
      refused: `You already have a trip to ${ahead.place} ahead of you. One trip at a time.`,
    };
  }
  const from = now.getTime() - AWAY_WINDOW_DAYS * DAY_MS;
  const used = input.trips
    .filter((t) => t.returnsAt.getTime() > from)
    .reduce((sum, t) => sum + nights(t), 0);
  if (used + nights(proposed) > MOST_NIGHTS_AWAY) {
    return {
      refused:
        'You have been away a lot lately. This one will have to wait, or be shorter.',
    };
  }
  if (
    input.userZone &&
    input.userZone !== 'UTC' &&
    proposed.timezone === input.userZone
  ) {
    return {
      refused:
        'Not that trip: going where they live would be a promise to see them, and that is not one you can keep. Plan your own trips, for your own reasons.',
    };
  }
  return { ok: true };
}

export function overlaps(
  a: Pick<Trip, 'departsAt' | 'returnsAt'>,
  b: Pick<Trip, 'departsAt' | 'returnsAt'>,
): boolean {
  return (
    a.departsAt.getTime() < b.returnsAt.getTime() &&
    b.departsAt.getTime() < a.returnsAt.getTime()
  );
}

export function tripDay(at: Date, zone: string): string {
  return dayjs(at).tz(zone).format('dddd D MMMM');
}

export function buildTripBlock(
  current: Trip | null,
  next: Trip | null,
  homeZone: string,
  now: Date,
): string {
  if (current) {
    return `YOU ARE AWAY: in ${current.place}, for ${current.why}. You fly home on ${tripDay(
      current.returnsAt,
      homeZone,
    )}. The time you are given is local time where you are.`;
  }
  if (next && next.departsAt.getTime() - now.getTime() <= SOON_DAYS * DAY_MS) {
    return `COMING UP: you leave for ${next.place} on ${tripDay(
      next.departsAt,
      homeZone,
    )}, for ${next.why}, and come home on ${tripDay(next.returnsAt, homeZone)}.`;
  }
  return '';
}

export function tripDayLine(trip: Trip, date: string, zone: string): string {
  const leaves = dayjs(trip.departsAt).tz(zone).format('YYYY-MM-DD');
  const lands = dayjs(trip.returnsAt).tz(zone).format('YYYY-MM-DD');
  if (date === leaves) {
    return `TRAVEL: today they leave home for ${trip.place}, for ${trip.why}, and travel there.`;
  }
  if (date === lands) {
    return `TRAVEL: today they travel home from ${trip.place}.`;
  }
  return `TRAVEL: they are away in ${trip.place}, for ${trip.why} -- not at home. Today happens there.`;
}
