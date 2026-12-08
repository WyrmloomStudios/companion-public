import { readFileSync } from 'fs';
import { join } from 'path';

import { Day, WEEK_TEMPLATES, WeekBlock } from './week-templates';

const DAYS: readonly Day[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const WEEK = 7 * 24 * 60;

const minutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

function spans(b: WeekBlock, day: Day): [number, number][] {
  const base = DAYS.indexOf(day) * 24 * 60;
  const start = base + minutes(b.start);
  let end = base + minutes(b.end);
  if (end <= start) end += 24 * 60;
  if (end <= WEEK) return [[start, end]];
  return [
    [start, WEEK],
    [0, end - WEEK],
  ];
}

function clashesOf(blocks: readonly WeekBlock[]): string[] {
  const placed: { range: [number, number]; what: string }[] = [];
  const clashes: string[] = [];
  for (const b of blocks) {
    for (const day of b.days) {
      for (const range of spans(b, day)) {
        for (const other of placed) {
          if (range[0] < other.range[1] && other.range[0] < range[1]) {
            clashes.push(`${day} ${b.activity} / ${other.what}`);
          }
        }
        placed.push({ range, what: `${day} ${b.activity}` });
      }
    }
  }
  return clashes;
}

describe('the starting weeks', () => {
  it('cover every companion the seed creates', () => {
    const seed = readFileSync(
      join(__dirname, '..', '..', 'db', 'seed.ts'),
      'utf8',
    );
    const names = [...seed.matchAll(/^ {10}name: '([^']+)',\r?$/gm)].map(
      (m) => m[1],
    );

    expect(names.length).toBe(
      (seed.match(/persona: COMPANION_PERSONAS\./g) ?? []).length,
    );
    expect(names.length).toBeGreaterThan(0);
    expect(Object.keys(WEEK_TEMPLATES).sort()).toEqual([...names].sort());
  });

  it.each(Object.entries(WEEK_TEMPLATES))(
    "%s's blocks are well formed",
    (_name, template) => {
      expect(template.blocks.length).toBeGreaterThan(0);
      for (const b of template.blocks) {
        expect(b.start).toMatch(HHMM);
        expect(b.end).toMatch(HHMM);
        expect(b.start).not.toBe(b.end);
        expect(b.days.length).toBeGreaterThan(0);
        expect(b.energy).toBeGreaterThanOrEqual(1);
        expect(b.energy).toBeLessThanOrEqual(5);
        expect(b.adherence).toBeGreaterThan(0);
        expect(b.adherence).toBeLessThanOrEqual(1);
        expect(b.activity.trim().length).toBeGreaterThan(0);
        expect(b.activity.length).toBeLessThanOrEqual(80);
      }
    },
  );

  it.each(Object.entries(WEEK_TEMPLATES))(
    '%s lives in a real timezone, or follows the user',
    (_name, template) => {
      if (template.timezone === null) return;
      expect(
        () =>
          new Intl.DateTimeFormat('en-US', { timeZone: template.timezone! }),
      ).not.toThrow();
    },
  );

  it.each(Object.entries(WEEK_TEMPLATES))(
    "%s's blocks never overlap, overnight tails included",
    (_name, template) => {
      expect(clashesOf(template.blocks)).toEqual([]);
    },
  );

  it('catches an overlap, and one hidden in an overnight tail', () => {
    const at = (
      days: readonly Day[],
      start: string,
      end: string,
      activity: string,
    ): WeekBlock => ({ days, start, end, activity, energy: 3, adherence: 0.5 });
    expect(
      clashesOf([
        at(['MONDAY'], '09:00', '12:00', 'work'),
        at(['MONDAY'], '11:00', '13:00', 'lunch'),
      ]),
    ).toEqual(['MONDAY lunch / MONDAY work']);
    expect(
      clashesOf([
        at(['FRIDAY'], '22:00', '02:00', 'out'),
        at(['SATURDAY'], '01:00', '03:00', 'home'),
      ]),
    ).toEqual(['SATURDAY home / FRIDAY out']);

    expect(
      clashesOf([
        at(['SUNDAY'], '23:00', '01:00', 'late'),
        at(['MONDAY'], '00:30', '02:00', 'early'),
      ]),
    ).toHaveLength(1);
    expect(
      clashesOf([
        at(['MONDAY'], '09:00', '12:00', 'work'),
        at(['MONDAY'], '12:00', '13:00', 'lunch'),
      ]),
    ).toEqual([]);
  });

  it.each(Object.entries(WEEK_TEMPLATES))(
    '%s is never resting in the middle of the day',
    (_name, template) => {
      const midday = template.blocks.filter((b) => {
        const start = minutes(b.start);
        return b.energy <= 2 && start >= 11 * 60 && start < 21 * 60;
      });
      expect(midday.map((b) => b.activity)).toEqual([]);
    },
  );

  it('give shift jobs a sensible range of days', () => {
    for (const template of Object.values(WEEK_TEMPLATES)) {
      if (!template.shift) continue;
      const pool = template.shift.days?.length ?? 5;
      expect(template.shift.minDaysPerWeek).toBeGreaterThanOrEqual(1);
      expect(template.shift.maxDaysPerWeek).toBeGreaterThanOrEqual(
        template.shift.minDaysPerWeek,
      );
      expect(template.shift.maxDaysPerWeek).toBeLessThanOrEqual(pool);
    }
  });
});
