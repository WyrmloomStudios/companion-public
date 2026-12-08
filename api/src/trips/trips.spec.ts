import { buildTripDoorPrompt, knocksTonight, mayPlan } from './trip-door';
import {
  awayActivity,
  buildTripBlock,
  mayPlanChat,
  overlaps,
  toChatTrip,
  toDoorTrip,
  Trip,
  tripDayLine,
  tripWeek,
  WeekBlock,
} from './trips';

const DAY = 24 * 60 * 60 * 1000;

const NOW = new Date('2026-10-13T00:00:00Z');
const DENVER = 'America/Denver';
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const trip: Trip = {
  id: 'trip-1',
  place: 'Lisbon, Portugal',
  timezone: 'Europe/Lisbon',
  why: "your cousin's wedding",
  departsAt: new Date('2026-10-16T15:00:00Z'),
  returnsAt: new Date('2026-10-20T00:00:00Z'),
  source: 'life',
};

describe('her week on a trip', () => {
  const block = (
    id: string,
    startTime: string,
    endTime: string,
    activity: string,
    energyLevel: number,
    isDynamic = false,
  ): WeekBlock => ({
    id,
    dayOfWeek: 'MONDAY',
    startTime,
    endTime,
    activity,
    energyLevel,
    adherence: 0.8,
    isRecurring: true,
    isDynamic,
  });

  const home = [
    block('a', '00:00', '08:30', 'Asleep', 1),
    block('b', '08:30', '10:00', 'Morning routine', 2),
    block('c', '10:00', '18:00', 'Work shift', 4, true),
    block('d', '18:00', '22:00', 'Dinner with family', 3),
  ];

  it('keeps her rest where it was and spends every awake hour away', () => {
    const away = tripWeek(home, trip);
    expect(away.map((b) => [b.startTime, b.endTime, b.activity])).toEqual([
      ['00:00', '08:30', 'Asleep'],
      ['08:30', '10:00', 'Morning routine'],
      ['10:00', '18:00', "Away in Lisbon, Portugal, for your cousin's wedding"],
      ['18:00', '22:00', "Away in Lisbon, Portugal, for your cousin's wedding"],
    ]);
  });

  it('makes the away hours awake and her own, not the home week', () => {
    const [, , shift, dinner] = tripWeek(home, trip);
    for (const b of [shift, dinner]) {
      expect(b.energyLevel).toBe(3);
      expect(b.isDynamic).toBe(false);
      expect(b.id).toMatch(/:trip-1$/);
    }

    expect(tripWeek(home, trip)[0]).toBe(home[0]);
  });

  it('is said the same way everywhere', () => {
    expect(awayActivity(trip)).toBe(
      "Away in Lisbon, Portugal, for your cousin's wedding",
    );
  });
});

describe('a trip from the overnight door', () => {
  const going = (over: Record<string, unknown> = {}) => ({
    going: true,
    place: 'Lisbon, Portugal',
    timezone: 'Europe/Lisbon',
    why: "your cousin's wedding",
    leaves_in_days: 4,
    nights: 3,
    ...over,
  });

  it('leaves on a morning days ahead and lands in the evening, home time', () => {
    const t = toDoorTrip(going(), DENVER, NOW);
    expect(t).not.toBeNull();

    expect(t?.departsAt.toISOString()).toBe('2026-10-16T15:00:00.000Z');
    expect(t?.returnsAt.toISOString()).toBe('2026-10-20T00:00:00.000Z');
    expect(t?.timezone).toBe('Europe/Lisbon');
  });

  it.each([
    ['nothing coming up', { going: false }],
    ['a zone that is not one', going({ timezone: 'Lisbon' })],
    ['leaving tomorrow', going({ leaves_in_days: 1 })],
    ['leaving in a month', going({ leaves_in_days: 30 })],
    ['no nights', going({ nights: 0 })],
    ['a month away', going({ nights: 30 })],
    ['no place', going({ place: '' })],
    ['a reason too long to be a few words', going({ why: 'x'.repeat(200) })],
  ])('is nothing for %s', (_label, value) => {
    expect(toDoorTrip(value, DENVER, NOW)).toBeNull();
  });
});

describe('a trip she decides on in conversation', () => {
  const args = (over: Record<string, unknown> = {}) => ({
    place: 'Austin, USA',
    timezone: 'America/Chicago',
    why: 'a friend’s birthday',
    leaves_on: '2026-10-16',
    back_on: '2026-10-18',
    ...over,
  });

  it('becomes a trip on her own calendar', () => {
    const t = toChatTrip(args(), DENVER, NOW);
    if ('refused' in t) throw new Error(t.refused);
    expect(t.departsAt.toISOString()).toBe('2026-10-16T15:00:00.000Z');
    expect(t.returnsAt.toISOString()).toBe('2026-10-19T00:00:00.000Z');
  });

  it('leaves within the hour when it is today', () => {
    const t = toChatTrip(
      args({ leaves_on: '2026-10-12', back_on: '2026-10-14' }),
      DENVER,
      NOW,
    );
    if ('refused' in t) throw new Error(t.refused);
    expect(t.departsAt.getTime() - NOW.getTime()).toBe(60 * 60 * 1000);
  });

  it.each([
    ['a day already gone', { leaves_on: '2026-10-11' }, 'already passed'],
    [
      'too far off',
      { leaves_on: '2027-01-30', back_on: '2027-02-01' },
      'too far',
    ],
    ['back before leaving', { back_on: '2026-10-16' }, 'come back after'],
    ['a move, not a trip', { back_on: '2026-11-30' }, 'longer than a trip'],
    ['a zone that is not one', { timezone: 'Austin' }, 'IANA'],
    ['dates in another shape', { leaves_on: 'Friday' }, 'YYYY-MM-DD'],
    ['nowhere', { place: ' ' }, 'where you are going'],
  ])('refuses %s, and says why', (_label, over, why) => {
    const t = toChatTrip(args(over), DENVER, NOW);
    expect('refused' in t && t.refused).toContain(why);
  });
});

describe('a trip planned in conversation, paced', () => {
  const proposed = {
    place: 'Austin, USA',
    timezone: 'America/Chicago',
    why: 'a friend’s birthday',
    departsAt: new Date(NOW.getTime() + 4 * DAY),
    returnsAt: new Date(NOW.getTime() + 6 * DAY),
  };
  const past = (daysAgo: number, nights: number): Trip => ({
    ...trip,
    id: `past-${daysAgo}`,
    departsAt: new Date(NOW.getTime() - (daysAgo + nights) * DAY),
    returnsAt: new Date(NOW.getTime() - daysAgo * DAY),
  });

  it('goes ahead with nothing else on the calendar', () => {
    expect(
      mayPlanChat({ proposed, trips: [], userZone: 'Europe/London', now: NOW }),
    ).toEqual({ ok: true });
  });

  it('is one trip at a time', () => {
    const ahead = {
      ...trip,
      departsAt: new Date(NOW.getTime() + 20 * DAY),
      returnsAt: new Date(NOW.getTime() + 22 * DAY),
    };
    const result = mayPlanChat({
      proposed,
      trips: [ahead],
      userZone: null,
      now: NOW,
    });
    expect('refused' in result && result.refused).toContain(
      'One trip at a time',
    );
  });

  it('is not a month and more away out of the last two', () => {
    const result = mayPlanChat({
      proposed,
      trips: [past(3, 21), past(30, 8)],
      userZone: null,
      now: NOW,
    });
    expect('refused' in result && result.refused).toContain('away a lot');

    expect(
      mayPlanChat({
        proposed,
        trips: [past(90, 21)],
        userZone: null,
        now: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it('is never to where the user lives', () => {
    const result = mayPlanChat({
      proposed,
      trips: [],
      userZone: 'America/Chicago',
      now: NOW,
    });
    expect('refused' in result && result.refused).toContain(
      'promise to see them',
    );

    expect(
      mayPlanChat({ proposed, trips: [], userZone: 'UTC', now: NOW }),
    ).toEqual({ ok: true });
  });
});

describe('two trips', () => {
  it('overlap when they share any instant, and not when one ends as the next begins', () => {
    const later = {
      departsAt: trip.returnsAt,
      returnsAt: new Date(trip.returnsAt.getTime() + 2 * DAY),
    };
    expect(overlaps(trip, later)).toBe(false);
    expect(
      overlaps(trip, {
        departsAt: new Date(trip.returnsAt.getTime() - 1),
        returnsAt: later.returnsAt,
      }),
    ).toBe(true);
  });
});

describe('what she reads', () => {
  it('says where she is while away, and that the clock is local there', () => {
    const during = new Date('2026-10-17T12:00:00Z');
    const block = buildTripBlock(trip, null, DENVER, during);
    expect(block).toContain(
      "YOU ARE AWAY: in Lisbon, Portugal, for your cousin's wedding",
    );
    expect(block).toContain('Monday 19 October');
    expect(block).toContain('local time where you are');
  });

  it('dates the trip on her home calendar, where the landing really is', () => {
    const during = new Date('2026-10-17T12:00:00Z');
    expect(buildTripBlock(trip, null, DENVER, during)).toContain(
      'fly home on Monday 19 October',
    );
    expect(buildTripBlock(trip, null, 'Europe/Lisbon', during)).toContain(
      'Tuesday 20 October',
    );
  });

  it('says what is coming up in the next fortnight, and nothing further off', () => {
    expect(buildTripBlock(null, trip, DENVER, NOW)).toContain(
      'COMING UP: you leave for Lisbon, Portugal on Friday 16 October',
    );
    const far = { ...trip, departsAt: new Date(NOW.getTime() + 20 * DAY) };
    expect(buildTripBlock(null, far, DENVER, NOW)).toBe('');
    expect(buildTripBlock(null, null, DENVER, NOW)).toBe('');
  });

  it('tells the day generator where the day happens', () => {
    expect(tripDayLine(trip, '2026-10-16', DENVER)).toContain(
      'today they leave home for Lisbon, Portugal',
    );
    expect(tripDayLine(trip, '2026-10-17', DENVER)).toContain(
      'away in Lisbon, Portugal',
    );
    expect(tripDayLine(trip, '2026-10-19', DENVER)).toContain(
      'travel home from Lisbon, Portugal',
    );
  });
});

describe('the overnight door', () => {
  it('knocks rarely', () => {
    expect(knocksTonight(0.01)).toBe(true);
    expect(knocksTonight(0.5)).toBe(false);
  });

  it('asks only with nothing planned and long enough home', () => {
    const base = { away: false, planned: false, lastHome: null, now: NOW };
    expect(mayPlan(base)).toBe(true);
    expect(mayPlan({ ...base, away: true })).toBe(false);
    expect(mayPlan({ ...base, planned: true })).toBe(false);
    expect(
      mayPlan({ ...base, lastHome: new Date(NOW.getTime() - 10 * DAY) }),
    ).toBe(false);
    expect(
      mayPlan({ ...base, lastHome: new Date(NOW.getTime() - 60 * DAY) }),
    ).toBe(true);
  });

  it('asks in words that fit anybody', () => {
    const prompt = buildTripDoorPrompt({
      name: 'Sap',
      identity: '24, works retail',
      from: 'Grand Junction, Colorado',
      homeZone: DENVER,
      today: 'Monday 12 October 2026',
      life: ['You work at a clothing store in Denver.'],
    });
    expect(prompt).toContain('- You work at a clothing store in Denver.');
    expect(prompt).toContain('"going": false');
    expect(GENDERED.test(prompt)).toBe(false);
  });
});
