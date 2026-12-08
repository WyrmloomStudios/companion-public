import {
  atAnOccasion,
  outfitEffectOf,
  outfitFor,
  plausibleAt,
  registerAt,
  registerOf,
  resolveOutfit,
  stayedOutOvernight,
  wornAs,
} from './clothing';

const now = new Date();
const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000);

const AFTERNOON = 15;

describe('the two cases that drove this', () => {
  it('keeps everyday clothes across nine hours of one day', () => {
    expect(
      outfitFor({
        last: { wearing: 'jeans and a grey hoodie', at: ago(9) },
        hour: 19,
        now,
      }),
    ).toBe('jeans and a grey hoodie');
  });

  it.each([
    'a black dress and heels',
    'a collared shirt and dress shoes',
    'a navy suit',
    'my swimming costume',
    'gym leggings and a running top',
  ])('does not keep %j across the same nine hours', (wearing) => {
    expect(outfitFor({ last: { wearing, at: ago(9) }, hour: 19, now })).toBe(
      null,
    );
  });

  it('keeps the smart outfit across an evening, though', () => {
    expect(
      outfitFor({
        last: { wearing: 'a black dress and heels', at: ago(3) },
        hour: 22,
        now,
      }),
    ).toBe('a black dress and heels');
  });
});

describe('what kind of clothes they are', () => {
  it.each([
    ['jeans and a grey hoodie', 'everyday'],
    ['an oversized jumper', 'everyday'],
    ['a black dress and heels', 'smart'],
    ['a collared shirt', 'smart'],
    ['dress shoes and slacks', 'smart'],
    ['a bikini', 'active'],
    ['my gym kit', 'active'],
    ['pyjamas', 'sleep'],
    ['a dressing gown', 'sleep'],
    ['just a t-shirt', 'sleep'],
  ] as const)('reads %j as %s', (wearing, expected) => {
    expect(registerOf(wearing)).toBe(expected);
  });

  it('treats an unknown or missing outfit as everyday', () => {
    expect(registerOf(null)).toBe('everyday');
    expect(registerOf('   ')).toBe('everyday');
    expect(registerOf('something comfortable')).toBe('everyday');
  });

  it('resolves an outfit that matches two registers by order', () => {
    expect(registerOf('a dressing gown over my swimming costume')).toBe(
      'sleep',
    );
  });
});

describe('whether she slept in between', () => {
  it('drops the outfit across a night', () => {
    expect(
      outfitFor({
        last: { wearing: 'jeans and a hoodie', at: ago(10) },
        hour: 9,
        now,
      }),
    ).toBeNull();
  });

  it('keeps it for somebody who is simply up late', () => {
    expect(
      outfitFor({
        last: { wearing: 'jeans and a hoodie', at: ago(2) },
        hour: 5,
        now,
      }),
    ).toBe('jeans and a hoodie');
  });

  it('needs the hour to decide, and keeps the outfit without one', () => {
    expect(outfitFor({ last: { wearing: 'a hoodie', at: ago(9) }, now })).toBe(
      'a hoodie',
    );
  });
});

describe('what she said, and what there is to go on', () => {
  it('uses what she said this time, whatever was before', () => {
    expect(
      outfitFor({
        wearing: 'the black dress from last night',
        last: { wearing: 'a hoodie', at: ago(1) },
        hour: AFTERNOON,
        now,
      }),
    ).toBe('the black dress from last night');
  });

  it('says nothing when there is nothing to go on', () => {
    expect(outfitFor({ now })).toBeNull();
    expect(outfitFor({ last: null, now })).toBeNull();
    expect(outfitFor({ last: { wearing: '  ', at: ago(1) }, now })).toBeNull();
  });

  it('ignores a gap that runs backwards', () => {
    expect(
      outfitFor({ last: { wearing: 'a hoodie', at: ago(-2) }, now }),
    ).toBeNull();
  });

  it('trims what it carries forward', () => {
    expect(
      outfitFor({
        last: { wearing: '  a grey hoodie  ', at: ago(1) },
        hour: AFTERNOON,
        now,
      }),
    ).toBe('a grey hoodie');
  });
});

describe('what a photograph does to what we know about her outfit', () => {
  it('sets it when she named something and is in the picture', () => {
    expect(outfitEffectOf({ wearing: 'a grey hoodie' })).toBe('set');
  });

  it('leaves it alone for a photograph of something else', () => {
    expect(outfitEffectOf({ wearing: 'a grey hoodie', subject: 'scene' })).toBe(
      'unchanged',
    );
  });

  it('leaves it alone when she named nothing at all', () => {
    expect(outfitEffectOf({})).toBe('unchanged');
    expect(outfitEffectOf({ wearing: '   ' })).toBe('unchanged');
  });
});

describe('whether an outfit makes sense at this hour', () => {
  it('calls glamour at three in the morning implausible', () => {
    expect(plausibleAt('smart', 3)).toBe(false);
    expect(plausibleAt('active', 3)).toBe(false);
  });

  it('allows it when something she has been doing explains it', () => {
    expect(plausibleAt('smart', 3, { atAnOccasion: true })).toBe(true);
  });

  it('never objects to everyday clothes or to sleepwear', () => {
    for (const hour of [0, 3, 9, 15, 21, 23]) {
      expect(plausibleAt('everyday', hour)).toBe(true);
      expect(plausibleAt('sleep', hour)).toBe(true);
    }
  });

  it('does not object to dressing up during the day', () => {
    for (const hour of [9, 13, 19, 21]) {
      expect(plausibleAt('smart', hour)).toBe(true);
    }
  });

  it('reads an occasion off what she has been doing', () => {
    expect(atAnOccasion(['At a wedding reception'])).toBe(true);
    expect(atAnOccasion(['Went to a gig in town'])).toBe(true);
    expect(atAnOccasion(['Repotting the monstera'])).toBe(false);
    expect(atAnOccasion([])).toBe(false);
  });
});

describe('what she would plausibly have on when she said nothing', () => {
  it('suggests sleepwear in the small hours', () => {
    expect(registerAt(3)).toBe('sleep');
    expect(registerAt(23)).toBe('sleep');
  });

  it('suggests everyday clothes during the day', () => {
    expect(registerAt(10)).toBe('everyday');
    expect(registerAt(19)).toBe('everyday');
  });

  it('does not dress her up just because she is out somewhere', () => {
    expect(registerAt(21)).toBe('everyday');
    expect(registerAt(3)).toBe('sleep');
    expect(plausibleAt('smart', 3, { atAnOccasion: true })).toBe(true);
  });

  it('falls back to everyday without a usable hour', () => {
    expect(registerAt(Number.NaN)).toBe('everyday');
  });
});

describe('an occasion has to be one she was actually at', () => {
  it.each([
    'Opening a jar in the kitchen',
    'Playing ball with the dog',
    'Watching a concert on television',
    'Cancelled the party and stayed home',
    'Getting ready for a birthday party tomorrow',
    'Repotting the monstera',
  ])('does not read %j as a night out', (activity) => {
    expect(atAnOccasion([activity])).toBe(false);
  });

  it.each([
    'At a nightclub',
    'At a wedding reception',
    'Went to a gig in town',
    'On the way back from the theatre',
    'Out at a bar with friends',
  ])('reads %j as one', (activity) => {
    expect(atAnOccasion([activity])).toBe(true);
  });
});

describe('registers, after the second pass', () => {
  it.each([
    ['a black dress', 'smart'],
    ['a red evening dress', 'smart'],
    ['my black silk dress', 'smart'],

    ['a collar shirt', 'smart'],
    ['my robe', 'sleep'],
    ['a silk robe', 'sleep'],
  ] as const)('now reads %j as %s', (wearing, expected) => {
    expect(registerOf(wearing)).toBe(expected);
  });

  it.each([
    'jeans and a smart watch',
    'a tie-dye t-shirt and jeans',
    'a hoodie with a first-aid kit clipped to the belt',
    'a t-shirt with elephant trunks printed on it',
    'black leggings and an oversized jumper',
    'dressed in jeans and a hoodie',
  ])('no longer misreads %j', (wearing) => {
    expect(registerOf(wearing)).toBe('everyday');
  });
});

describe('likely sleep, measured rather than rounded', () => {
  const at = (h: number, m = 0) => {
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
  };

  const kept = (
    wearing: string,
    from: Date,
    to: Date,
    hour: number,
  ): boolean => {
    const last = from > to ? new Date(from.getTime() - 86_400_000) : from;
    return outfitFor({ last: { wearing, at: last }, hour, now: to }) !== null;
  };

  it('keeps a morning outfit across an ordinary four hours', () => {
    expect(kept('jeans and a hoodie', at(7, 15), at(11, 16), 11)).toBe(true);
    expect(kept('jeans and a hoodie', at(6, 59), at(10, 59), 10)).toBe(true);
  });

  it('still drops one across a real night', () => {
    expect(kept('jeans and a hoodie', at(23), at(9), 9)).toBe(false);
  });

  it('keeps one for somebody simply up late', () => {
    expect(kept('jeans and a hoodie', at(3), at(5), 5)).toBe(true);
  });

  it('keeps sleepwear through the night it was worn for', () => {
    expect(kept('pyjamas', at(23), at(3), 3)).toBe(true);
    expect(kept('pyjamas', at(23), at(9), 9)).toBe(true);
  });
});

describe('a night spent somewhere else', () => {
  it.each([
    'Stayed over at Priya the whole night',
    'Crashed on the sofa at a friend place',
    'Spent the night at the festival',
    'Out all night and only just got in',
    'Woke up at someone else flat',
    'Stayed in a hotel near the venue',
    'Camping, two nights',
    'Took the sleeper train up',
  ])('reads %j as away', (activity) => {
    expect(stayedOutOvernight([activity])).toBe(true);
  });

  it.each([
    'Stayed in and watched a film',
    'Slept badly',
    'Slept in until eleven',
    'Went home after',
    'Stayed over at a friend and then went home',
    'Planning to stay over at Priya tomorrow',
    'Back in my own bed by one',
    'At home all evening',
    'A quiet night',
    'Had a nap',
  ])('does not read %j as away', (activity) => {
    expect(stayedOutOvernight([activity])).toBe(false);
  });

  it('is false with nothing to go on', () => {
    expect(stayedOutOvernight()).toBe(false);
    expect(stayedOutOvernight([])).toBe(false);
  });
});

describe('what the outfit has been through', () => {
  const overnight = {
    last: {
      wearing: 'jeans and a grey jumper',
      at: new Date('2026-10-02T18:00:00Z'),
    },
    hour: 9,
    now: new Date('2026-10-03T09:00:00Z'),
  };

  it('ends the outfit when nothing says she was away', () => {
    expect(resolveOutfit({ wearing: null, ...overnight })).toBeNull();
  });

  it('keeps it, slept in, when something does', () => {
    expect(
      resolveOutfit({ wearing: null, ...overnight, awayOvernight: true }),
    ).toEqual({
      wearing: 'jeans and a grey jumper',
      condition: 'slept_in',
      from: 'inherited',
      since: expect.any(String),
    });
  });

  it('still expires it by the register, so she is not in it for days', () => {
    expect(
      resolveOutfit({
        wearing: null,
        ...overnight,
        awayOvernight: true,
        now: new Date('2026-10-04T09:00:00Z'),
      }),
    ).toBeNull();
  });

  it('treats her own words as fresh, whatever the row said', () => {
    expect(
      resolveOutfit({
        wearing: 'a clean white shirt',
        last: { ...overnight.last, condition: 'slept_in' },
        hour: 9,
        now: new Date('2026-10-02T19:00:00Z'),
      }),
    ).toEqual({
      wearing: 'a clean white shirt',
      condition: 'fresh',
      from: 'stated',
    });
  });

  it('carries a condition forward rather than laundering it', () => {
    expect(
      resolveOutfit({
        wearing: null,
        last: {
          wearing: 'a black dress',
          at: new Date('2026-10-02T20:00:00Z'),
          condition: 'slept_in',
        },
        hour: 21,
        now: new Date('2026-10-02T21:00:00Z'),
      }),
    ).toEqual({
      wearing: 'a black dress',
      condition: 'slept_in',
      from: 'inherited',
      since: expect.any(String),
    });
  });
});

describe('naming an outfit for a photograph', () => {
  it('says nothing extra when it is fresh', () => {
    expect(
      wornAs({ wearing: 'a grey hoodie', condition: 'fresh', from: 'stated' }),
    ).toBe('a grey hoodie');
  });

  it('describes the derived condition visually', () => {
    expect(
      wornAs({
        wearing: 'a grey hoodie',
        condition: 'slept_in',
        from: 'inherited',
      }),
    ).toBe('a grey hoodie, slept in and creased');
  });

  it('passes null through, because unspecified is a real answer', () => {
    expect(wornAs(null)).toBeNull();
  });
});

describe('a phrase split by extra whitespace', () => {
  it.each([
    ['gym  leggings and a vest', 'active'],
    ['a dressing\n gown', 'sleep'],
  ])('still reads %j as %s', (said, expected) => {
    expect(registerOf(said)).toBe(expected);
  });
});

describe('what the overnight detector must not accept', () => {
  it.each([
    'Woke up at six',
    'Woke up in my own bed',
    'Stayed in the flat overnight',
    'An overnight shift at the hospital',
  ])('does not read %j as away', (activity) => {
    expect(stayedOutOvernight([activity])).toBe(false);
  });

  it('honours a veto in a different entry', () => {
    expect(
      stayedOutOvernight(['Stayed over at Priya', 'Went home and changed']),
    ).toBe(false);
  });

  it.each(['Slept in a hotel', 'Stayed in her hotel overnight'])(
    'still reads %j as away',
    (activity) => {
      expect(stayedOutOvernight([activity])).toBe(true);
    },
  );
});
