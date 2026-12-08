import { COMPANION_PERSONAS } from '../companions/companion-persona';
import { AT_BASELINE, NO_REST } from '../drives/drives.couple';
import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
  relax,
} from '../emotion/emotion.engine';
import { WEEK_TEMPLATES } from '../schedule/week-templates';
import {
  Body,
  BODY_FLOOR,
  BodyAfter,
  bodyAt,
  bodyDayLine,
  BodyInput,
  bodyOf,
  bodyOffsets,
  buildBodyBlock,
  COLD_LONGEST,
  COLD_SHORTEST,
  coldOn,
  dateOf,
  dayNumber,
  DAY_READ_AT,
  energyDrain,
  withBody,
  bodyLooks,
  HOME_SICK,
  homeSick,
  jetLagAt,
  offSick,
} from './body';

const MONDAY = '2026-10-12';
const on = (offset: number) => dateOf(dayNumber(MONDAY) + offset);

function weekOf(name: string): BodyInput['blocks'] {
  return WEEK_TEMPLATES[name].blocks.flatMap((b) =>
    b.days.map((d) => ({
      dayOfWeek: d,
      startTime: b.start,
      endTime: b.end,
      activity: b.activity,
      isRecurring: true,
    })),
  );
}

const sure = (after: BodyAfter[]): BodyAfter[] =>
  after.map((a) => ({ ...a, chance: 1 }));

const SAP_AFTER: BodyAfter[] = [
  { after: 'party night', leaves: 'hungover', chance: 1, from: 'a night out' },
  { after: 'Skiing', leaves: 'sore', chance: 1, from: 'a day on the mountain' },
];

function sap(day: number, time: string, after = SAP_AFTER): Body {
  return bodyAt({
    key: 'u:sap',
    blocks: weekOf('Sap'),
    date: on(day),
    time,
    after,
  });
}

describe('the day line', () => {
  it('counts days, and knows a Monday', () => {
    expect(dateOf(dayNumber(MONDAY))).toBe(MONDAY);
    expect(new Date(`${MONDAY}T12:00:00Z`).getUTCDay()).toBe(1);
  });
});

describe('sleep', () => {
  it('reads a party night as a short one, against her own usual', () => {
    const body = sap(5, '12:00');
    expect(body.slept).toBe(5);
    expect(body.usual).toBe(8.5);
    expect(body.lastShort).toBe(3.5);
    const line = buildBodyBlock(body);
    expect(line).toContain('You slept about five hours last night.');
    expect(line).toContain('You are running on very little sleep.');
  });

  it('says a second short night is the second', () => {
    expect(buildBodyBlock(sap(6, '12:00'))).toContain(
      'five hours last night, and about five the time before.',
    );
  });

  it('does not call a full night after short ones a short night', () => {
    const line = buildBodyBlock(sap(7, '12:00'));
    expect(line).toContain('still behind on sleep');
    expect(line).not.toMatch(/eight and a half hours/);
  });

  it('says nothing on an ordinary day', () => {
    expect(buildBodyBlock(sap(2, '12:00'))).toBe('');
  });

  it('says nothing about last night while she is still asleep', () => {
    const body = sap(7, '07:00');
    expect(body.awake).toBeNull();
    expect(buildBodyBlock(body)).not.toMatch(/slept|sleep/);
  });

  it('never counts sleep that has not happened yet', () => {
    const body = sap(5, '02:30');
    expect(body.woke?.at).toBe('08:30');
    expect(body.woke?.daysAgo).toBe(1);
  });

  it('takes a short life as her usual, not as tiredness', () => {
    const blocks = weekOf('Andrea');
    for (let day = 0; day < 7; day++) {
      for (let hour = 0; hour < 24; hour++) {
        const body = bodyAt({
          key: 'u:andrea',
          blocks,
          date: on(day),
          time: `${String(hour).padStart(2, '0')}:15`,
        });
        expect(buildBodyBlock(body)).toBe('');
      }
    }
  });

  it('says a night shift is a long time awake, and its sleep a day sleep', () => {
    const blocks = weekOf('Mika');

    const off = bodyAt({ key: 'u:mika', blocks, date: on(1), time: '07:00' });
    expect(buildBodyBlock(off)).toContain(
      'You have been up since 10:30 yesterday.',
    );

    const later = bodyAt({ key: 'u:mika', blocks, date: on(1), time: '18:00' });
    expect(later.byDay).toBe(true);
    expect(buildBodyBlock(later)).toContain(
      'You slept about seven hours during the day.',
    );
  });
});

describe('a hangover', () => {
  it('follows the night out it is authored after', () => {
    const body = sap(5, '10:00');
    expect(body.hungover).toBe('a night out');
    expect(buildBodyBlock(body)).toContain(
      'You woke up hungover after a night out.',
    );
  });

  it('is gone by the evening, and not on a quiet morning', () => {
    expect(sap(5, '18:00').hungover).toBeNull();
    expect(sap(3, '10:00').hungover).toBeNull();
  });

  it('counts for the whole of the day when the day is written at once', () => {
    const body = bodyAt(
      {
        key: 'u:sap',
        blocks: weekOf('Sap'),
        date: on(5),
        time: DAY_READ_AT,
        after: SAP_AFTER,
      },
      { wholeDay: true },
    );
    expect(bodyDayLine(body)).toContain('woke up hungover after a night out');
  });

  it('is a chance, the same on every ask of one morning', () => {
    const never = SAP_AFTER.map((a) => ({ ...a, chance: 0 }));
    expect(sap(5, '10:00', never).hungover).toBeNull();
    const half = SAP_AFTER.map((a) => ({ ...a, chance: 0.5 }));
    const morning = ['09:00', '10:30', '13:45', '16:59'].map(
      (t) => sap(5, t, half).hungover,
    );
    expect(new Set(morning).size).toBe(1);
  });

  it('is read off nothing after a trip, which her week does not know about', () => {
    const body = bodyAt({
      key: 'u:sap',
      blocks: weekOf('Sap'),
      date: on(5),
      time: '10:00',
      after: SAP_AFTER,
      awayLately: true,
    });
    expect(body.hungover).toBeNull();
    expect(body.sore).toBeNull();

    expect(body.slept).toBe(5);
  });
});

describe('soreness', () => {
  it('is the day after, and only the day after', () => {
    expect(sap(6, '12:00').sore).toEqual({
      from: 'a day on the mountain',
      daysAgo: 1,
    });
    expect(sap(7, '12:00').sore).toEqual({
      from: 'a day on the mountain',
      daysAgo: 1,
    });
    expect(sap(8, '12:00').sore).toBeNull();
    expect(buildBodyBlock(sap(7, '12:00'))).toContain(
      'You are sore from a day on the mountain yesterday.',
    );
  });
});

describe('a cold', () => {
  it('runs its days in order, three to five of them', () => {
    let seen = 0;
    for (let k = 0; k < 40; k++) {
      let prev: { day: number; of: number } | null = null;
      for (let day = 20_000; day < 20_400; day++) {
        const cold = coldOn(`u:${k}`, day);
        if (cold) {
          expect(cold.of).toBeGreaterThanOrEqual(COLD_SHORTEST);
          expect(cold.of).toBeLessThanOrEqual(COLD_LONGEST);

          if (cold.day > 1 && day > 20_000) {
            expect(prev).toEqual({ day: cold.day - 1, of: cold.of });
          }
          if (cold.day === 1) seen += 1;
        }
        prev = cold;
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('comes about as often as colds do: two to five a year', () => {
    let colds = 0;
    const keys = 200;
    for (let k = 0; k < keys; k++) {
      for (let day = 20_000; day < 20_000 + 3 * 365; day++) {
        if (coldOn(`pair:${k}`, day)?.day === 1) colds += 1;
      }
    }
    const perYear = colds / keys / 3;
    expect(perYear).toBeGreaterThan(2);
    expect(perYear).toBeLessThan(5);
  });

  it('is said by how it feels, never by when it will end', () => {
    const say = (day: number, of: number) =>
      buildBodyBlock({ ...sap(2, '12:00'), cold: { day, of } });
    expect(say(1, 4)).toContain('coming down with a cold');
    expect(say(2, 4)).toContain('You have a cold, day two of it');
    expect(say(4, 4)).toContain('getting over a cold');
    expect(say(2, 4)).not.toMatch(/four|of 4/);
  });
});

describe('what it does to her mood', () => {
  it('moves nothing on an ordinary day', () => {
    expect(bodyOffsets(sap(2, '12:00'))).toEqual({ energy: 0, valence: 0 });
    expect(energyDrain(sap(2, '12:00'))).toBe(0);
  });

  it('lowers her resting energy and valence on a bad one, never raises them', () => {
    const rough = bodyOffsets(sap(6, '12:00'));
    expect(rough.energy).toBeLessThan(0);
    expect(rough.valence).toBeLessThan(0);
    expect(energyDrain(sap(6, '12:00'))).toBeGreaterThan(0);
  });

  it('stops at the floor whatever is stacked', () => {
    const everything: Body = {
      ...sap(6, '12:00'),
      short: 20,
      overAwake: 20,
      hungover: 'a night out',
      sore: { from: 'a day on the mountain', daysAgo: 1 },
      cold: { day: 2, of: 4 },
    };
    expect(bodyOffsets(everything)).toEqual(BODY_FLOOR);
    expect(energyDrain(everything)).toBe(2);
  });

  it('adds to the drives on one clock, and leaves it alone with no week', () => {
    expect(withBody(AT_BASELINE, null, new Date())).toBe(AT_BASELINE);
    const reading = {
      key: 'u:sap',
      blocks: weekOf('Sap'),
      timezone: 'UTC',
      after: SAP_AFTER,
    };
    const at = new Date(`${on(5)}T10:00:00Z`);
    const clock = withBody(() => ({ ...NO_REST, energy: -1 }), reading, at);
    expect(clock(0).energy).toBeCloseTo(
      -1 + bodyOffsets(bodyOf(reading, at)).energy,
    );

    expect(clock(8 * 60 * 60 * 1000).energy).toBeGreaterThan(clock(0).energy);
  });

  it('rests inside the axis however low her baseline', () => {
    const config = {
      ...DEFAULT_EMOTION_CONFIG,
      baseline: { ...DEFAULT_EMOTION_CONFIG.baseline, energy: 10 },
    };
    const low = { ...initialState(config), energy: 5 };
    const after = relax(low, config, 6 * 60 * 60 * 1000, () => ({
      ...NO_REST,
      energy: BODY_FLOOR.energy,
    }));
    expect(after.energy).toBeGreaterThanOrEqual(0);
  });
});

describe('the authored habits', () => {
  const authored = Object.entries(COMPANION_PERSONAS).flatMap(([name, p]) =>
    (p.body ?? []).map((a) => ({ name, ...a })),
  );

  it('exist', () => {
    expect(authored.length).toBeGreaterThan(0);
  });

  it.each(authored.map((a) => [a.name, a.after, a]))(
    '%s / %s names something in their week, and is said gender-free',
    (name, _after, a) => {
      const habit = a as BodyAfter & { name: string };
      expect(habit.chance).toBeGreaterThan(0);
      expect(habit.chance).toBeLessThanOrEqual(1);
      const week = WEEK_TEMPLATES[name];
      expect(week).toBeDefined();
      expect(
        week.blocks.some((b) =>
          b.activity.toLowerCase().includes(habit.after.toLowerCase()),
        ),
      ).toBe(true);
      expect(habit.from).not.toMatch(/\b(she|her|hers|he|him|his|your)\b/i);
      expect(habit.from).not.toMatch(/[—–]/);
    },
  );

  it('say nothing gendered and no dash, any day of any week', () => {
    for (const [name, week] of Object.entries(WEEK_TEMPLATES)) {
      const after = sure(COMPANION_PERSONAS[name]?.body ?? []);
      const blocks = weekOf(name);
      for (let day = 0; day < 14; day++) {
        for (const time of ['06:30', '11:00', '15:00', '20:00', '23:45']) {
          const body = bodyAt({
            key: `u:${name}`,
            blocks,
            date: on(day),
            time,
            after,
          });
          for (const line of [
            buildBodyBlock(body),
            buildBodyBlock({ ...body, cold: { day: 2, of: 4 } }),
            bodyDayLine(body),
          ]) {
            expect(line).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
            expect(line).not.toMatch(/[—–]/);
          }
        }
      }
      expect(week).toBeDefined();
    }
  });
});

describe('what the bug hunt found', () => {
  const at = (date: string, time: string) => new Date(`${date}T${time}:00Z`);
  const week = (rows: [string[], string, string][]): BodyInput['blocks'] =>
    rows.flatMap(([days, startTime, endTime]) =>
      days.map((dayOfWeek) => ({
        dayOfWeek,
        startTime,
        endTime,
        activity: 'Asleep',
        isRecurring: true,
      })),
    );
  const ALL = [
    'MONDAY',
    'TUESDAY',
    'WEDNESDAY',
    'THURSDAY',
    'FRIDAY',
    'SATURDAY',
    'SUNDAY',
  ];

  it('relaxes toward a wake-up from the minute it happens, not the hour before', () => {
    const reading = {
      key: 'u:sap',
      blocks: weekOf('Sap'),
      timezone: 'UTC',
      after: SAP_AFTER,
    };
    const config = DEFAULT_EMOTION_CONFIG;
    const start = at('2026-10-17', '07:01');
    const once = relax(
      initialState(config),
      config,
      60 * 60 * 1000,
      withBody(AT_BASELINE, reading, start),
    );

    const woke = at('2026-10-17', '08:00');
    const exact = relax(
      relax(
        initialState(config),
        config,
        woke.getTime() - start.getTime(),
        withBody(AT_BASELINE, reading, start),
      ),
      config,
      60 * 1000,
      withBody(AT_BASELINE, reading, woke),
    );

    expect(once.energy).toBeCloseTo(exact.energy, 6);
    expect(once.energy).toBeGreaterThan(49);
  });

  it('runs one cold at a time, never restarting or bringing one back', () => {
    const days = ['11', '12', '13', '14', '15'].map((d) =>
      coldOn('pair:438', dayNumber(`2026-03-${d}`)),
    );
    for (let i = 1; i < days.length; i++) {
      const [was, now] = [days[i - 1], days[i]];
      if (was && now && now.day !== 1) {
        expect(now).toEqual({ day: was.day + 1, of: was.of });
      }
    }
    for (let k = 0; k < 2000; k++) {
      let prev: { day: number; of: number } | null = null;
      let clear = 7;
      for (let day = 20_000; day < 20_000 + 2 * 365; day++) {
        const cold = coldOn(`pair:${k}`, day);
        if (cold && day > 20_000) {
          if (cold.day === 1) expect(clear).toBeGreaterThanOrEqual(7);
          else expect(prev).toEqual({ day: cold.day - 1, of: cold.of });
        }
        clear = cold ? 0 : clear + 1;
        prev = cold;
      }
    }
  });

  it('owes sleep against what she has had, not a nap still to come', () => {
    const blocks = week([
      [ALL.filter((d) => d !== 'THURSDAY'), '00:00', '08:00'],
      [['THURSDAY'], '00:00', '04:00'],
      [['THURSDAY'], '13:00', '17:00'],
    ]);
    const body = bodyAt({
      key: 'k',
      blocks,
      date: '2026-10-15',
      time: '09:00',
    });
    expect(body.slept).toBe(4);
    expect(body.usual).toBe(8);
    expect(body.lastShort).toBe(4);
  });

  it('files a sleep ending at midnight under the day it ends on, everywhere', () => {
    const blocks = week([
      [
        ALL.filter((d) => d !== 'WEDNESDAY' && d !== 'THURSDAY'),
        '16:00',
        '00:00',
      ],
      [['WEDNESDAY'], '20:00', '00:00'],
      [['THURSDAY'], '12:00', '00:00'],
    ]);
    const body = bodyAt({
      key: 'k',
      blocks,
      date: '2026-10-15',
      time: '01:00',
    });
    expect(body.slept).toBe(4);
    expect(body.lastShort).toBe(4);
    expect(body.short).toBeGreaterThanOrEqual(4);
  });

  it('reads the same usual night whatever the weekday, with a night split at midnight', () => {
    const blocks = week([
      [ALL, '23:00', '00:00'],
      [['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY'], '00:00', '03:00'],
      [['THURSDAY', 'FRIDAY', 'SATURDAY'], '00:00', '07:00'],
    ]);
    const usual = (date: string) =>
      bodyAt({ key: 'k', blocks, date, time: '12:00' }).usual;
    for (let d = 0; d < 7; d++) expect(usual(on(d))).toBe(4);
  });

  it('says yesterday only of yesterday', () => {
    const late = sap(7, '00:30');
    expect(late.sore).toEqual({ from: 'a day on the mountain', daysAgo: 2 });
    expect(buildBodyBlock(late)).toContain(
      'You are sore from a day on the mountain the day before yesterday.',
    );

    const blocks = week([[['MONDAY'], '01:30', '10:30']]);
    const line = buildBodyBlock(
      bodyAt({ key: 'k', blocks, date: '2026-10-14', time: '12:00' }),
    );
    expect(line).toContain('You have been up since Monday at 10:30.');
    expect(line).not.toMatch(/yesterday|last night/);
  });

  it('finds two jumps in one scan step', () => {
    const blocks = [
      ...weekOf('Sap'),
      {
        dayOfWeek: 'SATURDAY',
        startTime: '08:05',
        endTime: '08:30',
        activity: 'Asleep',
        isRecurring: true,
      },
    ];
    const reading = { key: 'u:sap', blocks, timezone: 'UTC', after: SAP_AFTER };
    const start = at('2026-10-17', '07:55');
    const clock = withBody(AT_BASELINE, reading, start);
    expect(clock.edges?.(0, 15 * 60 * 1000)).toEqual([
      5 * 60 * 1000,
      10 * 60 * 1000,
    ]);
  });

  it('says the hours of the time before, never that they were not much more', () => {
    const blocks = week([
      [
        ALL.filter((d) => d !== 'WEDNESDAY' && d !== 'THURSDAY'),
        '00:00',
        '08:00',
      ],
      [['WEDNESDAY'], '00:00', '07:00'],
      [['THURSDAY'], '00:00', '03:00'],
    ]);
    const line = buildBodyBlock(
      bodyAt({ key: 'k', blocks, date: '2026-10-15', time: '12:00' }),
    );
    expect(line).toContain(
      'You slept about three hours last night, and about seven the time before.',
    );
    expect(line).not.toMatch(/not much more/);
  });
});

describe('a sick day', () => {
  it('falls only on a cold’s middle days, about one a cold', () => {
    let sick = 0;
    let colds = 0;
    for (let k = 0; k < 300; k++) {
      for (let day = 20_000; day < 20_000 + 365; day++) {
        const cold = coldOn(`pair:${k}`, day);
        if (cold?.day === 1) colds += 1;
        if (offSick(`pair:${k}`, day)) {
          sick += 1;
          expect(cold).not.toBeNull();
          expect(cold!.day).toBeGreaterThan(1);
          expect(cold!.day).toBeLessThan(cold!.of);
        }
      }
    }
    const perCold = sick / colds;
    expect(perCold).toBeGreaterThan(0.5);
    expect(perCold).toBeLessThan(1.5);
  });

  it('turns that day’s waking hours into home, and leaves rest and other days', () => {
    const week = [
      {
        dayOfWeek: 'TUESDAY',
        activity: 'Asleep',
        energyLevel: 1,
        adherence: 0.9,
        isDynamic: false,
      },
      {
        dayOfWeek: 'TUESDAY',
        activity: 'Shift at the store',
        energyLevel: 4,
        adherence: 0.9,
        isDynamic: true,
      },
      {
        dayOfWeek: 'TUESDAY',
        activity: 'Going out',
        energyLevel: 5,
        adherence: 0.9,
        isDynamic: false,
      },
      {
        dayOfWeek: 'WEDNESDAY',
        activity: 'Shift at the store',
        energyLevel: 4,
        adherence: 0.9,
        isDynamic: true,
      },
    ];
    const home = homeSick(week, 'TUESDAY');
    expect(home.map((b) => b.activity)).toEqual([
      'Asleep',
      HOME_SICK,
      HOME_SICK,
      'Shift at the store',
    ]);
    expect(home[1].energyLevel).toBeGreaterThanOrEqual(3);
    expect(home[1].isDynamic).toBe(false);
    expect(week[1].activity).toBe('Shift at the store');
  });

  it('is said, and the day is written as one, and never on a trip', () => {
    let key = '';
    let day = 0;
    for (let k = 0; !key && k < 500; k++) {
      for (let d = 20_376; d < 20_376 + 120; d++) {
        if (offSick(`pair:${k}`, d)) {
          key = `pair:${k}`;
          day = d;
          break;
        }
      }
    }
    const input = {
      key,
      blocks: weekOf('Sap'),
      date: dateOf(day),
      time: '12:00',
      after: SAP_AFTER,
    };
    const body = bodyAt(input);
    expect(body.offSick).toBe(true);
    expect(buildBodyBlock(body)).toContain('You are staying home sick today.');
    expect(bodyDayLine(bodyAt(input, { wholeDay: true }))).toContain(
      'stayed home sick',
    );
    expect(bodyAt({ ...input, onTrip: true }).offSick).toBe(false);
  });
});

describe('jet lag', () => {
  const DAY_MS = 86_400_000;
  const landed = new Date('2026-10-20T06:00:00Z');
  const tokyo = {
    timezone: 'Asia/Tokyo',
    departsAt: landed,
    returnsAt: new Date(landed.getTime() + 10 * DAY_MS),
  };

  it('comes from crossing three zones or more, a day for every two, four at most', () => {
    const first = jetLagAt([tokyo], 'America/Los_Angeles', landed);
    expect(first).toEqual({ hours: 16, day: 1, of: 4, home: false });
    expect(
      jetLagAt(
        [tokyo],
        'America/Los_Angeles',
        new Date(landed.getTime() + 4 * DAY_MS),
      ),
    ).toBeNull();
    const near = { ...tokyo, timezone: 'America/Denver' };
    expect(jetLagAt([near], 'America/Los_Angeles', landed)).toBeNull();
    const chicago = { ...tokyo, timezone: 'America/New_York' };
    expect(jetLagAt([chicago], 'America/Los_Angeles', landed)).toEqual({
      hours: 3,
      day: 1,
      of: 2,
      home: false,
    });
  });

  it('comes back with her, and is nothing before she leaves', () => {
    const home = new Date(tokyo.returnsAt.getTime() + DAY_MS);
    expect(jetLagAt([tokyo], 'America/Los_Angeles', home)).toEqual({
      hours: 16,
      day: 2,
      of: 4,
      home: true,
    });
    expect(
      jetLagAt(
        [tokyo],
        'America/Los_Angeles',
        new Date(landed.getTime() - DAY_MS),
      ),
    ).toBeNull();
  });

  it('is said, weighs on her energy and eases, and is read through the reading', () => {
    const reading = {
      key: 'u:sap',
      blocks: weekOf('Sap'),
      timezone: 'Asia/Tokyo',
      homeTimezone: 'America/Los_Angeles',
      trips: [tokyo],
      onTrip: true,
      awayLately: true,
    };
    const first = bodyOf(reading, new Date(landed.getTime() + 2 * 3_600_000));
    expect(first.jetLag?.day).toBe(1);
    expect(buildBodyBlock(first)).toContain(
      'You are jet-lagged, sixteen hours off since landing',
    );
    const later = bodyOf(reading, new Date(landed.getTime() + 3 * DAY_MS));
    expect(later.jetLag?.day).toBe(4);
    expect(bodyOffsets(first).energy).toBeLessThan(bodyOffsets(later).energy);
  });
});

describe('how it looks', () => {
  const plain = sap(2, '12:00');

  it('shows nothing on an ordinary day', () => {
    expect(bodyLooks(plain)).toBeNull();
    expect(
      bodyLooks({ ...plain, sore: { from: 'skiing', daysAgo: 1 } }),
    ).toBeNull();
  });

  it('shows a cold, a hangover and a short night in the face', () => {
    expect(bodyLooks({ ...plain, cold: { day: 2, of: 4 } })).toMatch(
      /red, sore-looking nose/,
    );
    expect(bodyLooks({ ...plain, cold: { day: 1, of: 4 } })).toMatch(/pale/);
    expect(bodyLooks({ ...plain, hungover: 'a night out' })).toMatch(
      /puffy eyes/,
    );
    expect(bodyLooks({ ...plain, short: 5 })).toMatch(/dark circles/);
  });

  it('says nothing gendered and no dash', () => {
    const all = bodyLooks({
      ...plain,
      cold: { day: 2, of: 4 },
      hungover: 'a night out',
      short: 5,
    });
    expect(all).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
    expect(all).not.toMatch(/[—–]/);
  });
});

describe('what the second bug hunt found', () => {
  const DAY_MS = 86_400_000;

  it('finds a jump inside a minute, and moves on from it', () => {
    const leaves = new Date('2026-10-20T07:59:30Z');
    const reading = {
      key: 'u:sap',
      blocks: weekOf('Sap'),
      timezone: 'Asia/Tokyo',
      homeTimezone: 'America/Los_Angeles',
      trips: [
        {
          timezone: 'Asia/Tokyo',
          departsAt: leaves,
          returnsAt: new Date(leaves.getTime() + 10 * DAY_MS),
        },
      ],
    };
    const from = new Date('2026-10-20T07:59:00Z');
    const edges = withBody(AT_BASELINE, reading, from).edges?.(0, 50_000);
    expect(edges).toEqual([30_000]);
  });

  it('keeps jet lag through a daylight saving change', () => {
    const phoenix = {
      timezone: 'America/Phoenix',
      departsAt: new Date('2026-10-31T12:00:00Z'),
      returnsAt: new Date('2026-11-05T12:00:00Z'),
    };
    for (const at of ['2026-11-01T05:59:00Z', '2026-11-01T06:00:00Z']) {
      expect(jetLagAt([phoenix], 'America/New_York', new Date(at))).toEqual({
        hours: 3,
        day: 1,
        of: 2,
        home: false,
      });
    }
  });

  it('is not cured by a short hop after a long trip', () => {
    const tokyo = {
      timezone: 'Asia/Tokyo',
      departsAt: new Date('2026-10-04T12:00:00Z'),
      returnsAt: new Date('2026-10-14T12:00:00Z'),
    };
    const denver = {
      timezone: 'America/Denver',
      departsAt: new Date('2026-10-15T12:00:00Z'),
      returnsAt: new Date('2026-10-17T12:00:00Z'),
    };
    expect(
      jetLagAt([tokyo, denver], 'America/Los_Angeles', denver.departsAt),
    ).toEqual({ hours: 16, day: 2, of: 4, home: true });
  });

  it('dates a sick day by the day she woke, as the schedule carries it overnight', () => {
    const days = [
      'MONDAY',
      'TUESDAY',
      'WEDNESDAY',
      'THURSDAY',
      'FRIDAY',
      'SATURDAY',
      'SUNDAY',
    ];
    const blocks = days.flatMap((dayOfWeek) => [
      {
        dayOfWeek,
        startTime: '22:00',
        endTime: '02:00',
        activity: 'Working the bar',
        isRecurring: true,
      },
      {
        dayOfWeek,
        startTime: '03:00',
        endTime: '08:00',
        activity: 'Asleep',
        isRecurring: true,
      },
    ]);

    let key = '';
    let sickDay = 0;
    for (let k = 0; !key && k < 500; k++) {
      for (let d = 20_376; d < 20_376 + 200; d++) {
        if (offSick(`p:${k}`, d) && !offSick(`p:${k}`, d - 1)) {
          key = `p:${k}`;
          sickDay = d;
          break;
        }
      }
    }
    const at = (day: number, time: string) =>
      bodyAt({ key, blocks, date: dateOf(day), time }).offSick;

    expect(at(sickDay, '01:00')).toBe(false);
    expect(at(sickDay, '12:00')).toBe(true);

    expect(at(sickDay + 1, '01:00')).toBe(true);
  });
});
