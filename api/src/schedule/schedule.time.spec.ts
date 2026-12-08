import {
  blockCovers,
  isOvernight,
  weekDrawnFor,
  minutesUntilEnd,
  withoutDisplaced,
  blockNow,
  secondsUntilTransition,
} from './schedule.time';

const day = { startTime: '09:00', endTime: '17:00' };
const night = { startTime: '23:00', endTime: '07:00' };
const midnight = { startTime: '00:00', endTime: '08:00' };

describe('an ordinary block', () => {
  it('covers its own hours and nothing else', () => {
    expect(blockCovers(day, '09:00', 'today')).toBe(true);
    expect(blockCovers(day, '13:00', 'today')).toBe(true);
    expect(blockCovers(day, '08:59', 'today')).toBe(false);

    expect(blockCovers(day, '17:00', 'today')).toBe(false);
  });

  it('never leaks into the next morning', () => {
    expect(blockCovers(day, '02:00', 'yesterday')).toBe(false);
  });
});

describe('a block that runs through midnight', () => {
  it('is recognised as overnight', () => {
    expect(isOvernight(night)).toBe(true);
    expect(isOvernight(day)).toBe(false);

    expect(isOvernight(midnight)).toBe(false);
  });

  it('covers tonight from its start', () => {
    expect(blockCovers(night, '23:00', 'today')).toBe(true);
    expect(blockCovers(night, '23:59', 'today')).toBe(true);
  });

  it('does NOT cover this morning from its own row', () => {
    expect(blockCovers(night, '02:00', 'today')).toBe(false);
    expect(blockCovers(night, '06:59', 'today')).toBe(false);
  });

  it("covers this morning from yesterday's row", () => {
    expect(blockCovers(night, '02:00', 'yesterday')).toBe(true);
    expect(blockCovers(night, '06:59', 'yesterday')).toBe(true);
    expect(blockCovers(night, '07:00', 'yesterday')).toBe(false);
  });

  it('does not also claim yesterday evening', () => {
    expect(blockCovers(night, '23:30', 'yesterday')).toBe(false);
  });
});

describe('the whole night, hour by hour', () => {
  it('belongs to exactly one row at every hour', () => {
    for (let hour = 0; hour < 24; hour += 1) {
      const at = `${String(hour).padStart(2, '0')}:00`;
      const claims =
        (blockCovers(night, at, 'today') ? 1 : 0) +
        (blockCovers(night, at, 'yesterday') ? 1 : 0);

      const shouldBeCovered = hour >= 23 || hour < 7;
      expect(claims).toBe(shouldBeCovered ? 1 : 0);
    }
  });
});

describe('how long until a block ends', () => {
  const night = { startTime: '23:00', endTime: '07:00' };
  const afternoon = { startTime: '13:00', endTime: '17:00' };

  it('counts the rest of an ordinary block', () => {
    expect(minutesUntilEnd(afternoon, '14:30', 'today')).toBe(150);
  });

  it('crosses midnight from the head of an overnight block', () => {
    expect(minutesUntilEnd(night, '23:30', 'today')).toBe(450);
  });

  it('counts forward within the tail of an overnight block', () => {
    expect(minutesUntilEnd(night, '02:00', 'yesterday')).toBe(300);
  });

  it('is nearly a full night at the moment she goes to sleep', () => {
    expect(minutesUntilEnd(night, '23:00', 'today')).toBe(480);
  });

  it('is minutes at the end of the tail', () => {
    expect(minutesUntilEnd(night, '06:45', 'yesterday')).toBe(15);
  });

  it('refuses the overnight block read from the wrong row', () => {
    expect(minutesUntilEnd(night, '02:00', 'today')).toBe(0);
  });

  it('is zero outside the block entirely', () => {
    expect(minutesUntilEnd(afternoon, '09:00', 'today')).toBe(0);
    expect(minutesUntilEnd(afternoon, '18:00', 'today')).toBe(0);
  });

  it('is zero for an ordinary block read from yesterday', () => {
    expect(minutesUntilEnd(afternoon, '14:30', 'yesterday')).toBe(0);
  });
});

describe('a block drawn for this week', () => {
  const at = (
    dayOfWeek: string,
    startTime: string,
    endTime: string,
    activity: string,
    isDynamic = false,
  ) => ({ dayOfWeek, startTime, endTime, activity, isDynamic });

  const skiing = at('SUNDAY', '08:00', '15:00', 'Skiing');
  const family = at('SUNDAY', '15:30', '18:00', 'Family');
  const evening = at('SUNDAY', '18:00', '22:00', 'Evening in');
  const asleep = at('SUNDAY', '03:00', '08:00', 'Asleep');
  const mondaySki = at('MONDAY', '08:00', '15:00', 'Skiing');
  const shift = at('SUNDAY', '10:00', '18:00', 'Work shift', true);

  it('changes nothing in a week with nothing drawn', () => {
    const week = [skiing, family, mondaySki];
    expect(withoutDisplaced(week)).toEqual(week);
  });

  it('displaces the usual blocks it lands on, that day only', () => {
    expect(
      withoutDisplaced([asleep, skiing, family, evening, mondaySki, shift]),
    ).toEqual([asleep, evening, mondaySki, shift]);
  });

  it('leaves a block that only touches its edges', () => {
    const before = at('SUNDAY', '08:00', '10:00', 'Coffee');
    expect(withoutDisplaced([before, evening, shift])).toEqual([
      before,
      evening,
      shift,
    ]);
  });

  it('reads overnight blocks as running past midnight', () => {
    const night = at('FRIDAY', '23:30', '07:30', 'Asleep');
    const lateShift = at('FRIDAY', '22:00', '06:00', 'Night shift', true);
    const earlyShift = at('FRIDAY', '06:00', '09:00', 'Early shift', true);

    expect(withoutDisplaced([night, lateShift])).toEqual([lateShift]);
    expect(withoutDisplaced([night, earlyShift])).toEqual([night, earlyShift]);
  });

  it('displaces nothing with a block that covers nothing', () => {
    const empty = at('SUNDAY', '12:00', '12:00', 'Nothing', true);
    expect(withoutDisplaced([skiing, family, empty])).toEqual([
      skiing,
      family,
      empty,
    ]);
  });
});

describe('weekDrawnFor', () => {
  it('is the week a draw is in, or from the Sunday redraw on, the next', () => {
    expect(weekDrawnFor(new Date(2026, 9, 14, 12, 0))).toBe('2026-10-12');
    expect(weekDrawnFor(new Date(2026, 9, 12, 0, 30))).toBe('2026-10-12');
    expect(weekDrawnFor(new Date(2026, 9, 11, 22, 59))).toBe('2026-10-05');
    expect(weekDrawnFor(new Date(2026, 9, 11, 23, 0))).toBe('2026-10-12');
  });
});

describe('what she is doing now, as somewhere she is', () => {
  it('is the activity of a waking block', () => {
    expect(
      blockNow({
        activity: 'Prep and dinner service at the restaurant',
        energyLevel: 4,
      }),
    ).toBe('Prep and dinner service at the restaurant');
  });

  it('is nothing while she rests, or with no block', () => {
    expect(blockNow({ activity: 'Asleep', energyLevel: 1 })).toBeNull();
    expect(blockNow(null)).toBeNull();
    expect(blockNow(undefined)).toBeNull();
    expect(blockNow({ activity: '  ', energyLevel: 3 })).toBeNull();
  });
});

describe('how long a reading of her schedule stays true', () => {
  const gym = { startTime: '09:00', endTime: '11:00' };
  const night = { startTime: '23:00', endTime: '07:00' };

  it('until the block she is in ends', () => {
    expect(
      secondsUntilTransition('10:59', { block: gym, row: 'today' }, null),
    ).toBe(60);
    expect(
      secondsUntilTransition('10:00', { block: gym, row: 'today' }, null),
    ).toBe(3600);
  });

  it('or the next one begins, if that is sooner', () => {
    expect(
      secondsUntilTransition('10:00', { block: gym, row: 'today' }, '10:15'),
    ).toBe(900);
    expect(secondsUntilTransition('13:40', null, '14:00')).toBe(1200);
  });

  it('across midnight, from either row, and never past it', () => {
    expect(
      secondsUntilTransition('23:30', { block: night, row: 'today' }, null),
    ).toBe(30 * 60);
    expect(
      secondsUntilTransition('06:30', { block: night, row: 'yesterday' }, null),
    ).toBe(30 * 60);
  });

  it('lasts until midnight when there is neither', () => {
    expect(secondsUntilTransition('13:00', null, null)).toBe(11 * 60 * 60);
  });

  it('does not carry a shift past midnight into tomorrow', () => {
    const bar = { startTime: '23:00', endTime: '01:00' };
    expect(
      secondsUntilTransition('23:50', { block: bar, row: 'today' }, null),
    ).toBe(10 * 60);
  });
});
