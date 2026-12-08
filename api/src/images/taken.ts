import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(utc);
dayjs.extend(timezone);

export interface Taken {
  at: Date;

  hour: number;

  date: string;

  dayStart: Date;
  dayEnd: Date;

  daysAgo: number;

  reach: 'day' | 'long';

  said: string;
}

const NOW = /^(?:now|just now|right now|rn|live|at the moment|currently)$/;

const PART: Record<string, number> = {
  morning: 9,
  afternoon: 15,
  evening: 19,
  night: 22,
  tonight: 20,
};

const COUNT: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  'a couple': 2,
  'a couple of': 2,
  'a few': 3,
  few: 3,
  several: 4,
};

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

const LONG_AGO =
  /\b(?:spring|summer|fall|autumn|winter|january|february|march|april|may|june|july|august|september|october|november|december|last year|years? ago|ages ago|a while back|long ago|holiday|vacation|trip)\b/;

const A_WEEK = 7;

const LONG_AGO_DAYS = 120;

function count(word: string): number {
  const n = Number(word);
  if (Number.isFinite(n) && n > 0) return n;
  return COUNT[word.trim()] ?? 1;
}

function partIn(text: string): number {
  const part = /\b(morning|afternoon|evening|night)\b/.exec(text)?.[1];
  return part ? PART[part] : 14;
}

export function whenTaken(
  said: string | null | undefined,
  now: Date,
  zone: string,
): Taken | null {
  const text = said?.trim().toLowerCase().replace(/\s+/g, ' ') ?? '';
  if (!text || NOW.test(text)) return null;

  const local = dayjs(now).tz(zone);
  const today = local.format('YYYY-MM-DD');
  const dateBack = (days: number) =>
    dayjs.utc(today).subtract(days, 'day').format('YYYY-MM-DD');

  const onDay = (days: number, hour: number) =>
    dayjs.tz(`${dateBack(days)} ${String(hour).padStart(2, '0')}:00`, zone);

  const before = (amount: number, unit: 'minute' | 'hour') =>
    dayjs(now).subtract(amount, unit).tz(zone);

  let then: dayjs.Dayjs | null = null;
  let long = false;

  const elapsed =
    /\b(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|a couple(?: of)?|a few|few|several)\s+(minute|min|hour|hr)s?\s+ago\b/.exec(
      text,
    );
  const daysBack =
    /\b(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|a couple(?: of)?|a few|few|several)\s+(day|week|month|year)s?\s+ago\b/.exec(
      text,
    );
  const weekday = WEEKDAYS.findIndex((day) =>
    new RegExp(`\\b${day}\\b`).test(text),
  );
  const thisPart = /\b(?:this (morning|afternoon|evening)|(tonight))\b/.exec(
    text,
  );

  if (elapsed) {
    const n = count(elapsed[1]);
    then = before(n, elapsed[2].startsWith('m') ? 'minute' : 'hour');
  } else if (daysBack) {
    const n = count(daysBack[1]);
    const per = { day: 1, week: 7, month: 30, year: 365 }[
      daysBack[2] as 'day' | 'week' | 'month' | 'year'
    ];
    then = onDay(n * per, partIn(text));
  } else if (/\bday before yesterday\b/.test(text)) {
    then = onDay(2, partIn(text));
  } else if (/\blast night\b/.test(text)) {
    then = onDay(1, PART.night);
  } else if (/\byesterday\b/.test(text)) {
    then = onDay(1, partIn(text));
  } else if (LONG_AGO.test(text)) {
    long = true;
  } else if (/\b(?:last|over the|this past) weekend\b/.test(text)) {
    then = onDay((local.day() + 1) % 7 || 7, partIn(text));
  } else if (/\blast week\b/.test(text)) {
    then = onDay(A_WEEK, 14);
  } else if (/\blast month\b/.test(text)) {
    then = onDay(30, 14);
  } else if (/\bthis week\b/.test(text)) {
    then = onDay(3, 14);
  } else if (weekday >= 0) {
    then = onDay((local.day() - weekday + 7) % 7 || 7, partIn(text));
  } else if (thisPart) {
    then = onDay(0, PART[thisPart[1] ?? thisPart[2]]);
  } else if (/\b(?:earlier|a bit ago|a little while ago|today)\b/.test(text)) {
    const midnight = dayjs.tz(`${today} 00:00`, zone);
    const back = before(2, 'hour');
    then = back.isBefore(midnight)
      ? dayjs(midnight.valueOf() + (now.getTime() - midnight.valueOf()) / 2).tz(
          zone,
        )
      : back;
  } else {
    long = true;
  }

  if (long || !then) {
    then = onDay(LONG_AGO_DAYS, 14);
    long = true;
  }

  if (!then.isBefore(local)) then = before(1, 'hour');

  const date = then.format('YYYY-MM-DD');
  const dayStart = dayjs.tz(`${date} 00:00`, zone);
  const daysAgo = dayjs.utc(today).diff(dayjs.utc(date), 'day');

  return {
    at: then.toDate(),
    hour: then.hour(),
    date,
    dayStart: dayStart.toDate(),
    dayEnd: dayjs
      .tz(`${dayjs.utc(date).add(1, 'day').format('YYYY-MM-DD')} 00:00`, zone)
      .toDate(),
    daysAgo,
    reach: long || daysAgo > A_WEEK ? 'long' : 'day',
    said: said!.trim(),
  };
}
