import { whenTaken } from './taken';

const ZONE = 'Europe/London';

const NOW = new Date('2026-10-15T17:30:00.000Z');

const read = (said: string) => whenTaken(said, NOW, ZONE);

describe('a photograph taken now', () => {
  it.each([undefined, null, '', '  ', 'now', 'just now', 'Right now'])(
    'is not taken earlier: %p',
    (said) => {
      expect(whenTaken(said, NOW, ZONE)).toBeNull();
    },
  );
});

describe('a photograph from earlier', () => {
  it('reads minutes and hours exactly', () => {
    expect(read('20 minutes ago')?.at).toEqual(
      new Date('2026-10-15T17:10:00.000Z'),
    );
    expect(read('a couple of hours ago')?.hour).toBe(16);
    expect(read('an hour ago')?.daysAgo).toBe(0);
  });

  it('puts a part of today on its hour', () => {
    expect(read('this morning')).toMatchObject({
      hour: 9,
      date: '2026-10-15',
      daysAgo: 0,
      reach: 'day',
    });
    expect(read('took it this afternoon')?.hour).toBe(15);
  });

  it('never puts it in the future', () => {
    const evening = read('this evening');
    expect(evening!.at.getTime()).toBeLessThan(NOW.getTime());
    expect(evening?.date).toBe('2026-10-15');
  });

  it('reads yesterday and its parts', () => {
    expect(read('yesterday')).toMatchObject({
      date: '2026-10-14',
      daysAgo: 1,
      hour: 14,
    });
    expect(read('yesterday evening')?.hour).toBe(19);
    expect(read('last night')).toMatchObject({ date: '2026-10-14', hour: 22 });
  });

  it('reads days back', () => {
    expect(read('3 days ago')).toMatchObject({
      date: '2026-10-12',
      reach: 'day',
    });
    expect(read('a few days ago')?.daysAgo).toBe(3);
  });

  it('takes a weekday as the latest one before today', () => {
    expect(read('on Saturday')?.date).toBe('2026-10-10');

    expect(read('thursday night')).toMatchObject({
      date: '2026-10-08',
      hour: 22,
    });
  });

  it('reads earlier this week as days, not hours', () => {
    expect(read('earlier this week')).toMatchObject({
      daysAgo: 3,
      reach: 'day',
    });
  });

  it('takes last weekend as its Saturday', () => {
    expect(read('last weekend')?.date).toBe('2026-10-10');
  });
});

describe('a photograph from long ago', () => {
  it('is past her week, and placed long ago', () => {
    expect(read('two weeks ago')).toMatchObject({
      daysAgo: 14,
      reach: 'long',
    });
    expect(read('last month')?.reach).toBe('long');
  });

  it('is still a past photograph when the words cannot be read', () => {
    const summer = read('last summer');
    expect(summer?.reach).toBe('long');
    expect(summer!.daysAgo).toBeGreaterThan(30);
    expect(summer?.said).toBe('last summer');
  });
});

describe('the cases a reviewer found', () => {
  it('reads elapsed time across a change of clocks', () => {
    const at = whenTaken(
      '2 hours ago',
      new Date('2026-03-08T08:30:00.000Z'),
      'America/New_York',
    );
    expect(at?.at).toEqual(new Date('2026-03-08T06:30:00.000Z'));
    expect(at?.hour).toBe(1);
  });

  it('builds a calendar hour in her zone across a change of clocks', () => {
    const at = whenTaken(
      'yesterday afternoon',
      new Date('2026-03-09T16:00:00.000Z'),
      'America/New_York',
    );
    expect(at?.at).toEqual(new Date('2026-03-08T19:00:00.000Z'));
    expect(at?.hour).toBe(15);
  });

  it('does not let a generic "earlier" swallow a specific time', () => {
    expect(read('earlier last summer')?.reach).toBe('long');
    expect(read('earlier on Saturday')?.date).toBe('2026-10-10');
  });

  it('reads the day before yesterday', () => {
    expect(read('the day before yesterday')?.date).toBe('2026-10-13');
  });

  it('keeps "earlier today" today, just after midnight', () => {
    const early = whenTaken(
      'earlier today',
      new Date('2026-10-14T23:30:00.000Z'),
      ZONE,
    );
    expect(early?.date).toBe('2026-10-15');
  });

  it('knows the bounds of its local day', () => {
    const y = read('yesterday');

    expect(y?.dayStart).toEqual(new Date('2026-10-13T23:00:00.000Z'));
    expect(y?.dayEnd).toEqual(new Date('2026-10-14T23:00:00.000Z'));
  });
});
