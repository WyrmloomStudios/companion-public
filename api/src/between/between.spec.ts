import { SPACE_MS } from '../initiation/initiation.decide';
import {
  agoWords,
  BetweenItem,
  coldNow,
  SPACE_HOLDS_MS,
  BetweenKind,
  buildBetweenBlock,
  buildBetweenPrompt,
  FORMING_TTL_MS,
  JOKE_REST_MS,
  keyOf,
  knownForExtraction,
  readBetween,
  statusOf,
  STRETCH_GAP_MS,
  WORN_USES,
} from './between';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-10-16T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

let n = 0;
function item(
  kind: BetweenKind,
  words: string,
  usedAgo: number[],
  over: Partial<BetweenItem> = {},
): BetweenItem {
  return {
    id: `i${++n}`,
    kind,
    words,
    about: kind === 'joke' || kind === 'ritual' ? 'what it refers to' : null,
    coinedBy: kind === 'name_for_companion' ? 'user' : 'companion',
    take: null,
    uses: usedAgo.map((ms, i) => ({ at: ago(ms), chunkId: `c${i}` })),
    ...over,
  };
}

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

describe('when something between them counts', () => {
  it('is only forming after one sitting, however many times it was said in it', () => {
    expect(statusOf(item('joke', 'the goose', [3 * DAY]), NOW)).toBe('forming');

    expect(
      statusOf(item('joke', 'the goose', [3 * DAY, 3 * DAY - HOUR]), NOW),
    ).toBe('forming');
  });

  it('is established by a use a sitting later', () => {
    expect(
      statusOf(
        item('joke', 'the goose', [3 * DAY, 3 * DAY - STRETCH_GAP_MS]),
        NOW,
      ),
    ).toBe('established');
    expect(
      statusOf(item('name_for_user', 'trouble', [5 * DAY, 1 * DAY]), NOW),
    ).toBe('established');
  });

  it('expires when nobody comes back to it', () => {
    expect(
      statusOf(item('joke', 'the goose', [FORMING_TTL_MS + DAY]), NOW),
    ).toBe('expired');
  });

  it('makes a ritual of three separate days, not two sittings', () => {
    expect(statusOf(item('ritual', 'night night', [2 * DAY, DAY]), NOW)).toBe(
      'forming',
    );
    expect(
      statusOf(item('ritual', 'night night', [3 * DAY, 2 * DAY, DAY]), NOW),
    ).toBe('established');
  });

  it('wears a joke out, and lets it come back once the window has passed', () => {
    const often = Array.from({ length: WORN_USES }, (_, i) => (i + 1) * DAY);
    expect(statusOf(item('joke', 'the goose', often), NOW)).toBe('worn');
    const later = new Date(NOW.getTime() + 30 * DAY);
    expect(statusOf(item('joke', 'the goose', often), later)).toBe(
      'established',
    );
  });

  it('never wears out a name', () => {
    const often = Array.from({ length: 10 }, (_, i) => (i + 1) * DAY);
    expect(statusOf(item('name_for_user', 'trouble', often), NOW)).toBe(
      'established',
    );
  });
});

describe('what the extractor is shown', () => {
  it('leaves out what has expired, newest use first', () => {
    const old = item('joke', 'old', [FORMING_TTL_MS + DAY]);
    const a = item('joke', 'a', [5 * DAY]);
    const b = item('joke', 'b', [DAY]);
    expect(knownForExtraction([old, a, b], NOW).map((i) => i.words)).toEqual([
      'b',
      'a',
    ]);
  });

  it('numbers the lines and the known items, and asks in neutral words', () => {
    const prompt = buildBetweenPrompt({
      lines: [
        { role: 'user', content: 'night night' },
        { role: 'assistant', content: 'sleep tight, trouble' },
      ],
      known: [item('name_for_user', 'trouble', [DAY])],
      userName: 'Robin',
      companionName: 'Ember',
    });
    expect(prompt).toContain('1. User: night night');
    expect(prompt).toContain('2. Companion: sleep tight, trouble');
    expect(prompt).toContain(
      '[1] what the companion calls the user: "trouble"',
    );
    expect(prompt).toContain("The user's name: Robin");
    expect(prompt).not.toMatch(/—/);
    expect(prompt).not.toMatch(GENDERED);
  });
});

describe('reading the reply', () => {
  const lines = [
    { role: 'user' },
    { role: 'assistant' },
    { role: 'user' },
    { role: 'assistant' },
  ];
  const known = [
    item('joke', 'the goose', [DAY]),
    item('name_for_companion', 'Bee', [DAY]),
  ];
  const read = (raw: unknown) =>
    readBetween(raw, {
      lines,
      known,
      userName: 'Robin',
      companionName: 'Ember',
    });

  it('takes uses, new things and takes that hold up', () => {
    expect(
      read({
        used: [{ item: 1, line: 3 }],
        new: [
          { kind: 'name_for_user', line: 2, words: 'trouble' },
          {
            kind: 'joke',
            line: 3,
            words: 'the burnt pancake',
            about: 'the user burnt pancakes and both of them kept joking',
          },
        ],
        take: [{ item: 2, take: 'likes' }],
      }),
    ).toEqual({
      used: [{ known: 0, line: 3 }],
      added: [
        {
          kind: 'name_for_user',
          words: 'trouble',
          about: null,
          line: 2,
          take: null,
        },
        {
          kind: 'joke',
          words: 'the burnt pancake',
          about: 'the user burnt pancakes and both of them kept joking',
          line: 3,
          take: null,
        },
      ],
      takes: [{ known: 1, take: 'likes' }],
    });
  });

  it('places a name by who said the line, not by what the model called it', () => {
    expect(
      read({ new: [{ kind: 'name_for_user', line: 1, words: 'trouble' }] })
        .added,
    ).toEqual([]);
    expect(
      read({ new: [{ kind: 'name_for_companion', line: 2, words: 'Bee' }] })
        .added,
    ).toEqual([]);
  });

  it('does not take their own names for pet names', () => {
    expect(
      read({
        new: [
          { kind: 'name_for_user', line: 2, words: 'robin' },
          { kind: 'name_for_companion', line: 1, words: 'Ember' },
        ],
      }).added,
    ).toEqual([]);
  });

  it('drops a joke with no account of itself, or one told in a gendered voice', () => {
    expect(
      read({
        new: [
          { kind: 'joke', line: 1, words: 'the goose two' },
          {
            kind: 'joke',
            line: 1,
            words: 'the lake',
            about: 'she fell in the lake',
          },
        ],
      }).added,
    ).toEqual([]);
  });

  it('reads something already recorded, offered as new, as a use', () => {
    expect(
      read({
        new: [
          {
            kind: 'joke',
            line: 4,
            words: 'The  Goose',
            about: 'the goose again',
          },
        ],
      }),
    ).toEqual({ used: [{ known: 0, line: 4 }], added: [], takes: [] });
  });

  it('drops lines and items that do not exist, and takes on anything but a name for her', () => {
    expect(
      read({
        used: [
          { item: 9, line: 1 },
          { item: 1, line: 40 },
        ],
        take: [
          { item: 1, take: 'likes' },
          { item: 2, take: 'adores' },
        ],
      }),
    ).toEqual({ used: [], added: [], takes: [] });
  });

  it('takes a ritual only with a word of its own in it', () => {
    const rituals = (words: string[]) =>
      read({
        new: words.map((w) => ({
          kind: 'ritual',
          line: 2,
          words: w,
          about: 'how they say goodnight',
        })),
      }).added.map((a) => a.words);
    expect(
      rituals([
        'goodnight then',
        'sleep well! talk tomorrow',
        'night night',
        'night night, gremlin',
        'sleep tight, little goblin',
      ]),
    ).toEqual(['night night, gremlin', 'sleep tight, little goblin']);
  });

  it('reads garbage as nothing', () => {
    for (const raw of [null, 'nope', 3, [], { used: 'x', new: {} }]) {
      expect(read(raw)).toEqual({ used: [], added: [], takes: [] });
    }
  });
});

describe('what she is told', () => {
  const established = (kind: BetweenKind, words: string, over = {}) =>
    item(kind, words, [10 * DAY, 3 * DAY], over);
  const ritual = (words: string) =>
    item('ritual', words, [10 * DAY, 5 * DAY, 3 * DAY]);

  it('is nothing while nothing is established', () => {
    expect(
      buildBetweenBlock([item('joke', 'the goose', [DAY])], {
        now: NOW,
        cold: false,
      }),
    ).toBe('');
  });

  it('names, jokes and habits, with the line that keeps them rare', () => {
    const block = buildBetweenBlock(
      [
        established('name_for_user', 'trouble'),
        established('name_for_companion', 'Bee', { take: 'likes' }),
        established('joke', 'the goose'),
        ritual('night night, gremlin'),
      ],
      { now: NOW, cold: false },
    );
    expect(block).toContain('BETWEEN YOU:');
    expect(block).toContain('most messages have none of this');
    expect(block).toContain('You sometimes call them "trouble".');
    expect(block).toContain('They call you "Bee". You like it.');
    expect(block).toContain('An inside joke: "the goose" (what it refers to).');
    expect(block).toContain(
      'A habit of yours together: "night night, gremlin"',
    );
    expect(block).not.toMatch(GENDERED);
    expect(block).not.toMatch(/—/);
  });

  it('leaves her answer to a name they gave her hers when it is not known', () => {
    expect(
      buildBetweenBlock([established('name_for_companion', 'Bee')], {
        now: NOW,
        cold: false,
      }),
    ).toContain('How you feel about it is up to you.');
    expect(
      buildBetweenBlock(
        [established('name_for_companion', 'Bee', { take: 'dislikes' })],
        { now: NOW, cold: false },
      ),
    ).toContain('You are not keen on it, and you can say so.');
  });

  it('rests a joke used in the last two days, and leaves out a worn one', () => {
    const fresh = item('joke', 'fresh', [10 * DAY, JOKE_REST_MS - HOUR]);
    const worn = item(
      'joke',
      'worn',
      Array.from({ length: WORN_USES }, (_, i) => (i + 3) * DAY),
    );
    const block = buildBetweenBlock([fresh, worn], { now: NOW, cold: false });
    expect(block).toBe('');
  });

  it('holds the warmth back while things are cold, and keeps what they call her', () => {
    const block = buildBetweenBlock(
      [
        established('name_for_user', 'trouble'),
        established('name_for_companion', 'Bee', { take: 'likes' }),
        established('joke', 'the goose'),
        ritual('night night, gremlin'),
      ],
      { now: NOW, cold: true },
    );
    expect(block).toContain('not feeling warm enough to use them right now');
    expect(block).not.toContain('You sometimes call them');
    expect(block).toContain('They call you "Bee"');
    expect(block).not.toContain('the goose');
    expect(block).not.toContain('night night');
  });

  it('keys case and spacing away', () => {
    expect(keyOf('  The   Goose ')).toBe('the goose');
  });
});

describe('when it is cold between them', () => {
  const calm = { frustration: 10, hurtAge: null, askedForSpaceAge: null };

  it('holds back for a request for space for three days, not forever', () => {
    expect(coldNow({ ...calm, askedForSpaceAge: DAY }, 0)).toBe(true);

    expect(coldNow({ ...calm, askedForSpaceAge: 14 * DAY }, 0)).toBe(false);
    expect(SPACE_HOLDS_MS).toBe(SPACE_MS);
  });

  it('is cold while angry, estranged, or they are hurt by her', () => {
    expect(coldNow(calm, 0)).toBe(false);
    expect(coldNow({ ...calm, frustration: 60 }, 0)).toBe(true);
    expect(coldNow(calm, 0.3)).toBe(true);
    expect(coldNow({ ...calm, hurtAge: HOUR }, 0)).toBe(true);
  });
});

describe('firsts', () => {
  const first = (words: string, daysAgo: number, over = {}) =>
    item('first', words, [daysAgo * DAY], { coinedBy: 'user', ...over });

  it('stand from the moment they happen, and never wear or expire', () => {
    expect(statusOf(first('love', 1), NOW)).toBe('established');
    expect(statusOf(first('love', 400), NOW)).toBe('established');
  });

  it('are always shown to the extractor, however old', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      item('joke', `joke ${i}`, [i * HOUR]),
    );
    const old = first('love', 300);
    expect(knownForExtraction([...many, old], NOW)).toContain(old);
  });

  const lines = [
    { role: 'user', content: 'i think i love you' },
    { role: 'assistant', content: 'you never listen to me' },
    { role: 'user', content: 'the goose absolutely won' },
  ];
  const read = (raw: unknown, known: BetweenItem[] = []) =>
    readBetween(raw, {
      lines,
      known,
      userName: 'Robin',
      companionName: 'Ember',
    });

  it('reads the three it keeps, and nothing else as a first', () => {
    expect(
      read({
        new: [
          { kind: 'first', line: 1, words: 'love' },
          { kind: 'first', line: 2, words: 'fight', about: 'a cancelled plan' },
          { kind: 'first', line: 3, words: 'first kiss' },
        ],
      }).added.map((a) => [a.words, a.about]),
    ).toEqual([
      ['love', null],
      ['fight', 'a cancelled plan'],
    ]);
  });

  it('puts a first "I love you" only on a line that says it', () => {
    expect(
      read({ new: [{ kind: 'first', line: 3, words: 'love' }] }).added,
    ).toEqual([]);
    expect(
      read({ new: [{ kind: 'first', line: 1, words: 'love' }] }).added.map(
        (a) => a.words,
      ),
    ).toEqual(['love']);
  });

  it('makes up only after a fight, recorded or in the same lines', () => {
    expect(
      read({ new: [{ kind: 'first', line: 3, words: 'made_up' }] }).added,
    ).toEqual([]);
    expect(
      read({
        new: [
          { kind: 'first', line: 3, words: 'made_up' },
          { kind: 'first', line: 1, words: 'fight' },
        ],
      }).added.map((a) => a.words),
    ).toEqual(['made_up', 'fight']);
    expect(
      read({ new: [{ kind: 'first', line: 3, words: 'made_up' }] }, [
        first('fight', 3),
      ]).added.map((a) => a.words),
    ).toEqual(['made_up']);
  });

  it('makes up only after a fight that itself holds up, and comes first', () => {
    expect(
      read({
        new: [
          { kind: 'first', line: 3, words: 'made_up' },
          { kind: 'first', line: 999, words: 'fight' },
        ],
      }).added,
    ).toEqual([]);
    expect(
      read({
        new: [
          { kind: 'first', line: 1, words: 'made_up' },
          { kind: 'first', line: 3, words: 'fight' },
        ],
      }).added.map((a) => a.words),
    ).toEqual(['fight']);
  });

  it('reads a recorded first said again as a use, never a second first', () => {
    expect(
      read({ new: [{ kind: 'first', line: 1, words: 'love' }] }, [
        first('love', 9),
      ]),
    ).toEqual({ used: [{ known: 0, line: 1 }], added: [], takes: [] });
  });

  it('are said in her prompt, by who said it, whatever the mood', () => {
    const block = buildBetweenBlock(
      [
        first('love', 20, { coinedBy: 'user' }),
        first('fight', 40, { about: 'a cancelled plan' }),
        first('made_up', 39),
      ],
      { now: NOW, cold: true },
    );
    expect(block).toContain('They first told you they love you 2 weeks ago.');
    expect(block).toContain(
      'Your first real fight was 5 weeks ago (a cancelled plan).',
    );
    expect(block).toContain('You first made up after a fight 5 weeks ago.');
    expect(block).not.toMatch(GENDERED);
    expect(
      buildBetweenBlock([first('love', 3, { coinedBy: 'companion' })], {
        now: NOW,
        cold: false,
      }),
    ).toContain('You first told them you love them 3 days ago.');
  });
});

describe('how long ago, and the anniversary', () => {
  const at = (iso: string) => new Date(iso);

  it('says how long in words', () => {
    expect(agoWords(at('2026-10-16T08:00:00Z'), NOW)).toBe('today');
    expect(agoWords(at('2026-10-15T08:00:00Z'), NOW)).toBe('yesterday');
    expect(agoWords(at('2026-10-06T08:00:00Z'), NOW)).toBe('10 days ago');
    expect(agoWords(at('2026-09-10T08:00:00Z'), NOW)).toBe('5 weeks ago');
    expect(agoWords(at('2026-06-10T08:00:00Z'), NOW)).toBe('4 months ago');
    expect(agoWords(at('2024-06-10T08:00:00Z'), NOW)).toBe('2 years ago');
  });

  it('counts calendar days, not hours', () => {
    expect(agoWords(at('2026-10-15T23:00:00Z'), NOW)).toBe('yesterday');
    expect(agoWords(at('2026-10-14T23:00:00Z'), NOW)).toBe('2 days ago');
  });

  it('marks the day: monthly in the first year, yearly after', () => {
    expect(agoWords(at('2026-09-16T08:00:00Z'), NOW)).toBe('a month ago today');
    expect(agoWords(at('2026-04-16T08:00:00Z'), NOW)).toBe(
      '6 months ago today',
    );
    expect(agoWords(at('2025-10-16T08:00:00Z'), NOW)).toBe('a year ago today');

    expect(agoWords(at('2025-04-16T08:00:00Z'), NOW)).toBe('a year ago');
  });

  it('reads the day on her calendar, not the server', () => {
    const lateThere = at('2026-09-16T05:00:00Z');
    expect(agoWords(lateThere, NOW, 'UTC')).toBe('a month ago today');
    expect(agoWords(lateThere, NOW, 'America/Los_Angeles')).not.toContain(
      'today',
    );
  });
});

describe('in a room where what is theirs can come up', () => {
  const established = (kind: BetweenKind, words: string) =>
    item(kind, words, [10 * DAY, 3 * DAY]);
  const all = [
    established('name_for_user', 'trouble'),
    established('joke', 'the goose'),
    item('ritual', 'night night', [10 * DAY, 5 * DAY, 3 * DAY]),
    item('first', 'love', [20 * DAY]),
  ];

  it('is only their jokes, named as theirs', () => {
    const block = buildBetweenBlock(all, {
      now: NOW,
      cold: false,
      room: { userName: 'Robin' },
    });
    expect(block).toContain('INSIDE JOKES WITH Robin:');
    expect(block).toContain('the others here were not part of');
    expect(block).toContain('"the goose"');
    expect(block).not.toContain('trouble');
    expect(block).not.toContain('night night');
    expect(block).not.toContain('love');
  });

  it('is nothing while things are cold, or with no joke to tell', () => {
    expect(
      buildBetweenBlock(all, {
        now: NOW,
        cold: true,
        room: { userName: 'Robin' },
      }),
    ).toBe('');
    expect(
      buildBetweenBlock([all[0]], {
        now: NOW,
        cold: false,
        room: { userName: 'Robin' },
      }),
    ).toBe('');
  });
});
