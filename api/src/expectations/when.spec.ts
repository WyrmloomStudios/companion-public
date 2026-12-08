import {
  Resolved,
  TimeIntent,
  canBeHeldTo,
  hasClosed,
  hasOpened,
  isTimeIntent,
  resolve,
} from './when';

const LONDON = 'Europe/London';

const SAID_AT = new Date('2026-06-16T14:00:00Z');

const intent = (
  what: TimeIntent['what'],
  over: Partial<TimeIntent> = {},
): TimeIntent => ({
  phrase: 'whenever',
  zone: LONDON,
  zoneBasis: 'explicit',
  what,
  ...over,
});

function when(i: TimeIntent, anchor = SAID_AT): Resolved {
  const got = resolve(i, anchor);
  if (!got.ok) throw new Error(`expected a resolution, got ${got.problem.why}`);
  return got.when;
}

const local = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: LONDON,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(d);

describe('a duration from the utterance', () => {
  it('measures from when it was said, not from now', () => {
    const got = when(intent({ kind: 'after', minutes: 60 }));
    expect(got.opensAt.toISOString()).toBe('2026-06-16T15:00:00.000Z');

    expect(got.closesAt.toISOString()).toBe(got.opensAt.toISOString());
  });

  it('is an instant rather than a window', () => {
    const got = when(intent({ kind: 'after', minutes: 20 }));
    expect(got.precision).toBe('minute');
    expect(got.closesAt.getTime()).toBe(got.opensAt.getTime());
  });

  it('refuses a duration that makes no sense', () => {
    const got = resolve(intent({ kind: 'after', minutes: -5 }), SAID_AT);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.problem.why).toBe('needs_clarification');
  });
});

describe('a wall-clock time', () => {
  it('uses the local date the utterance fell on when none was given', () => {
    const got = when(intent({ kind: 'at', time: '19:30' }));
    expect(local(got.opensAt)).toBe('16/06/2026, 19:30');
  });

  it('takes an explicit date when one was given', () => {
    const got = when(intent({ kind: 'at', date: '2026-06-18', time: '09:00' }));
    expect(local(got.opensAt)).toBe('18/06/2026, 09:00');
  });

  it('refuses a date that does not exist', () => {
    const got = resolve(
      intent({ kind: 'at', date: '2026-02-30', time: '10:00' }),
      SAID_AT,
    );
    expect(got.ok).toBe(false);
  });
});

describe('a day, which is the normal case', () => {
  it('opens at the start of the day and closes at the end of it', () => {
    const got = when(intent({ kind: 'within', date: '2026-06-18' }));
    expect(local(got.opensAt)).toBe('18/06/2026, 00:00');
    expect(local(got.closesAt)).toBe('18/06/2026, 23:59');
    expect(got.precision).toBe('day');
  });

  it('is not overdue before the day arrives', () => {
    const got = when(intent({ kind: 'within', date: '2026-06-18' }));
    const sunday = new Date('2026-06-14T12:00:00Z');

    expect(hasOpened(got, sunday)).toBe(false);
    expect(hasClosed(got, sunday)).toBe(false);
  });

  it('has not opened on the day before', () => {
    const got = when(intent({ kind: 'within', date: '2026-06-18' }));
    expect(hasOpened(got, new Date('2026-06-17T22:00:00Z'))).toBe(false);
    expect(hasOpened(got, new Date('2026-06-18T05:00:00Z'))).toBe(true);
  });

  it('is overdue only once the day is over', () => {
    const got = when(intent({ kind: 'within', date: '2026-06-18' }));

    expect(hasClosed(got, new Date('2026-06-18T22:30:00Z'))).toBe(false);

    expect(hasClosed(got, new Date('2026-06-18T23:30:00Z'))).toBe(true);
  });
});

describe('part of a day', () => {
  it('resolves a morning to a morning', () => {
    const got = when(
      intent({ kind: 'within', date: '2026-06-18', part: 'morning' }),
    );
    expect(local(got.opensAt)).toBe('18/06/2026, 06:00');
    expect(local(got.closesAt)).toBe('18/06/2026, 11:59');
    expect(got.precision).toBe('part_of_day');
  });

  it('carries night over into the next day', () => {
    const got = when(
      intent({ kind: 'within', date: '2026-06-18', part: 'night' }),
    );
    expect(local(got.opensAt)).toBe('18/06/2026, 23:00');
    expect(local(got.closesAt)).toBe('19/06/2026, 05:59');
  });
});

describe('clock changes, which must be questions rather than guesses', () => {
  it('reports a local time that never happened', () => {
    const got = resolve(
      intent({ kind: 'at', date: '2026-03-29', time: '01:30' }),
      SAID_AT,
    );
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.problem.why).toBe('nonexistent_local_time');
  });

  it('reports a local time that happens twice', () => {
    const got = resolve(
      intent({ kind: 'at', date: '2026-10-25', time: '01:30' }),
      SAID_AT,
    );
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.problem.why).toBe('ambiguous_local_time');
  });

  it('still resolves an unaffected time on a transition day', () => {
    const got = when(intent({ kind: 'at', date: '2026-03-29', time: '09:00' }));
    expect(local(got.opensAt)).toBe('29/03/2026, 09:00');
  });

  it('closes a short day at the end of that day', () => {
    const got = when(intent({ kind: 'within', date: '2026-03-29' }));
    expect(local(got.closesAt)).toBe('29/03/2026, 23:59');
    const hours =
      (got.closesAt.getTime() - got.opensAt.getTime()) / (60 * 60 * 1000);
    expect(hours).toBeCloseTo(23, 1);
  });

  it('closes a long day at the end of that day', () => {
    const got = when(intent({ kind: 'within', date: '2026-10-25' }));
    expect(local(got.closesAt)).toBe('25/10/2026, 23:59');
    const hours =
      (got.closesAt.getTime() - got.opensAt.getTime()) / (60 * 60 * 1000);
    expect(hours).toBeCloseTo(25, 1);
  });
});

describe('what cannot be resolved', () => {
  it('passes an unclear expression through as a question', () => {
    const got = resolve(
      intent({ kind: 'unclear', why: '"before the weekend" names no day' }),
      SAID_AT,
    );
    expect(got.ok).toBe(false);
    if (!got.ok) {
      expect(got.problem.why).toBe('needs_clarification');
      expect(got.problem.detail).toContain('before the weekend');
    }
  });

  it('refuses a zone it does not know', () => {
    const got = resolve(
      intent({ kind: 'at', time: '19:30' }, { zone: 'Mars/Olympus' }),
      SAID_AT,
    );
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.problem.why).toBe('unknown_zone');
  });
});

describe('how confidently a closing can be talked about', () => {
  it('will not hold somebody to an assumed UTC', () => {
    const got = when(
      intent(
        { kind: 'at', time: '19:30' },
        { zone: 'UTC', zoneBasis: 'assumed' },
      ),
    );
    expect(canBeHeldTo(got)).toBe(false);
  });

  it('will hold somebody to a stated zone and a stated time', () => {
    const got = when(intent({ kind: 'at', time: '19:30' }));
    expect(canBeHeldTo(got)).toBe(true);
  });

  it('will not hold somebody to a whole day', () => {
    const got = when(intent({ kind: 'within', date: '2026-06-18' }));
    expect(canBeHeldTo(got)).toBe(false);
  });

  it('holds an assumed non-UTC zone, which is a real guess about a real place', () => {
    const got = when(
      intent({ kind: 'at', time: '19:30' }, { zoneBasis: 'assumed' }),
    );
    expect(canBeHeldTo(got)).toBe(true);
  });
});

describe('what the record keeps', () => {
  it('keeps the phrase, the zone, how the zone was decided, and the reading', () => {
    const got = when(
      intent(
        { kind: 'at', time: '19:30' },
        { phrase: 'tonight at half seven' },
      ),
    );

    expect(got.phrase).toBe('tonight at half seven');
    expect(got.zone).toBe(LONDON);
    expect(got.zoneBasis).toBe('explicit');
    expect(got.local).toBe('2026-06-16 19:30');
  });

  it('records a day as a day rather than as an hour', () => {
    const got = when(intent({ kind: 'within', date: '2026-06-18' }));
    expect(got.local).toBe('2026-06-18');
  });
});

describe('whether a value is an intent at all', () => {
  const LONDON = 'Europe/London';
  const base = {
    phrase: 'tonight at 7:30',
    zone: LONDON,
    zoneBasis: 'explicit' as const,
  };

  it.each([
    ['a duration', { kind: 'after', minutes: 60 }],
    ['a wall-clock time', { kind: 'at', time: '19:30' }],
    [
      'a dated wall-clock time',
      { kind: 'at', date: '2026-06-17', time: '19:30' },
    ],
    ['a whole day', { kind: 'within', date: '2026-06-17' }],
    [
      'a part of a day',
      { kind: 'within', date: '2026-06-17', part: 'evening' },
    ],
    ['an admitted unknown', { kind: 'unclear', why: 'names no day' }],
  ])('accepts %s', (_why, what) => {
    expect(isTimeIntent({ ...base, what })).toBe(true);
  });

  it.each([
    [
      'a part of the day it does not know',
      { kind: 'within', date: '2026-06-17', part: 'later' },
    ],
    ['a day that does not exist', { kind: 'within', date: '2026-02-30' }],
    ['a month that does not exist', { kind: 'within', date: '2026-13-01' }],
    ['a window with no date', { kind: 'within' }],
    ['a time that is not HH:mm', { kind: 'at', time: '7:30pm' }],
    ['an hour out of range', { kind: 'at', time: '24:00' }],
    [
      'a dated time whose date is nonsense',
      { kind: 'at', date: 'tomorrow', time: '19:30' },
    ],
    ['a negative duration', { kind: 'after', minutes: -5 }],
    ['a fractional duration', { kind: 'after', minutes: 1.5 }],
    ['a duration that is not a number', { kind: 'after', minutes: '60' }],
    ['an unknown kind', { kind: 'eventually' }],
    ['no kind at all', {}],
  ])('refuses %s', (_why, what) => {
    expect(isTimeIntent({ ...base, what })).toBe(false);
  });

  it.each([
    ['no phrase', { ...base, phrase: '  ' }],
    ['a zone the platform does not know', { ...base, zone: 'Middle/Earth' }],
    ['no zone basis', { phrase: 'x', zone: LONDON }],
    ['an unknown zone basis', { ...base, zoneBasis: 'guessed' }],
    ['not an object', 'tonight'],
    ['null', null],
  ])('refuses %s', (_why, intent) => {
    const value =
      intent && typeof intent === 'object'
        ? { ...(intent as object), what: { kind: 'at', time: '19:30' } }
        : intent;
    expect(isTimeIntent(value)).toBe(false);
  });

  it('resolves an unknown part of day into a clarification, not a crash', () => {
    const got = resolve(
      {
        ...base,
        what: { kind: 'within', date: '2026-06-17', part: 'later' },
      } as never,
      new Date('2026-06-16T14:00:00Z'),
    );

    expect(got.ok).toBe(false);
    if (got.ok) throw new Error('expected a problem');
    expect(got.problem.why).toBe('needs_clarification');
    expect(got.problem.detail).toContain('later');
  });
});
