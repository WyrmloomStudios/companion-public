import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

dayjs.extend(utc);
dayjs.extend(timezone);

dayjs.extend(customParseFormat);

export type Precision = 'minute' | 'hour' | 'part_of_day' | 'day' | 'multi_day';

export type PartOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

export interface TimeIntent {
  phrase: string;

  zone: string;

  zoneBasis: 'explicit' | 'assumed';
  what:
    | { kind: 'after'; minutes: number }
    | { kind: 'at'; date?: string; time: string }
    | { kind: 'within'; date: string; part?: PartOfDay }
    | { kind: 'unclear'; why: string };
}

export interface Resolved {
  opensAt: Date;

  closesAt: Date;
  precision: Precision;

  zone: string;
  zoneBasis: 'explicit' | 'assumed';

  local: string;

  phrase: string;
}

export type Unresolved =
  | { why: 'needs_clarification'; detail: string }
  | { why: 'ambiguous_local_time'; detail: string }
  | { why: 'nonexistent_local_time'; detail: string }
  | { why: 'unknown_zone'; detail: string };

export type Resolution =
  | { ok: true; when: Resolved }
  | { ok: false; problem: Unresolved };

const PARTS: Record<PartOfDay, { from: number; until: number }> = {
  morning: { from: 6, until: 12 },
  afternoon: { from: 12, until: 18 },
  evening: { from: 18, until: 23 },

  night: { from: 23, until: 6 },
};

function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function offsetAt(instant: Date, zone: string): number {
  return dayjs(instant).tz(zone).utcOffset();
}

function instantOf(local: string, zone: string): Date | Unresolved {
  const naive = dayjs.utc(local, 'YYYY-MM-DD HH:mm', true);
  if (!naive.isValid()) {
    return {
      why: 'needs_clarification',
      detail: `unreadable local time "${local}"`,
    };
  }

  const half = 12 * 60 * 60 * 1000;
  const before = offsetAt(new Date(naive.valueOf() - half), zone);
  const after = offsetAt(new Date(naive.valueOf() + half), zone);

  const candidates = [...new Set([before, after])].map(
    (offset) => new Date(naive.valueOf() - offset * 60 * 1000),
  );

  const matching = candidates.filter(
    (instant) => dayjs(instant).tz(zone).format('YYYY-MM-DD HH:mm') === local,
  );

  if (!matching.length) {
    return {
      why: 'nonexistent_local_time',
      detail: `${local} does not exist in ${zone}; the clocks go forward`,
    };
  }

  const distinct = [...new Set(matching.map((d) => d.getTime()))];
  if (distinct.length > 1) {
    return {
      why: 'ambiguous_local_time',
      detail: `${local} happens twice in ${zone}; the clocks go back`,
    };
  }

  return new Date(distinct[0]);
}

const two = (n: number) => String(n).padStart(2, '0');

export function isTimeIntent(value: unknown): value is TimeIntent {
  if (!value || typeof value !== 'object') return false;
  const intent = value as Record<string, unknown>;

  if (typeof intent.phrase !== 'string' || !intent.phrase.trim()) return false;
  if (typeof intent.zone !== 'string' || !knownZone(intent.zone)) return false;
  if (intent.zoneBasis !== 'explicit' && intent.zoneBasis !== 'assumed') {
    return false;
  }

  const what = intent.what;
  if (!what || typeof what !== 'object') return false;
  const described = what as Record<string, unknown>;

  switch (described.kind) {
    case 'after':
      return (
        typeof described.minutes === 'number' &&
        Number.isInteger(described.minutes) &&
        described.minutes > 0
      );

    case 'at':
      return (
        isLocalTime(described.time) &&
        (described.date === undefined || isLocalDate(described.date))
      );

    case 'within':
      return (
        isLocalDate(described.date) &&
        (described.part === undefined ||
          (typeof described.part === 'string' && described.part in PARTS))
      );

    case 'unclear':
      return typeof described.why === 'string';

    default:
      return false;
  }
}

function isLocalTime(value: unknown): boolean {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isLocalDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  return dayjs.utc(value, 'YYYY-MM-DD', true).isValid();
}

export function resolve(intent: TimeIntent, anchor: Date): Resolution {
  const { phrase, zone, zoneBasis } = intent;

  if (!knownZone(zone)) {
    return {
      ok: false,
      problem: { why: 'unknown_zone', detail: `unknown timezone "${zone}"` },
    };
  }

  const held = (
    opensAt: Date,
    closesAt: Date,
    precision: Precision,
    local: string,
  ): Resolution => ({
    ok: true,
    when: { opensAt, closesAt, precision, zone, zoneBasis, local, phrase },
  });

  if (intent.what.kind === 'unclear') {
    return {
      ok: false,
      problem: { why: 'needs_clarification', detail: intent.what.why },
    };
  }

  if (intent.what.kind === 'after') {
    const { minutes } = intent.what;
    if (!Number.isFinite(minutes) || minutes < 0) {
      return {
        ok: false,
        problem: {
          why: 'needs_clarification',
          detail: `a duration of ${String(minutes)} minutes makes no sense`,
        },
      };
    }

    const at = new Date(anchor.getTime() + minutes * 60 * 1000);
    return held(
      at,
      at,
      minutes % 60 === 0 && minutes >= 60 ? 'hour' : 'minute',
      dayjs(at).tz(zone).format('YYYY-MM-DD HH:mm'),
    );
  }

  if (intent.what.kind === 'at') {
    const date =
      intent.what.date ?? dayjs(anchor).tz(zone).format('YYYY-MM-DD');
    const local = `${date} ${intent.what.time}`;

    const instant = instantOf(local, zone);
    if (instant instanceof Date) {
      return held(instant, instant, 'minute', local);
    }
    return { ok: false, problem: instant };
  }

  const { date, part } = intent.what;

  if (!part) {
    const opens = instantOf(`${date} 00:00`, zone);
    const nextDay = dayjs
      .utc(date, 'YYYY-MM-DD', true)
      .add(1, 'day')
      .format('YYYY-MM-DD');
    const closes = instantOf(`${nextDay} 00:00`, zone);

    if (!(opens instanceof Date)) return { ok: false, problem: opens };
    if (!(closes instanceof Date)) return { ok: false, problem: closes };

    return held(opens, new Date(closes.getTime() - 1), 'day', date);
  }

  const bounds = PARTS[part];
  if (!bounds) {
    return {
      ok: false,
      problem: {
        why: 'needs_clarification',
        detail: `unknown part of day "${String(part)}"`,
      },
    };
  }
  const { from, until } = bounds;

  const endDate =
    from > until
      ? dayjs.utc(date, 'YYYY-MM-DD', true).add(1, 'day').format('YYYY-MM-DD')
      : date;

  const opens = instantOf(`${date} ${two(from)}:00`, zone);
  const closes = instantOf(`${endDate} ${two(until)}:00`, zone);

  if (!(opens instanceof Date)) return { ok: false, problem: opens };
  if (!(closes instanceof Date)) return { ok: false, problem: closes };

  return held(
    opens,
    new Date(closes.getTime() - 1),
    'part_of_day',
    `${date} ${part}`,
  );
}

export function hasOpened(when: Resolved, now: Date): boolean {
  return now.getTime() >= when.opensAt.getTime();
}

export function hasClosed(when: Resolved, now: Date): boolean {
  return now.getTime() > when.closesAt.getTime();
}

export function canBeHeldTo(when: Resolved): boolean {
  if (when.zoneBasis === 'assumed' && meansNoZone(when.zone)) {
    return false;
  }
  return when.precision === 'minute' || when.precision === 'hour';
}

export function meansNoZone(zone: string): boolean {
  try {
    return (
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions()
        .timeZone === 'UTC'
    );
  } catch {
    return false;
  }
}
