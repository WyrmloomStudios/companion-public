import { pickShiftDays } from './generators/weekly-schedule.generator';
import { renderWeek, weekLines } from './life-aftermath';
import { rowsOf, zoneOf } from './week-seeder';
import { WEEK_TEMPLATES } from '../schedule/week-templates';

function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    return x / 2 ** 31;
  };
}

describe("a shift job's days this week", () => {
  it('are drawn from the days the job can fall on, weekends included', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      for (const day of pickShiftDays(
        ['FRIDAY', 'SATURDAY', 'SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY'],
        4,
        5,
        seeded(i),
      )) {
        seen.add(day);
      }
    }
    expect(seen.has('THURSDAY')).toBe(false);
    expect(seen.has('SATURDAY')).toBe(true);
    expect(seen.has('SUNDAY')).toBe(true);
  });

  it('are Monday to Friday when the job names no days, as they always were', () => {
    for (let i = 0; i < 50; i++) {
      for (const day of pickShiftDays(null, 4, 5, seeded(i))) {
        expect(['SATURDAY', 'SUNDAY']).not.toContain(day);
      }
    }
  });

  it('are between the least and the most, never repeated', () => {
    for (let i = 0; i < 100; i++) {
      const days = pickShiftDays(null, 3, 4, seeded(i));
      expect(days.length).toBeGreaterThanOrEqual(3);
      expect(days.length).toBeLessThanOrEqual(4);
      expect(new Set(days).size).toBe(days.length);
    }
  });

  it('are never more than the job allows, however many are asked for', () => {
    expect(pickShiftDays(['SATURDAY', 'SUNDAY'], 4, 5, seeded(1))).toHaveLength(
      2,
    );
  });
});

describe('a starting week as rows', () => {
  it('is one recurring, authored block per day it names', () => {
    const rows = rowsOf(
      {
        timezone: 'UTC',
        blocks: [
          {
            days: ['MONDAY', 'TUESDAY'],
            start: '09:00',
            end: '17:00',
            activity: 'At work',
            energy: 4,
            adherence: 0.9,
          },
        ],
      },
      'p1',
    );
    expect(rows).toEqual([
      expect.objectContaining({
        profileId: 'p1',
        dayOfWeek: 'MONDAY',
        startTime: '09:00',
        endTime: '17:00',
        activity: 'At work',
        energyLevel: 4,
        adherence: 0.9,
        isRecurring: true,
        isDynamic: false,
      }),
      expect.objectContaining({ dayOfWeek: 'TUESDAY' }),
    ]);
  });

  it("keeps her own clock, and follows the user's in a world without one", () => {
    expect(zoneOf(WEEK_TEMPLATES.Akiko, 'America/Chicago')).toBe('Asia/Tokyo');
    expect(zoneOf(WEEK_TEMPLATES.Maze, 'America/Chicago')).toBe(
      'America/Chicago',
    );
    expect(zoneOf(WEEK_TEMPLATES.Maze, 'not a zone')).toBe('UTC');
    expect(zoneOf(WEEK_TEMPLATES.Maze, null)).toBe('UTC');
  });
});

describe('a shift job, as the life-change prompt reads it', () => {
  const shift = {
    id: 's1',
    startTime: '10:00',
    endTime: '18:00',
    minDaysPerWeek: 4,
    maxDaysPerWeek: 5,
  };

  it('names the days it can fall on', () => {
    const text = renderWeek(
      weekLines([], { ...shift, days: ['SATURDAY', 'MONDAY', 'FRIDAY'] }, null),
    );
    expect(text).toContain(
      '4-5 days a week, any of Mon, Fri, Sat, 10:00-18:00',
    );
  });

  it('still says weekdays when it names none', () => {
    expect(renderWeek(weekLines([], shift, null))).toContain(
      '4-5 weekdays a week, 10:00-18:00',
    );
  });
});
