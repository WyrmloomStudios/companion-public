import { asRecord, asString } from '../common/untrusted';
import { inOwnVoice } from '../concerns/concern.generate';

export const DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;
export type Day = (typeof DAYS)[number];

export interface StoredBlock {
  id: string;
  dayOfWeek: Day;
  startTime: string;
  endTime: string;
  activity: string;
  isDynamic: boolean;
}

export type WeekLine =
  | {
      kind: 'blocks';
      activity: string;
      start: string;
      end: string;
      days: Day[];
      ids: string[];
    }
  | {
      kind: 'shifts';
      id: string;
      start: string;
      end: string;
      minDays: number;
      maxDays: number;

      days: Day[] | null;
    }
  | {
      kind: 'appointments';
      id: string;
      earliest: string;
      latest: string;
      maxPerDay: number;
    };

export interface NewBlock {
  activity: string;
  days: Day[];
  start: string;
  end: string;
}

export interface Aftermath {
  weekStops: number[];
  weekStarts: NewBlock[];

  concernsMoot: { index: number; why: string | null }[];
}

export function weekLines(
  blocks: readonly StoredBlock[],
  shift: {
    id: string;
    startTime: string;
    endTime: string;
    minDaysPerWeek: number;
    maxDaysPerWeek: number;
    days?: Day[] | null;
  } | null,
  appointments: {
    id: string;
    earliestTime: string;
    latestTime: string;
    maxPerDay: number;
  } | null,
): WeekLine[] {
  const groups = new Map<string, Extract<WeekLine, { kind: 'blocks' }>>();
  for (const b of blocks) {
    if (b.isDynamic) continue;
    const key = `${b.activity}|${b.startTime}|${b.endTime}`;
    const group = groups.get(key) ?? {
      kind: 'blocks' as const,
      activity: b.activity,
      start: b.startTime,
      end: b.endTime,
      days: [],
      ids: [],
    };
    if (!group.days.includes(b.dayOfWeek)) group.days.push(b.dayOfWeek);
    group.ids.push(b.id);
    groups.set(key, group);
  }

  const lines: WeekLine[] = [...groups.values()].map((g) => ({
    ...g,
    days: DAYS.filter((d) => g.days.includes(d)),
  }));
  if (shift) {
    lines.push({
      kind: 'shifts',
      id: shift.id,
      start: shift.startTime,
      end: shift.endTime,
      minDays: shift.minDaysPerWeek,
      maxDays: shift.maxDaysPerWeek,
      days: shift.days?.length
        ? DAYS.filter((d) => shift.days!.includes(d))
        : null,
    });
  }
  if (appointments) {
    lines.push({
      kind: 'appointments',
      id: appointments.id,
      earliest: appointments.earliestTime,
      latest: appointments.latestTime,
      maxPerDay: appointments.maxPerDay,
    });
  }
  return lines;
}

const dayList = (days: readonly Day[]) =>
  days.length === 7
    ? 'every day'
    : days.map((d) => d[0] + d.slice(1, 3).toLowerCase()).join(', ');

export function renderWeek(lines: readonly WeekLine[]): string {
  if (!lines.length) return '  (nothing regular)';
  return lines
    .map((l, i) => {
      const text =
        l.kind === 'blocks'
          ? `${l.activity}, ${dayList(l.days)}, ${l.start}-${l.end}`
          : l.kind === 'shifts'
            ? `Work shift, ${l.minDays === l.maxDays ? l.minDays : `${l.minDays}-${l.maxDays}`} ${l.days ? `days a week, any of ${dayList(l.days)}` : 'weekdays a week'}, ${l.start}-${l.end}`
            : `Client appointments, up to ${l.maxPerDay} a day, between ${l.earliest} and ${l.latest}`;
      return `  ${i + 1}. ${text}`;
    })
    .join('\n');
}

export function buildAftermathPrompt(input: {
  name: string;
  reason: string;
  ended: readonly string[];
  started: readonly string[];
  week: readonly WeekLine[];
  concerns: readonly string[];
}): string {
  const list = (xs: readonly string[]) =>
    xs.length ? xs.map((x) => `  - ${x}`).join('\n') : '  - (nothing)';
  const concerns = input.concerns.length
    ? input.concerns.map((c, i) => `  ${i + 1}. ${c}`).join('\n')
    : '  (nothing)';

  return `Something just changed in ${input.name}'s life. Decide what it changes about their ordinary week and about what they were trying to do.

WHAT CHANGED:
  ${input.reason}
No longer true:
${list(input.ended)}
True now:
${list(input.started)}

THEIR WEEK:
${renderWeek(input.week)}

WHAT THEY WERE TRYING TO DO (in their own words):
${concerns}

Only what follows directly from the change. Most lines stay exactly as they
are: a new job does not change when they sleep or who they see on Sundays.

Return JSON only:
{
  "weekStops": [<numbers of lines in THEIR WEEK that no longer happen because of this>],
  "weekStarts": [{ "activity": "a few words", "days": ["MONDAY", ...], "start": "HH:MM", "end": "HH:MM" }],
  "concernsMoot": [{ "index": <number in WHAT THEY WERE TRYING TO DO>, "why": "a few words, first person" }]
}

- weekStops: only lines this change ends. Work that ended stops; anything
  else stays unless the change ends it too.
- weekStarts: regular things that now fill their week because of the
  change, with ordinary hours for that kind of thing. Nothing has to take
  the place of what stopped: free time is a fine answer.
- concernsMoot: only what the change made pointless or impossible. Harder
  is not moot -- something harder is still worth trying for.
- Empty lists are a normal answer.`;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MOST_STARTS = 4;

function toNewBlock(value: unknown): NewBlock | null {
  const record = asRecord(value);
  if (!record) return null;
  const activity = asString(record.activity, 80);
  const start = asString(record.start, 5);
  const end = asString(record.end, 5);
  if (!activity || !start || !end || !TIME.test(start) || !TIME.test(end)) {
    return null;
  }
  if (start === end) return null;
  const days = Array.isArray(record.days)
    ? DAYS.filter((d) =>
        (record.days as unknown[]).some(
          (x) => typeof x === 'string' && x.toUpperCase() === d,
        ),
      )
    : [];
  if (!days.length) return null;
  return { activity, days, start, end };
}

const indices = (value: unknown, count: number): number[] =>
  Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (n): n is number => Number.isInteger(n) && n >= 1 && n <= count,
          ),
        ),
      ]
    : [];

export function toAftermath(
  value: unknown,
  weekCount: number,
  concernCount: number,
  name?: string,
): Aftermath | null {
  const record = asRecord(value);
  if (!record) return null;

  const weekStarts = Array.isArray(record.weekStarts)
    ? record.weekStarts
        .map(toNewBlock)
        .filter((b): b is NewBlock => b !== null)
        .slice(0, MOST_STARTS)
    : [];

  const seen = new Set<number>();
  const concernsMoot = Array.isArray(record.concernsMoot)
    ? record.concernsMoot.flatMap((entry) => {
        const r = asRecord(entry);
        const index = r?.index;
        if (
          !r ||
          typeof index !== 'number' ||
          !Number.isInteger(index) ||
          index < 1 ||
          index > concernCount ||
          seen.has(index)
        ) {
          return [];
        }
        seen.add(index);
        const why = asString(r.why, 200);

        return [{ index, why: why && inOwnVoice(why, name) ? why : null }];
      })
    : [];

  return {
    weekStops: indices(record.weekStops, weekCount),
    weekStarts,
    concernsMoot,
  };
}
