import {
  buildLookPrompt,
  buildMetBlock,
  dayBounds,
  busyFrom,
  drawnWeek,
  eligiblePairs,
  fitsTheDays,
  FIRST_NO_MS,
  hoursWindow,
  localDateIn,
  LONGEST_NO_MS,
  meetingConstraint,
  mentionsUser,
  numberRefs,
  metLines,
  nextLookAfterNo,
  Party,
  pick,
  regardOf,
  regardWords,
  Side,
  SideTake,
  toLookAnswer,
  whenMet,
} from './meetings';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-12T22:50:00Z');
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

function active(id: string, name: string, extra: Partial<Party> = {}): Party {
  return {
    companionId: id,
    name,
    worldId: 'earth',
    conversationId: `conv-${id}`,
    profileId: null,
    began: new Date(NOW.getTime() - 30 * DAY),
    lately: true,
    ...extra,
  };
}

function stranger(id: string, name: string, extra: Partial<Party> = {}) {
  return active(id, name, {
    conversationId: null,
    profileId: `week-${id}`,
    began: new Date(NOW.getTime() - 3 * DAY),
    lately: false,
    ...extra,
  });
}

const none = { met: [], looks: [], names: [], now: NOW };

describe('who may meet', () => {
  const sap = active('a', 'Sap');
  const dawn = active('b', 'Dawn');
  const ember = active('c', 'Ember');
  const ids = (pairs: [Party, Party][]) =>
    pairs.map(([x, y]) => `${x.name}+${y.name}`);

  it('is every pair in one world, lower id first', () => {
    expect(
      ids(eligiblePairs({ ...none, parties: [dawn, ember, sap] })),
    ).toEqual(['Sap+Dawn', 'Sap+Ember', 'Dawn+Ember']);
  });

  it('is nobody across worlds', () => {
    const maze = active('d', 'Maze', { worldId: 'pillous' });
    expect(eligiblePairs({ ...none, parties: [sap, maze] })).toEqual([]);
  });

  it('is not a pair who already met, either way round', () => {
    const met = [
      {
        companionId: 'b',
        otherId: 'a',
        metAt: new Date(NOW.getTime() - 60 * DAY),
      },
    ];
    expect(
      ids(eligiblePairs({ ...none, parties: [sap, dawn, ember], met })),
    ).toEqual(['Sap+Ember', 'Dawn+Ember']);
  });

  it('is nobody who met anybody in the last fortnight', () => {
    const met = [
      {
        companionId: 'a',
        otherId: 'z',
        metAt: new Date(NOW.getTime() - 3 * DAY),
      },
    ];
    expect(
      ids(eligiblePairs({ ...none, parties: [sap, dawn, ember], met })),
    ).toEqual(['Dawn+Ember']);
  });

  it('is not a pair still waiting out a no', () => {
    const looks = [
      {
        firstId: 'a',
        secondId: 'b',
        nextLookAt: new Date(NOW.getTime() + DAY),
      },
      {
        firstId: 'a',
        secondId: 'c',
        nextLookAt: new Date(NOW.getTime() - DAY),
      },
    ];
    expect(
      ids(eligiblePairs({ ...none, parties: [sap, dawn, ember], looks })),
    ).toEqual(['Sap+Ember', 'Dawn+Ember']);
  });

  it('is not a relationship that just began, or just began again', () => {
    const reset = active('b', 'Dawn', {
      began: new Date(NOW.getTime() - 30 * 60 * 1000),
    });
    expect(eligiblePairs({ ...none, parties: [sap, reset] })).toEqual([]);
  });

  it('is one side heard from lately, and the other anybody in the world', () => {
    const blue = active('d', 'Blue', { lately: false });
    const akiko = stranger('e', 'Akiko');
    const nour = stranger('f', 'Nour');
    expect(
      ids(eligiblePairs({ ...none, parties: [sap, blue, akiko, nour] })),
    ).toEqual(['Sap+Blue', 'Sap+Akiko', 'Sap+Nour']);

    expect(eligiblePairs({ ...none, parties: [blue, akiko, nour] })).toEqual(
      [],
    );
  });

  it('is not somebody whose place in the world was only just made', () => {
    const akiko = stranger('e', 'Akiko', {
      began: new Date(NOW.getTime() - 30 * 60 * 1000),
    });
    expect(eligiblePairs({ ...none, parties: [sap, akiko] })).toEqual([]);
  });

  it('leaves alone a pair where either already knows somebody by that name', () => {
    const names = [{ companionId: 'a', nameKey: 'dawn' }];
    expect(
      ids(eligiblePairs({ ...none, parties: [sap, dawn, ember], names })),
    ).toEqual(['Sap+Ember', 'Dawn+Ember']);
    const other = [{ companionId: 'b', nameKey: 'sap' }];
    expect(
      eligiblePairs({ ...none, parties: [sap, dawn], names: other }),
    ).toEqual([]);
  });
});

describe('how long ago', () => {
  const at = (iso: string) => new Date(iso);
  const long = at('2026-01-01T00:00:00Z');

  it('is within the week the shifts were drawn for, where each one is', () => {
    expect(drawnWeek('2026-10-12', 'America/Denver')).toEqual([
      at('2026-10-12T06:00:00Z'),
      at('2026-10-19T06:00:00Z'),
    ]);
    expect(drawnWeek('2026-10-12', 'Asia/Tokyo')).toEqual([
      at('2026-10-11T15:00:00Z'),
      at('2026-10-18T15:00:00Z'),
    ]);

    const [from, to] = drawnWeek(null, 'UTC');
    expect(from.getTime()).toBeLessThan(long.getTime());
    expect(to.getTime()).toBeGreaterThan(at('2100-01-01T00:00:00Z').getTime());
  });

  it('never reaches back into a Sunday whose blocks are next week’s', () => {
    const now = at('2026-10-12T22:50:00Z');
    const denver = {
      began: long,
      zone: 'America/Denver',
      drawn: drawnWeek('2026-10-12', 'America/Denver'),
    };
    expect(hoursWindow([denver, denver], now)).toEqual({ least: 1, most: 16 });
  });

  it('never lands on a Monday morning in Tokyo whose blocks are last week’s', () => {
    const now = at('2026-10-11T22:50:00Z');
    const tokyo = {
      began: long,
      zone: 'Asia/Tokyo',
      drawn: drawnWeek('2026-10-05', 'Asia/Tokyo'),
    };
    expect(hoursWindow([tokyo], now)).toEqual({ least: 8, most: 30 });
  });

  it('counts from the very start of the week, and of yesterday', () => {
    const now = at('2026-10-12T01:00:00Z');
    const utc = {
      began: long,
      zone: 'UTC',
      drawn: drawnWeek('2026-10-12', 'UTC'),
    };
    expect(hoursWindow([utc], now)).toEqual({ least: 1, most: 1 });
  });

  it('is never before either one’s place in the world began, and can be nothing', () => {
    const now = at('2026-10-14T22:50:00Z');
    const began = (hours: number) => ({
      began: new Date(now.getTime() - hours * 60 * 60 * 1000),
      zone: 'UTC',
      drawn: drawnWeek(null, 'UTC'),
    });

    expect(hoursWindow([began(30 * 24), began(24)], now)).toEqual({
      least: 1,
      most: 23,
    });
    expect(hoursWindow([began(30 * 24), began(0.5)], now)).toBeNull();
  });

  it('asks for that, and keeps nothing outside it', () => {
    const side = (name: string): Side => ({
      id: name.toLowerCase(),
      name,
      identity: '29',
      from: null,
      timezone: 'UTC',
      zoneAuthored: true,
      hasNumber: false,
      away: null,
      pronouns: 'they/them',
      localNow: 'Monday 20:00',
      facts: [{ ref: 'F1', line: 'You climb at Summit Gym.' }],
      plan: [],
      days: [],
    });
    const [a, b] = [side('Sap'), side('Akiko')];
    const window = { least: 8, most: 23 };
    const prompt = buildLookPrompt(
      { name: 'Earth', description: '', rules: '' },
      a,
      b,
      [],
      window,
    );
    expect(prompt).toContain('between 8 and 23 hours ago');
    expect(prompt).toContain(
      'Not while either was doing something their days already say',
    );
    const answer = (hours: number) =>
      JSON.stringify({
        met: true,
        hours_ago: hours,
        grounds: { Sap: ['F1'], Akiko: ['F1'] },
        summary: 'Sap and Akiko were on the same wall at Summit Gym.',
        Sap: {
          knows_as: 'someone from the gym',
          took_to: 'a little',
          trust: 'inclined',
          friction: 'none',
          take: 'You liked Akiko.',
        },
        Akiko: {
          knows_as: 'someone from the gym',
          took_to: 'a little',
          trust: 'inclined',
          friction: 'none',
          take: 'You liked Sap.',
        },
      });
    expect(toLookAnswer(answer(20), a, b, [], [], window)).not.toBeNull();
    expect(toLookAnswer(answer(26), a, b, [], [], window)).toBeNull();
    expect(toLookAnswer(answer(5), a, b, [], [], window)).toBeNull();
  });
});

describe('what her day already says', () => {
  const at = (iso: string) => new Date(iso);
  const evening = {
    ref: 'D1',
    ...busyFrom('2026-10-12', '18:00', '20:00', 'UTC'),
  };
  const shownAs = (ref: string) => ({ ref, line: 'whatever it said' });

  it('keeps a meeting off it, give or take half an hour', () => {
    expect(fitsTheDays(at('2026-10-12T19:00:00Z'), [evening], [])).toBe(false);
    expect(fitsTheDays(at('2026-10-12T20:20:00Z'), [evening], [])).toBe(false);
    expect(fitsTheDays(at('2026-10-12T17:20:00Z'), [evening], [])).toBe(true);
    expect(fitsTheDays(at('2026-10-12T20:40:00Z'), [evening], [])).toBe(true);
  });

  it('through midnight, too', () => {
    const late = busyFrom('2026-10-11', '23:00', '01:00', 'UTC');
    expect(late.end).toEqual(at('2026-10-12T01:00:00Z'));
    expect(fitsTheDays(at('2026-10-12T00:30:00Z'), [late], [])).toBe(false);
    expect(fitsTheDays(at('2026-10-12T02:00:00Z'), [late], [])).toBe(true);
  });

  it('in the clock she kept that day, wherever she is now', () => {
    const denver = busyFrom('2026-10-13', '17:00', '19:00', 'America/Denver');
    expect(fitsTheDays(at('2026-10-13T23:50:00Z'), [denver], [])).toBe(false);
  });

  it('unless that is where it happened, cited as its grounds', () => {
    expect(
      fitsTheDays(at('2026-10-12T19:00:00Z'), [evening], [shownAs('D1')]),
    ).toBe(true);

    const unseen = busyFrom('2026-10-12', '18:00', '20:00', 'UTC');
    expect(
      fitsTheDays(at('2026-10-12T19:00:00Z'), [unseen], [shownAs('D1')]),
    ).toBe(false);
  });
});

describe('naming the user', () => {
  it('is their name as a word, in any case, or "the user"', () => {
    expect(mentionsUser('You texted Robin after work.', ['Robin'])).toBe(true);
    expect(mentionsUser('robin was there', ['Robin'])).toBe(true);
    expect(mentionsUser('You told the user about it.', [])).toBe(true);

    expect(mentionsUser('You saw a Robinson Crusoe poster.', ['Robin'])).toBe(
      false,
    );
    expect(mentionsUser('You went to the gym.', [])).toBe(false);
    expect(mentionsUser('You went to the gym.', ['  '])).toBe(false);
  });
});

describe('choosing among them', () => {
  it('is any of them, not always the first', () => {
    expect(pick(['x', 'y', 'z'], () => 0)).toBe('x');
    expect(pick(['x', 'y', 'z'], () => 0.5)).toBe('y');
    expect(pick(['x', 'y', 'z'], () => 0.9999)).toBe('z');
    expect(pick([], () => 0.5)).toBeNull();
  });
});

describe('after a no', () => {
  it('waits three weeks, then twice as long each time, up to four months', () => {
    const wait = (looks: number) =>
      nextLookAfterNo(looks, NOW).getTime() - NOW.getTime();
    expect(wait(1)).toBe(FIRST_NO_MS);
    expect(wait(2)).toBe(2 * FIRST_NO_MS);
    expect(wait(3)).toBe(4 * FIRST_NO_MS);
    expect(wait(9)).toBe(LONGEST_NO_MS);
  });
});

const sapSide: Side = {
  id: 'a',
  name: 'Sap',
  identity: '24, works retail and skis every weekend it snows',
  from: 'Grand Junction, Colorado',
  timezone: 'America/Denver',
  zoneAuthored: true,
  pronouns: 'she/her',
  hasNumber: true,
  localNow: 'Monday 16:50',
  facts: [
    {
      ref: 'F1',
      line: 'You climb at Summit Gym on Thursdays.',
      factId: 'fact-1',
    },
  ],
  plan: [
    { ref: 'S1', line: 'yesterday (Sunday) 08:00-15:00 Skiing' },
    { ref: 'S2', line: 'today (Monday) 10:00-18:00 busy' },
  ],
  days: [
    {
      ref: 'D1',
      line: "yesterday: You went to a friend's birthday party at a bar in LoDo.",
    },
  ],
};
const dawnSide: Side = {
  id: 'b',
  name: 'Dawn',
  identity: '31, a nurse on nights',
  from: null,
  timezone: 'America/Phoenix',
  zoneAuthored: false,

  pronouns: null,
  hasNumber: true,
  localNow: 'Monday 15:50',
  facts: [{ ref: 'F1', line: 'You boulder at Summit Gym when you can.' }],
  plan: [],
  days: [],
};

describe('the look', () => {
  const prompt = buildLookPrompt(
    { name: 'Earth', description: 'The ordinary world.', rules: 'No magic.' },
    sapSide,
    dawnSide,
  );

  it('shows both lives by their numbered lines, private time as busy', () => {
    expect(prompt).toContain('F1. You climb at Summit Gym on Thursdays.');
    expect(prompt).toContain('S2. today (Monday) 10:00-18:00 busy');
    expect(prompt).toContain('- (nothing planned)');
    expect(prompt).toContain(
      "D1. yesterday: You went to a friend's birthday party at a bar in LoDo.",
    );
    expect(prompt).toContain('- (nothing recorded)');
    expect(prompt).toContain('The keys are exactly "Sap" and "Dawn".');
  });

  it("names an authored time zone, and never a clock that is the user's", () => {
    expect(prompt).toContain('the America/Denver time zone');
    expect(prompt).not.toContain('America/Phoenix');
    expect(prompt).toContain('For them it is now Monday 15:50.');
  });

  it('is gender-universal in everything it says itself', () => {
    const own = prompt
      .split('\n')
      .filter((line) => !line.startsWith('Pronouns:'))
      .join('\n');
    expect(GENDERED.test(own)).toBe(false);
    expect(prompt).toContain('Pronouns: she/her.');
  });

  it('spells out both sides, and says how each may be referred to', () => {
    expect(prompt).toContain(
      'One sentence said to Sap as you, starting with You, about meeting Dawn.',
    );
    expect(prompt).toContain(
      'One sentence said to Dawn as you, starting with You, about meeting Sap.',
    );
    expect(prompt).toContain('their pronouns are not the same');
  });
});

function answer(over: Record<string, unknown> = {}): string {
  const side = (takeName: string) => ({
    knows_as: 'someone from the climbing gym',
    took_to: 'a little',
    trust: 'neutral',
    friction: 'none',
    take: `You liked how calmly ${takeName} worked the problem.`,
  });
  return JSON.stringify({
    met: true,
    hours_ago: 5,
    grounds: { Sap: ['F1'], Dawn: ['f1'] },
    summary:
      'Sap and Dawn were working the same bouldering problem at Summit Gym and swapped beta for a few minutes.',
    Sap: side('Dawn'),
    Dawn: side('Sap'),
    ...over,
  });
}

describe('which answers are kept', () => {
  it('keeps a whole yes, with the lines it stood on', () => {
    const kept = toLookAnswer(answer(), sapSide, dawnSide);
    expect(kept).toMatchObject({ met: true, hoursAgo: 5 });
    if (!kept?.met) throw new Error('expected a meeting');
    expect(kept.grounds.a.map((r) => r.factId)).toEqual(['fact-1']);
    expect(kept.grounds.b.map((r) => r.ref)).toEqual(['F1']);
    expect(kept.a.knowsAs).toBe('someone from the climbing gym');
  });

  it('can stand on something that happened in a day', () => {
    const kept = toLookAnswer(
      answer({ grounds: { Sap: ['D1'], Dawn: ['F1'] } }),
      sapSide,
      dawnSide,
    );
    if (!kept?.met) throw new Error('expected a meeting');
    expect(kept.grounds.a.map((r) => r.ref)).toEqual(['D1']);
  });

  it('refuses a meeting that names the user, however it got there', () => {
    const naming = answer({
      summary:
        'Sap and Dawn swapped beta at Summit Gym and found out they both know Robin.',
    });
    expect(toLookAnswer(naming, sapSide, dawnSide, ['Robin'])).toBeNull();
    expect(toLookAnswer(naming, sapSide, dawnSide)).not.toBeNull();
  });

  it('reads a citation however it is written', () => {
    const kept = toLookAnswer(
      answer({
        grounds: { Sap: ['F1. You climb at Summit Gym'], Dawn: ['f1:'] },
      }),
      sapSide,
      dawnSide,
    );
    if (!kept?.met) throw new Error('expected a meeting');
    expect(kept.grounds.a.map((r) => r.ref)).toEqual(['F1']);
    expect(kept.grounds.b.map((r) => r.ref)).toEqual(['F1']);
  });

  it('keeps a take that uses a name as an ordinary word', () => {
    const kept = toLookAnswer(
      answer({
        Dawn: {
          knows_as: 'someone from the gym',
          took_to: 'a little',
          trust: 'neutral',
          friction: 'none',
          take: 'You left before dawn, glad Sap had shown you the crux.',
        },
      }),
      sapSide,
      dawnSide,
    );
    expect(kept?.met).toBe(true);
  });

  it('takes a no as a no, whatever else came with it', () => {
    expect(
      toLookAnswer(
        '{"met": false, "why": "different cities"}',
        sapSide,
        dawnSide,
      ),
    ).toEqual({ met: false });
  });

  it.each([
    ['nothing parseable', 'sure, they met'],
    ['no verdict', JSON.stringify({ hours_ago: 5 })],
    ['a time out of range', answer({ hours_ago: 40 })],
    ['a time that is not whole', answer({ hours_ago: 2.5 })],
    [
      'a gendered summary',
      answer({ summary: 'Sap met Dawn at the gym and liked her.' }),
    ],
    [
      'a gendered noun',
      answer({
        Sap: {
          knows_as: 'the guy from the climbing gym',
          took_to: 'a little',
          trust: 'neutral',
          friction: 'none',
          take: 'You liked how calmly Dawn worked the problem.',
        },
      }),
    ],
    [
      'a woman in the summary',
      answer({
        summary:
          'Sap and Dawn met at Summit Gym; a woman there introduced them.',
      }),
    ],
    [
      'a take too long to keep whole',
      answer({
        Dawn: {
          knows_as: 'someone from the gym',
          took_to: 'a little',
          trust: 'neutral',
          friction: 'none',
          take: `You liked Sap. ${'Very much so. '.repeat(20)}`,
        },
      }),
    ],
    [
      'a summary that names one of them only as a word',
      answer({
        summary: 'Sap went climbing at dawn and swapped beta with a stranger.',
      }),
    ],
    [
      'a summary missing one of them',
      answer({ summary: 'Sap went climbing.' }),
    ],
    [
      'grounds that cite nothing real',
      answer({ grounds: { Sap: ['F9'], Dawn: ['F1'] } }),
    ],
    ['grounds for only one side', answer({ grounds: { Sap: ['F1'] } })],
    [
      'a take not said to them',
      answer({
        Sap: {
          knows_as: 'someone from the gym',
          took_to: 'a little',
          trust: 'neutral',
          friction: 'none',
          take: 'Sap liked Dawn.',
        },
      }),
    ],
    [
      'a take that names its own side',
      answer({
        Dawn: {
          knows_as: 'someone from the gym',
          took_to: 'a little',
          trust: 'neutral',
          friction: 'none',
          take: 'You, Dawn, liked Sap.',
        },
      }),
    ],
    [
      'a feeling off the scale',
      answer({
        Dawn: {
          knows_as: 'someone from the gym',
          took_to: 'soulmates',
          trust: 'neutral',
          friction: 'none',
          take: 'You liked Sap.',
        },
      }),
    ],
  ])('refuses %s', (_label, raw) => {
    expect(toLookAnswer(raw, sapSide, dawnSide)).toBeNull();
  });
});

describe('a number between them', () => {
  const numbers = numberRefs([{ holder: 'Sap', whose: 'Dawn', how: 'given' }]);
  const prompt = buildLookPrompt(
    { name: 'Earth', description: 'The ordinary world.', rules: 'No magic.' },
    sapSide,
    dawnSide,
    numbers,
  );
  const texted = (over: Record<string, unknown> = {}) =>
    answer({
      by_text: true,
      grounds: { Sap: ['N1'], Dawn: ['N1'] },
      summary:
        'Sap texted Dawn out of nowhere and the two of them traded a few messages.',
      ...over,
    });

  it('opens the text door in the prompt, and only then', () => {
    expect(numbers).toEqual([
      { ref: 'N1', line: "Sap has Dawn's number, given to them by someone." },
    ]);
    expect(prompt).toContain('NUMBERS:');
    expect(prompt).toContain('Or by text, wherever each of them is');
    expect(prompt).toContain('"by_text"');
    const plain = buildLookPrompt(
      { name: 'Earth', description: 'The ordinary world.', rules: 'No magic.' },
      sapSide,
      dawnSide,
    );
    expect(plain).not.toContain('NUMBERS:');
    expect(plain).not.toContain('"by_text"');
  });

  it('keeps a text that stands on the number', () => {
    const kept = toLookAnswer(texted(), sapSide, dawnSide, [], numbers);
    if (!kept?.met) throw new Error('expected a meeting');
    expect(kept.byText).toBe(true);
    expect(kept.grounds.a.map((r) => r.ref)).toEqual(['N1']);
  });

  it('refuses a text when there was no number to text', () => {
    expect(toLookAnswer(texted(), sapSide, dawnSide, [], [])).toBeNull();
  });

  it('refuses a number as the reason two people were in one place', () => {
    const inPerson = texted({ by_text: false });
    expect(toLookAnswer(inPerson, sapSide, dawnSide, [], numbers)).toBeNull();
  });

  it('refuses a text that does not stand on the number', () => {
    const noNumber = texted({ grounds: { Sap: ['F1'], Dawn: ['F1'] } });
    expect(toLookAnswer(noNumber, sapSide, dawnSide, [], numbers)).toBeNull();
  });

  it('never swaps for somebody without a phone, and never asks', () => {
    const phoneless = { ...dawnSide, hasNumber: false };
    const kept = toLookAnswer(
      answer({ swapped_numbers: true }),
      sapSide,
      phoneless,
    );
    if (!kept?.met) throw new Error('expected a meeting');
    expect(kept.swapped).toBe(false);
    const prompt = buildLookPrompt(
      { name: 'Earth', description: 'The ordinary world.', rules: 'No magic.' },
      sapSide,
      phoneless,
    );
    expect(prompt).not.toContain('swapped_numbers');
  });

  it('swaps numbers only when both took to each other', () => {
    const swapped = toLookAnswer(
      answer({ swapped_numbers: true }),
      sapSide,
      dawnSide,
    );
    if (!swapped?.met) throw new Error('expected a meeting');
    expect(swapped.swapped).toBe(true);

    const cold = JSON.parse(answer({ swapped_numbers: true }));
    cold.Dawn.took_to = 'not really';
    const kept = toLookAnswer(JSON.stringify(cold), sapSide, dawnSide);
    if (!kept?.met) throw new Error('expected a meeting');
    expect(kept.swapped).toBe(false);
  });
});

describe('pronouns in what the model writes', () => {
  const dawnShe: Side = { ...dawnSide, pronouns: 'she/her' };
  const darek: Side = { ...dawnSide, name: 'Darek', pronouns: 'he/him' };
  const withDarek = (summary: string) =>
    JSON.stringify({
      ...JSON.parse(answer({ summary })),
      grounds: { Sap: ['F1'], Darek: ['F1'] },
      Darek: JSON.parse(answer()).Dawn,
      Dawn: undefined,
    }).replace(/Dawn/g, 'Darek');

  it('lets two people who share pronouns be described by them', () => {
    const raw = answer({
      summary:
        'Sap and Dawn swapped beta at Summit Gym; Sap liked her calm and the way she read the wall.',
    });
    expect(toLookAnswer(raw, sapSide, dawnShe)).not.toBeNull();
    expect(
      toLookAnswer(
        answer({
          Dawn: {
            knows_as: 'a young woman from the climbing gym',
            took_to: 'a little',
            trust: 'neutral',
            friction: 'none',
            take: 'You liked how calmly Sap worked the problem.',
          },
        }),
        sapSide,
        dawnShe,
      ),
    ).not.toBeNull();
  });

  it('still refuses a word of the other gender for them', () => {
    const raw = answer({
      summary:
        'Sap and Dawn swapped beta at Summit Gym with the guy at the desk.',
    });
    expect(toLookAnswer(raw, sapSide, dawnShe)).toBeNull();
  });

  it("lets each side's own view use the other's pronouns, even across genders", () => {
    const raw = JSON.parse(
      withDarek('Sap and Dawn swapped beta at Summit Gym.'),
    );
    raw.Darek = {
      knows_as: 'a woman from the climbing gym',
      took_to: 'a little',
      trust: 'neutral',
      friction: 'none',
      take: 'You liked how calmly Sap read the wall, and she beat you to the top.',
    };
    expect(toLookAnswer(JSON.stringify(raw), sapSide, darek)).not.toBeNull();

    raw.Darek.knows_as = 'a guy from the climbing gym';
    expect(toLookAnswer(JSON.stringify(raw), sapSide, darek)).toBeNull();
  });

  it('holds a pair whose pronouns differ to names and they in the summary', () => {
    expect(
      toLookAnswer(
        withDarek('Sap and Dawn swapped beta at Summit Gym and Sap liked him.'),
        sapSide,
        darek,
      ),
    ).toBeNull();
    expect(
      toLookAnswer(
        withDarek('Sap and Dawn swapped beta at Summit Gym for a few minutes.'),
        sapSide,
        darek,
      ),
    ).not.toBeNull();
  });
});

describe('what a first meeting can leave', () => {
  const takes: SideTake[] = [];
  for (const tookTo of ['not really', 'a little', 'quite'] as const)
    for (const trust of ['wary', 'neutral', 'inclined'] as const)
      for (const friction of ['none', 'a little'] as const)
        takes.push({ knowsAs: 'x', tookTo, trust, friction, take: 'You.' });

  it('stays inside the small bounds, whatever the words', () => {
    for (const take of takes) {
      const r = regardOf(take);
      expect(r.closeness).toBeGreaterThanOrEqual(0);
      expect(r.closeness).toBeLessThanOrEqual(0.1);
      expect(r.trust).toBeGreaterThanOrEqual(-0.1);
      expect(r.trust).toBeLessThanOrEqual(0.2);
      expect(r.tension).toBeGreaterThanOrEqual(0);
      expect(r.tension).toBeLessThanOrEqual(0.15);
    }
  });

  it('is said no stronger than it is', () => {
    expect(regardWords({ closeness: 0, trust: 0, tension: 0 })).toBe(
      'you barely know them',
    );
    expect(regardWords({ closeness: 0.1, trust: 0.15, tension: 0.1 })).toBe(
      'you got on, though you have only just met, you are inclined to trust them, there was a little friction',
    );
    expect(regardWords({ closeness: 0.05, trust: -0.1, tension: 0 })).toBe(
      'you know them a little, you are a little wary of them',
    );
  });
});

describe('how a meeting reads afterwards', () => {
  const utc = localDateIn('UTC');

  it('counts days in the reader’s calendar', () => {
    expect(whenMet(new Date('2026-10-12T01:00:00Z'), NOW, utc)).toBe('today');
    expect(whenMet(new Date('2026-10-11T23:00:00Z'), NOW, utc)).toBe(
      'yesterday',
    );
    expect(whenMet(new Date('2026-10-08T12:00:00Z'), NOW, utc)).toBe(
      '4 days ago',
    );

    const denver = localDateIn('America/Denver');
    expect(whenMet(new Date('2026-10-12T05:00:00Z'), NOW, denver)).toBe(
      'yesterday',
    );
  });

  it('is a whole local day, however long daylight saving makes it', () => {
    const iso = ([from, to]: [Date, Date]) => [
      from.toISOString(),
      to.toISOString(),
    ];

    expect(iso(dayBounds('2026-03-08', 'America/New_York'))).toEqual([
      '2026-03-08T05:00:00.000Z',
      '2026-03-09T04:00:00.000Z',
    ]);
    expect(iso(dayBounds('2026-11-01', 'America/New_York'))).toEqual([
      '2026-11-01T04:00:00.000Z',
      '2026-11-02T05:00:00.000Z',
    ]);
  });

  it('falls back to UTC for a zone it cannot read', () => {
    expect(localDateIn('Not/AZone')(NOW)).toBe('2026-10-12');
  });

  it('is one line each, with this side’s own read and nothing of the other’s', () => {
    const lines = metLines(
      [
        {
          name: 'Dawn',
          knowsAs: 'someone from the climbing gym',
          regard: { closeness: 0.05, trust: 0, tension: 0 },
          metAt: new Date('2026-10-12T17:00:00Z'),
          summary: 'Sap and Dawn swapped beta at Summit Gym.',
          take: 'You liked how calmly Dawn climbed.',
        },
      ],
      NOW,
      utc,
    );
    expect(lines).toEqual([
      '- Dawn, someone from the climbing gym. You met today: Sap and Dawn swapped beta at Summit Gym. You liked how calmly Dawn climbed. For now you know them a little.',
    ]);
    const block = buildMetBlock(lines);
    expect(block).toMatch(/^PEOPLE YOU HAVE MET/);
    expect(block).toContain('mention them only when it comes up');
    expect(GENDERED.test(block)).toBe(false);
  });

  it('is no block at all when nobody has been met', () => {
    expect(buildMetBlock([])).toBe('');
  });

  it('tells the day generator only that the time was taken', () => {
    expect(meetingConstraint([])).toBe('');
    const said = meetingConstraint(['19:30']);
    expect(said).toContain('around 19:30');
    expect(said).not.toMatch(/Dawn|met|gym/);
  });
});
