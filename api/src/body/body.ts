import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { fnv1a, stableChance } from '../common/stable';
import type { RestClock, RestingOffsets } from '../drives/drives.couple';
import { RESTING_ENERGY } from '../schedule/schedule.time';

dayjs.extend(utc);
dayjs.extend(timezone);

export interface BodyBlock {
  dayOfWeek: string;
  startTime: string;
  endTime: string;
  activity: string;
  isRecurring: boolean;
}

export interface BodyAfter {
  after: string;

  leaves: 'hungover' | 'sore';

  chance: number;

  from: string;
}

export interface BodyInput {
  key: string;
  blocks: readonly BodyBlock[];

  date: string;

  time: string;
  after?: readonly BodyAfter[];

  awayLately?: boolean;

  onTrip?: boolean;

  jetLag?: JetLag | null;
}

export interface JetLag {
  hours: number;
  day: number;
  of: number;

  home: boolean;
}

export interface Body {
  slept: number | null;

  usual: number | null;

  short: number;

  lastShort: number;

  twoShort: boolean;

  sleptBefore: number | null;

  byDay: boolean;

  awake: number | null;

  overAwake: number;

  woke: { at: string; daysAgo: number; weekday: string } | null;

  hungover: string | null;

  sore: { from: string; daysAgo: number } | null;

  cold: { day: number; of: number } | null;

  offSick: boolean;
  jetLag: JetLag | null;
}

export const OWED_WEIGHTS = [1, 0.4, 0.15] as const;

export const SHORT_FROM = 1.5;
export const VERY_SHORT_FROM = 3.5;

export const LONG_AWAKE_FROM = 17;

const DAY_SLEEP_FROM = 6 * 60;
const DAY_SLEEP_UNTIL = 18 * 60;

export const HANGOVER_HOURS = 9;

const HANGOVER_REACH_MINUTES = 6 * 60;

export const COLD_WINDOW_DAYS = 28;
export const COLD_SHARE = 0.25;
export const COLD_SHORTEST = 3;
export const COLD_LONGEST = 5;

const DAY = 24 * 60;

const WEEKDAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;

const SLEEP = /\basleep\b/i;

interface Span {
  start: number;
  end: number;
  activity: string;
}

export function dayNumber(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function dateOf(day: number): string {
  return new Date(day * 86_400_000).toISOString().slice(0, 10);
}

function minutesOf(at: string): number {
  const [h, m] = at.split(':').map(Number);
  return h * 60 + m;
}

function clockOf(minute: number): string {
  const m = ((minute % DAY) + DAY) % DAY;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

function spansOver(
  blocks: readonly BodyBlock[],
  first: number,
  last: number,
): Span[] {
  const spans: Span[] = [];
  for (let day = first; day <= last; day++) {
    const weekday = WEEKDAYS[(((day + 4) % 7) + 7) % 7];
    for (const b of blocks) {
      if (!b.isRecurring || b.dayOfWeek !== weekday) continue;
      const start = minutesOf(b.startTime);
      let end = minutesOf(b.endTime);

      if (end < start) end += DAY;
      if (end === start) continue;
      spans.push({
        start: day * DAY + start,
        end: day * DAY + end,
        activity: b.activity,
      });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

function sleepsOf(spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const s of spans.filter((s) => SLEEP.test(s.activity))) {
    const last = merged.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  return merged;
}

function sleptEnding(sleeps: readonly Span[], day: number): number {
  return (
    sleeps
      .filter((s) => dayOf(s.end) === day)
      .reduce((sum, s) => sum + (s.end - s.start), 0) / 60
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function coldDealt(
  key: string,
  window: number,
): { start: number; of: number } | null {
  const h = fnv1a(`body:v1:${key}:${window}:cold`);
  if ((h % 10_000) / 10_000 >= COLD_SHARE) return null;
  return {
    start:
      window * COLD_WINDOW_DAYS + (Math.floor(h / 10_000) % COLD_WINDOW_DAYS),
    of:
      COLD_SHORTEST +
      (Math.floor(h / (10_000 * COLD_WINDOW_DAYS)) %
        (COLD_LONGEST - COLD_SHORTEST + 1)),
  };
}

export const COLD_GAP_DAYS = 7;

function coldOf(
  key: string,
  window: number,
): { start: number; of: number } | null {
  const cold = coldDealt(key, window);
  const before = coldDealt(key, window - 1);
  if (cold && before && cold.start < before.start + before.of + COLD_GAP_DAYS) {
    return null;
  }
  return cold;
}

export function coldOn(
  key: string,
  day: number,
): { day: number; of: number } | null {
  const window = Math.floor(day / COLD_WINDOW_DAYS);
  for (const w of [window, window - 1]) {
    const cold = coldOf(key, w);
    if (cold && day >= cold.start && day < cold.start + cold.of) {
      return { day: day - cold.start + 1, of: cold.of };
    }
  }
  return null;
}

export const SICK_DAY_SHARE = 0.5;

export function offSick(key: string, day: number): boolean {
  const cold = coldOn(key, day);
  if (!cold || cold.day === 1 || cold.day === cold.of) return false;
  return stableChance(`body:v1:${key}:${day}:sick`) < SICK_DAY_SHARE;
}

export const HOME_SICK = 'Home sick, in bed or on the couch';

export function homeSick<
  T extends {
    dayOfWeek: string;
    activity: string;
    energyLevel: number;
    adherence: number;
    isDynamic: boolean;
  },
>(blocks: readonly T[], weekday: string): T[] {
  return blocks.map((b) =>
    b.dayOfWeek !== weekday || b.energyLevel <= RESTING_ENERGY
      ? b
      : {
          ...b,
          activity: HOME_SICK,
          energyLevel: 3,
          adherence: 0.95,
          isDynamic: false,
        },
  );
}

export function weekdayOfDay(day: number): string {
  return WEEKDAYS[(((day + 4) % 7) + 7) % 7];
}

export function bodyAt(
  input: BodyInput,
  { wholeDay = false }: { wholeDay?: boolean } = {},
): Body {
  const today = dayNumber(input.date);
  const now = today * DAY + minutesOf(input.time);

  const spans = spansOver(input.blocks, today - 5, today + 1);
  const sleeps = sleepsOf(spans);

  const asleep = sleeps.some((s) => s.start <= now && now < s.end);
  const done = sleeps.filter((s) => s.end <= now);
  const last = done.at(-1) ?? null;
  const before = done.at(-2) ?? null;

  const cold = coldOn(input.key, last ? dayOf(last.end) : today);

  const sick =
    !input.onTrip && offSick(input.key, last ? dayOf(last.end) : today);
  const jetLag = input.jetLag ?? null;

  if (!last) {
    return {
      slept: null,
      usual: null,
      short: 0,
      lastShort: 0,
      twoShort: false,
      sleptBefore: null,
      byDay: false,
      awake: null,
      overAwake: 0,
      woke: null,
      hungover: null,
      sore: null,
      cold,
      offSick: sick,
      jetLag,
    };
  }

  const wakeDay = dayOf(last.end);

  const weekSleeps = sleepsOf(spansOver(input.blocks, today - 8, today + 1));
  const usual = median(
    Array.from({ length: 7 }, (_, i) => sleptEnding(weekSleeps, today - 6 + i)),
  );

  const owed = OWED_WEIGHTS.map((weight, i) => {
    const slept = sleptEnding(done, wakeDay - i);
    return { weight, shortBy: Math.max(0, usual - slept) };
  });
  const short = owed.reduce((sum, o) => sum + o.weight * o.shortBy, 0);

  const awake = asleep ? null : (now - last.end) / 60;
  const overAwake =
    awake === null
      ? 0
      : Math.max(0, awake - Math.max(LONG_AWAKE_FROM, 24 - usual));
  const date = dateOf(wakeDay);
  const fellAsleep = ((last.start % DAY) + DAY) % DAY;

  const after = input.awayLately ? [] : (input.after ?? []);

  const hungover =
    !asleep && awake !== null && (wholeDay || awake < HANGOVER_HOURS)
      ? after.find(
          (a) =>
            a.leaves === 'hungover' &&
            spans.some(
              (s) =>
                matches(s.activity, a.after) &&
                s.end >= last.start - HANGOVER_REACH_MINUTES &&
                s.end <= last.end,
            ) &&
            stableChance(`body:v1:${input.key}:${date}:hungover:${a.after}`) <
              a.chance,
        )
      : undefined;

  const dayBefore = before?.end ?? last.start - DAY;
  let soreFrom: Span | undefined;
  const sore = after.find((a) => {
    if (a.leaves !== 'sore') return false;
    soreFrom = spans
      .filter(
        (s) =>
          matches(s.activity, a.after) &&
          s.end > dayBefore &&
          s.end <= last.start,
      )
      .at(-1);
    return (
      soreFrom !== undefined &&
      stableChance(`body:v1:${input.key}:${date}:sore:${a.after}`) < a.chance
    );
  });

  return {
    slept: (last.end - last.start) / 60,
    usual,
    short,
    lastShort: owed[0].shortBy,
    twoShort: owed[0].shortBy >= 1 && owed[1].shortBy >= 1,
    sleptBefore: before ? (before.end - before.start) / 60 : null,
    byDay: fellAsleep >= DAY_SLEEP_FROM && fellAsleep < DAY_SLEEP_UNTIL,
    awake,
    overAwake,
    woke: {
      at: clockOf(last.end),
      daysAgo: today - wakeDay,
      weekday: weekdayOf(wakeDay),
    },
    hungover: hungover?.from ?? null,
    sore:
      sore && soreFrom
        ? { from: sore.from, daysAgo: today - dayOf(soreFrom.end) }
        : null,
    cold,
    offSick: sick,
    jetLag,
  };
}

function dayOf(minute: number): number {
  return Math.floor(minute / DAY);
}

function weekdayOf(day: number): string {
  const name = WEEKDAYS[(((day + 4) % 7) + 7) % 7];
  return name[0] + name.slice(1).toLowerCase();
}

function daysAgoSaid(daysAgo: number): string {
  if (daysAgo === 1) return ' yesterday';
  if (daysAgo === 2) return ' the day before yesterday';
  return '';
}

function matches(activity: string, words: string): boolean {
  return activity.toLowerCase().includes(words.toLowerCase());
}

export function hoursSaid(hours: number): string {
  const half = Math.round(hours * 2) / 2;
  const whole = Math.floor(half);
  const words = [
    'no',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
    'twenty',
    'twenty-one',
    'twenty-two',
    'twenty-three',
    'twenty-four',
  ];
  const said = words[whole] ?? String(whole);
  return half > whole ? `${said} and a half` : said;
}

export function buildBodyBlock(body: Body): string {
  const lines: string[] = [];

  if (body.slept !== null && body.awake !== null && body.short >= SHORT_FROM) {
    const recent = (body.woke?.daysAgo ?? 0) <= 1;
    if (body.lastShort < 1) {
      lines.push('You are still behind on sleep from the nights before.');
    } else if (recent) {
      lines.push(
        `You slept about ${hoursSaid(body.slept)} hours ${body.byDay ? 'during the day' : 'last night'}${body.twoShort && body.sleptBefore !== null ? `, and about ${hoursSaid(body.sleptBefore)} the time before` : ''}.`,
      );
    }
    if (body.short >= VERY_SHORT_FROM) {
      lines.push('You are running on very little sleep.');
    }
  }
  if (body.woke && body.overAwake > 0) {
    lines.push(
      body.woke.daysAgo <= 1
        ? `You have been up since ${body.woke.at}${body.woke.daysAgo === 1 ? ' yesterday' : ''}.`
        : `You have been up since ${body.woke.weekday} at ${body.woke.at}.`,
    );
  }
  if (body.hungover) lines.push(`You woke up hungover after ${body.hungover}.`);
  if (body.sore) {
    lines.push(
      `You are sore from ${body.sore.from}${daysAgoSaid(body.sore.daysAgo)}.`,
    );
  }
  if (body.cold) lines.push(coldSaid(body.cold));
  if (body.offSick) lines.push('You are staying home sick today.');
  if (body.jetLag) lines.push(jetLagSaid(body.jetLag));

  if (!lines.length) return '';
  return `YOUR BODY TODAY:\n${lines.join('\n')}`;
}

function jetLagSaid(lag: JetLag): string {
  return `You are jet-lagged, ${hoursSaid(lag.hours)} hours off since ${lag.home ? 'getting home' : 'landing'}: wide awake at the wrong hours and foggy in the middle of the day.`;
}

function coldSaid(cold: { day: number; of: number }): string {
  if (cold.day === 1) {
    return 'You are coming down with a cold: a scratchy throat and a heavy head.';
  }
  if (cold.day === cold.of) {
    return 'You are getting over a cold: a cough and a nose that still runs.';
  }
  return `You have a cold, day ${hoursSaid(cold.day)} of it: blocked nose, aching, tired in a way sleep does not fix.`;
}

export const DAY_READ_AT = '15:00';

export function bodyDayLine(body: Body): string {
  const parts: string[] = [];
  if (body.slept !== null && body.short >= SHORT_FROM) {
    parts.push(
      body.lastShort >= 1
        ? `slept only about ${hoursSaid(body.slept)} hours`
        : 'still behind on sleep',
    );
  }
  if (body.hungover) parts.push(`woke up hungover after ${body.hungover}`);
  if (body.sore) {
    parts.push(
      `sore from ${body.sore.from}${body.sore.daysAgo === 1 ? ' the day before' : ''}`,
    );
  }
  if (body.cold) {
    parts.push(
      body.cold.day === 1
        ? 'coming down with a cold'
        : body.cold.day === body.cold.of
          ? 'getting over a cold'
          : 'has a cold',
    );
  }
  if (body.offSick)
    parts.push('stayed home sick, so the usual day did not happen');
  if (body.jetLag) parts.push('jet-lagged, awake at the wrong hours');
  if (!parts.length) return '';
  return `THEIR BODY TODAY: ${parts.join('; ')}. The day's events are lived in that body.`;
}

export const BODY_MOST = {
  tired: { energy: -12, valence: -2 },
  hungover: { energy: -8, valence: -3 },
  sore: { energy: -2, valence: 0 },

  cold: { energy: -10, valence: -4 },

  jetLag: { energy: -8, valence: -1 },
} as const;

export const BODY_FLOOR = { energy: -24, valence: -8 } as const;

export function tirednessOf(body: Body): number {
  const owed = Math.min(1, Math.max(0, (body.short - 1) / 4));
  const up = Math.min(1, body.overAwake / 6);
  return Math.min(1, owed + up);
}

export function bodyOffsets(
  body: Body,
): Pick<RestingOffsets, 'energy' | 'valence'> {
  const tired = tirednessOf(body);
  const coldWeight = body.cold
    ? body.cold.day === 1 || body.cold.day === body.cold.of
      ? 0.5
      : 1
    : 0;
  const lagWeight = body.jetLag
    ? 1 - (body.jetLag.day - 1) / body.jetLag.of
    : 0;
  const sum = (axis: 'energy' | 'valence') =>
    BODY_MOST.tired[axis] * tired +
    (body.hungover ? BODY_MOST.hungover[axis] : 0) +
    (body.sore ? BODY_MOST.sore[axis] : 0) +
    BODY_MOST.cold[axis] * coldWeight +
    BODY_MOST.jetLag[axis] * lagWeight;

  return {
    energy: plain(Math.max(BODY_FLOOR.energy, sum('energy'))),
    valence: plain(Math.max(BODY_FLOOR.valence, sum('valence'))),
  };
}

export function energyDrain(body: Body): number {
  const { energy } = bodyOffsets(body);
  return energy <= -16 ? 2 : energy <= -6 ? 1 : 0;
}

export function bodyLooks(body: Body): string | null {
  const looks: string[] = [];
  if (body.cold && body.cold.day > 1 && body.cold.day < body.cold.of) {
    looks.push('a red, sore-looking nose and watery, tired eyes');
  } else if (body.cold) {
    looks.push('a little pale, eyes slightly tired');
  }
  if (body.hungover) looks.push('puffy eyes and a slightly grey complexion');
  if (tirednessOf(body) >= 0.5 || body.jetLag) {
    looks.push('dark circles under tired eyes');
  }
  return looks.length ? looks.join('; ') : null;
}

export interface BodyReading extends Omit<
  BodyInput,
  'date' | 'time' | 'jetLag'
> {
  timezone: string;

  homeTimezone?: string;

  trips?: readonly TripSpan[];
}

export interface TripSpan {
  timezone: string;
  departsAt: Date;
  returnsAt: Date;
}

export const JET_LAG_FROM = 3;

export const JET_LAG_LONGEST = 4;

function hoursApart(a: string, b: string, at: Date): number {
  return (dayjs(at).tz(a).utcOffset() - dayjs(at).tz(b).utcOffset()) / 60;
}

export function jetLagAt(
  trips: readonly TripSpan[],
  homeTimezone: string,
  at: Date,
): JetLag | null {
  const t = at.getTime();
  const latest = [...trips].sort(
    (a, b) => b.departsAt.getTime() - a.departsAt.getTime(),
  );
  for (const trip of latest) {
    const away = trip.departsAt.getTime() <= t && t < trip.returnsAt.getTime();
    const back = trip.returnsAt.getTime() <= t;
    if (!away && !back) continue;

    const crossed = away ? trip.departsAt : trip.returnsAt;
    const hours = Math.round(
      Math.abs(hoursApart(trip.timezone, homeTimezone, crossed)),
    );
    const of = Math.min(JET_LAG_LONGEST, Math.ceil(hours / 2));
    const day = Math.floor((t - crossed.getTime()) / 86_400_000) + 1;

    if (hours < JET_LAG_FROM || day > of) continue;
    return { hours, day, of, home: back };
  }
  return null;
}

export function bodyOf(
  reading: BodyReading,
  at: Date,
  options?: { wholeDay?: boolean },
): Body {
  const local = dayjs(at).tz(reading.timezone);
  return bodyAt(
    {
      ...reading,
      date: local.format('YYYY-MM-DD'),
      time: local.format('HH:mm'),
      jetLag:
        reading.trips && reading.homeTimezone
          ? jetLagAt(reading.trips, reading.homeTimezone, at)
          : null,
    },
    options,
  );
}

export function withBody(
  rest: RestClock,
  reading: BodyReading | null,
  from: Date,
): RestClock {
  if (!reading) return rest;
  const start = from.getTime();
  const at = (ms: number) => bodyOf(reading, new Date(start + Math.max(0, ms)));
  const clock: RestClock = (elapsedMs) => {
    const drives = rest(elapsedMs);
    const body = bodyOffsets(at(elapsedMs));
    return {
      ...drives,
      energy: plain(drives.energy + body.energy),
      valence: plain(drives.valence + body.valence),
    };
  };
  clock.edges = (fromMs, toMs) => [
    ...(rest.edges?.(fromMs, toMs) ?? []),
    ...bodyEdges((ms) => signatureOf(at(ms)), start, fromMs, toMs),
  ];
  return clock;
}

const EDGE_HORIZON_MS = 24 * 60 * 60 * 1000;

const EDGE_SCAN_MS = 15 * 60 * 1000;

function signatureOf(body: Body): string {
  return [
    body.awake === null,
    body.woke?.at,
    body.short,
    body.hungover,
    body.sore?.from,
    body.cold?.day,
    body.offSick,
    body.jetLag?.day,
  ].join('|');
}

function bodyEdges(
  sign: (ms: number) => string,
  start: number,
  fromMs: number,
  toMs: number,
): number[] {
  const edges: number[] = [];
  let lo = Math.max(fromMs, toMs - EDGE_HORIZON_MS);
  let was = sign(lo);
  while (lo < toMs) {
    const hi = Math.min(lo + EDGE_SCAN_MS, toMs);
    if (sign(hi) === was) {
      lo = hi;
      continue;
    }

    let a = lo;
    let b = hi;
    while (b - a > 1) {
      const mid = Math.floor((a + b) / 2);
      if (sign(mid) === was) a = mid;
      else b = mid;
    }
    const edge = b;
    edges.push(edge);

    lo = edge;
    was = sign(edge);
  }
  return edges;
}

function plain(n: number): number {
  return n === 0 ? 0 : n;
}
