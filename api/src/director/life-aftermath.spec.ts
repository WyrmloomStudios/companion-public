import {
  buildAftermathPrompt,
  renderWeek,
  StoredBlock,
  toAftermath,
  weekLines,
} from './life-aftermath';

const block = (over: Partial<StoredBlock>): StoredBlock => ({
  id: 'b',
  dayOfWeek: 'MONDAY',
  startTime: '18:00',
  endTime: '02:30',
  activity: 'Working a shift behind the bar',
  isDynamic: false,
  ...over,
});

describe('weekLines', () => {
  it('groups fixed blocks and shows a shift constraint as one line', () => {
    const lines = weekLines(
      [
        block({ id: 'a', dayOfWeek: 'FRIDAY' }),
        block({ id: 'b', dayOfWeek: 'WEDNESDAY' }),
        block({
          id: 'c',
          activity: 'Asleep',
          startTime: '03:00',
          endTime: '11:30',
        }),

        block({ id: 'd', activity: 'Work shift', isDynamic: true }),
      ],
      {
        id: 's',
        startTime: '10:00',
        endTime: '18:00',
        minDaysPerWeek: 3,
        maxDaysPerWeek: 5,
      },
      null,
    );
    expect(renderWeek(lines)).toBe(
      [
        '  1. Working a shift behind the bar, Wed, Fri, 18:00-02:30',
        '  2. Asleep, Mon, 03:00-11:30',
        '  3. Work shift, 3-5 weekdays a week, 10:00-18:00',
      ].join('\n'),
    );
    expect(lines[0]).toMatchObject({ ids: ['a', 'b'] });
  });
});

describe('buildAftermathPrompt', () => {
  const prompt = buildAftermathPrompt({
    name: 'Sap',
    reason: 'You were let go.',
    ended: ['You work at Store A.'],
    started: ['You are out of work.'],
    week: [],
    concerns: ['getting the floor manager job'],
  });

  it('shows the change and numbers the concerns', () => {
    expect(prompt).toContain('You were let go.');
    expect(prompt).toContain('1. getting the floor manager job');
  });

  it('does not make every ending a replacement', () => {
    expect(prompt).toMatch(/Nothing has to take/);
    expect(prompt).toMatch(/Harder\s+is not moot/);
  });
});

describe('toAftermath', () => {
  it('reads stops, starts and moot concerns against what was shown', () => {
    expect(
      toAftermath(
        {
          weekStops: [2, 2, 9],
          weekStarts: [
            {
              activity: 'Shift at the cafe',
              days: ['monday', 'TUESDAY', 'Funday'],
              start: '07:00',
              end: '15:00',
            },
            {
              activity: 'bad time',
              days: ['MONDAY'],
              start: '25:00',
              end: '15:00',
            },
            { activity: 'no days', days: [], start: '07:00', end: '15:00' },
          ],
          concernsMoot: [
            { index: 1, why: 'no point now that I am gone' },
            { index: 1, why: 'twice' },
            { index: 5, why: 'past the end' },
            { index: 2, why: 'She gave up on it' },
          ],
        },
        3,
        2,
        'Sap',
      ),
    ).toEqual({
      weekStops: [2],
      weekStarts: [
        {
          activity: 'Shift at the cafe',
          days: ['MONDAY', 'TUESDAY'],
          start: '07:00',
          end: '15:00',
        },
      ],
      concernsMoot: [
        { index: 1, why: 'no point now that I am gone' },

        { index: 2, why: null },
      ],
    });
  });

  it('treats an empty answer as nothing changing, not as nonsense', () => {
    expect(toAftermath({}, 3, 2)).toEqual({
      weekStops: [],
      weekStarts: [],
      concernsMoot: [],
    });
    expect(toAftermath('nope', 3, 2)).toBeNull();
  });
});
