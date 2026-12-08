import {
  begunBy,
  dayPlan,
  inHerVoice,
  MAX_RECENT_EVENTS,
  recentDaysBlock,
  VICE_SHARE,
  viceLine,
  vicesOf,
  viceToday,
  weekdayOf,
} from './daily-events';
import { startsAt, toGeneratedEvent } from './generators/daily-event.generator';

describe('inHerVoice', () => {
  it('keeps an event written the way her life is', () => {
    expect(inHerVoice('You brunched with Dani on Broadway.')).toBe(true);
  });

  it.each([
    ['third person', 'Brunched with her friend Dani on Broadway.'],
    [
      'first person',
      'Slept through my alarm and negotiated five more minutes.',
    ],
    ['"You" opening, then her own voice', 'You called my brother back.'],
    ['her name', 'Sap brunched with Dani.'],
  ])('drops %s', (_label, activity) => {
    expect(inHerVoice(activity)).toBe(false);
  });
});

describe('weekdayOf', () => {
  it('reads the date, not the clock', () => {
    expect(weekdayOf('2026-10-04')).toBe('SUNDAY');
    expect(weekdayOf('2026-10-05')).toBe('MONDAY');
  });
});

describe('dayPlan', () => {
  const block = (dayOfWeek: string, startTime: string, activity: string) => ({
    dayOfWeek,
    startTime,
    endTime: '18:00',
    activity,
    isRecurring: true,
  });

  it("is that weekday's blocks, earliest first", () => {
    expect(
      dayPlan(
        [
          block('MONDAY', '10:00', 'Work shift'),
          block('MONDAY', '08:30', 'Morning routine'),
          block('SUNDAY', '08:00', 'Skiing'),
        ],
        'MONDAY',
      ),
    ).toEqual(['08:30-18:00 Morning routine', '10:00-18:00 Work shift']);
  });

  it('is the shift on a day one was drawn, not the usual day under it', () => {
    const skiing = { ...block('SUNDAY', '08:00', 'Skiing'), endTime: '15:00' };
    const shift = {
      ...block('SUNDAY', '10:00', 'Work shift'),
      isDynamic: true,
    };
    const evening = {
      ...block('SUNDAY', '18:00', 'Evening in'),
      endTime: '22:00',
    };
    expect(dayPlan([skiing, shift, evening], 'SUNDAY')).toEqual([
      '10:00-18:00 Work shift',
      '18:00-22:00 Evening in',
    ]);

    expect(dayPlan([skiing, evening], 'SUNDAY')).toEqual([
      '08:00-15:00 Skiing',
      '18:00-22:00 Evening in',
    ]);
  });
});

describe('recentDaysBlock', () => {
  it('lists the days before, newest first, bounded', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      date: `2026-10-${String(i + 1).padStart(2, '0')}`,
      activity: `You did thing ${i + 1}.`,
    }));
    const lines = recentDaysBlock(many).split('\n');
    expect(lines).toHaveLength(MAX_RECENT_EVENTS);
    expect(lines[0]).toBe('- 2026-10-20: You did thing 20.');
  });

  it('says so when there is nothing', () => {
    expect(recentDaysBlock([])).toBe('- (nothing recorded)');
  });
});

describe('when a day says something happened', () => {
  const event = (extra: Record<string, unknown>) =>
    toGeneratedEvent({ activity: 'You went to your pottery class.', ...extra });

  it('keeps a time of day, roughly, and nothing that is not one', () => {
    expect(event({ from: '18:00', until: '20:00' })).toMatchObject({
      from: '18:00',
      until: '20:00',
    });
    expect(event({ from: 'evening', until: '20:00' })).toMatchObject({
      from: null,
      until: null,
    });
    expect(event({ from: '7:30' })).toMatchObject({
      from: '07:30',
      until: null,
    });
  });
});

describe('what of her day she can tell', () => {
  const at = new Date('2026-10-14T18:00:00Z');
  const event = (activity: string, starts: string | null) => ({
    activity,
    startsAt: starts ? new Date(starts) : null,
  });

  it('is what has begun, and an untimed one, never what is still to come', () => {
    const day = [
      event('You burned the toast.', '2026-10-14T14:00:00Z'),
      event('You went to pottery.', '2026-10-15T01:00:00Z'),
      event('You found a twenty.', null),
      event('You just sat down.', '2026-10-14T18:00:00Z'),
    ];
    expect(begunBy(day, at).map((e) => e.activity)).toEqual([
      'You burned the toast.',
      'You found a twenty.',
      'You just sat down.',
    ]);
  });

  it('starts on her plan clock that day, and not without a time', () => {
    expect(
      startsAt(
        '2026-10-14',
        { from: '19:00' },
        'America/Denver',
      )?.toISOString(),
    ).toBe('2026-10-15T01:00:00.000Z');
    expect(startsAt('2026-10-14', { from: null }, 'America/Denver')).toBeNull();
  });
});

describe('a day that shows a flaw', () => {
  const vices = ['You spend on impulse when you are bored.'];

  it('is the same day however often it is generated', () => {
    expect(viceToday('c1', '2026-10-14', vices)).toEqual(
      viceToday('c1', '2026-10-14', vices),
    );
  });

  it('is about one day in three, not every day and not never', () => {
    const days = Array.from({ length: 600 }, (_unused, i) =>
      new Date(Date.UTC(2026, 0, 1) + i * 86_400_000)
        .toISOString()
        .slice(0, 10),
    );
    const shown = days.filter((d) => viceToday('c1', d, vices)).length;

    expect(shown / days.length).toBeGreaterThan(VICE_SHARE - 0.06);
    expect(shown / days.length).toBeLessThan(VICE_SHARE + 0.06);
  });

  it('differs between companions on the same day', () => {
    const pattern = (id: string) =>
      Array.from({ length: 30 }, (_unused, i) =>
        viceToday(id, `2026-11-${String(i + 1).padStart(2, '0')}`, vices)
          ? 1
          : 0,
      ).join('');

    expect(pattern('c1')).not.toBe(pattern('c2'));
  });

  it('never shows one she does not have', () => {
    expect(viceToday('c1', '2026-10-14', undefined)).toBeNull();
    expect(viceToday('c1', '2026-10-14', [])).toBeNull();
  });

  it('says so in the prompt only on that day', () => {
    expect(viceLine(null)).toBe('');
    const line = viceLine(vicesOf(vices)[0]);
    expect(line).toContain('SHOWS A FLAW OF THEIRS');
    expect(line).toContain(vices[0]);
    expect(line).toContain('"showsFlaw": true');
    expect(line).toContain('Not a crisis');
  });
});
