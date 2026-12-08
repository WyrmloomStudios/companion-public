import {
  againWords,
  apologyFor,
  COUNT_WINDOW_MS,
  timesInMonth,
  buildGrudgeBlock,
  cruelFrom,
  forAppraisal,
  Grudge,
  GRUDGE_FRESH_MS,
  GRUDGE_QUIET_MS,
  heldNow,
  letDownCause,
  MOST_GRUDGE_DAYS,
  quoteIn,
  Read,
  soundsLikeApology,
  stungNow,
  withChange,
} from './grudges';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-10-17T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

let n = 0;
const grudge = (over: Partial<Grudge> = {}): Grudge => ({
  id: `g${++n}`,
  kind: 'cruel',
  cause: "you're pathetic",
  openedAt: ago(HOUR),
  settledAt: null,
  shownAt: null,
  ...over,
});

const insult: Read = {
  target: 'companion',
  bid: 'attack',
  register: 'sincere',
  confidence: 0.9,
  evidence: ["you're pathetic"],
};
const said = [
  { seq: 41, content: 'whatever' },
  { seq: 42, content: 'Honestly?   You’re PATHETIC. go away' },
];

describe('their own words', () => {
  it('finds the phrase in what they sent, and keeps it as they typed it', () => {
    expect(quoteIn("you're pathetic", said)).toEqual({
      quote: 'You’re PATHETIC',
      seq: 42,
    });

    expect(quoteIn('"You\'re  pathetic."', said)?.seq).toBe(42);
  });

  it('keeps every letter when a character before it grows on lowercasing', () => {
    expect(
      quoteIn('you are pathetic', [
        { seq: 3, content: 'İ think you are pathetic today' },
      ]),
    ).toEqual({ quote: 'you are pathetic', seq: 3 });
  });

  it('holds nothing the model wrote that they did not', () => {
    expect(quoteIn("you're so pathetic", said)).toBeNull();
    expect(quoteIn('ok', said)).toBeNull();
    expect(quoteIn(undefined, said)).toBeNull();
  });
});

describe('what opens one', () => {
  it('is a sincere insult aimed at her, in words they sent', () => {
    expect(cruelFrom(insult, said)).toEqual({
      cause: 'You’re PATHETIC',
      sourceKey: 'message:42',
    });
  });

  it('is not teasing, not aimed elsewhere, not unsure', () => {
    for (const over of [
      { register: 'playful' },
      { target: 'third_party' },
      { bid: 'withdrawal' },
      { confidence: 0.5 },
    ]) {
      expect(cruelFrom({ ...insult, ...over }, said)).toBeNull();
    }
  });

  it('takes an unclear insult as meant, unless they have a playful dynamic', () => {
    const unclear = { ...insult, register: 'unclear' };
    expect(cruelFrom(unclear, said)?.sourceKey).toBe('message:42');
    expect(cruelFrom(unclear, said, { playfulDynamic: true })).toBeNull();

    expect(cruelFrom(insult, said, { playfulDynamic: true })).not.toBeNull();
  });

  it('takes an unclear insult with a laugh on it as play', () => {
    const laughing = [{ seq: 5, content: "lol you're pathetic" }];
    const crying = [{ seq: 6, content: "you're pathetic \u{1F602}" }];
    const unclear = { ...insult, register: 'unclear' };
    expect(cruelFrom(unclear, laughing)).toBeNull();
    expect(cruelFrom(unclear, crying)).toBeNull();

    expect(cruelFrom(insult, laughing)).not.toBeNull();
  });

  it('is nothing without a quote to hold it by', () => {
    expect(
      cruelFrom({ ...insult, evidence: ['contempt for her'] }, said),
    ).toBeNull();
  });
});

describe('what settles one', () => {
  const shown = [
    { key: 'g1', id: 'row-a' },
    { key: 'g2', id: 'row-b' },
  ];
  const sorry: Read = {
    target: 'companion',
    bid: 'apology',
    register: 'sincere',
    confidence: 0.8,
    apologyFor: 'g2',
  };

  it('is an apology for that one, as the appraiser named it', () => {
    expect(apologyFor(sorry, shown)).toBe('row-b');
  });

  it('is never a guess: unnamed, unknown, playful or unsure settles nothing', () => {
    for (const over of [
      { apologyFor: null },
      { apologyFor: 'g9' },
      { register: 'playful' },
      { confidence: 0.3 },
      { bid: 'gratitude' },
    ]) {
      expect(apologyFor({ ...sorry, ...over }, shown)).toBeNull();
    }
  });

  it('buys a look for words that sound like one', () => {
    for (const text of [
      'sorry about earlier',
      'I didn’t mean it',
      'that was out of line, i know',
      'my bad',
    ])
      expect(soundsLikeApology(text)).toBe(true);
    for (const text of ['so sorry for your loss lol no', 'hey', 'ok'])
      expect(soundsLikeApology(text)).toBe(text.includes('sorry'));
  });
});

describe('how long she holds it', () => {
  it('lets go in her own time, and an apology settles it at once', () => {
    const fresh = grudge({ openedAt: ago(DAY) });
    const old = grudge({ openedAt: ago(8 * DAY) });
    const settled = grudge({ settledAt: ago(HOUR) });
    expect(heldNow([old, fresh, settled], NOW, 7)).toEqual([fresh]);
    expect(heldNow([old, fresh], NOW, 30)).toEqual([fresh, old]);
  });

  it('holds nothing past the longest any temperament could', () => {
    const long = grudge({ openedAt: ago((MOST_GRUDGE_DAYS + 1) * DAY) });
    expect(heldNow([long], NOW, 365)).toEqual([]);
  });

  it('stings for a day, and only for something they said', () => {
    expect(
      stungNow([grudge({ kind: 'let_down', openedAt: ago(HOUR) })], NOW),
    ).toBe(false);
  });

  it('stings for a day', () => {
    expect(
      stungNow([grudge({ openedAt: ago(GRUDGE_FRESH_MS - HOUR) })], NOW),
    ).toBe(true);
    expect(stungNow([grudge({ openedAt: ago(2 * DAY) })], NOW)).toBe(false);
  });

  it('shows the appraiser at most five, keyed short', () => {
    const many = Array.from({ length: 8 }, () => grudge());
    const listed = forAppraisal(many, NOW);
    expect(listed).toHaveLength(5);
    expect(listed[0]).toMatchObject({ key: 'g1', cause: "you're pathetic" });
  });

  it('sees this turn before it lands', () => {
    const stored = [grudge({ id: 'row-a' })];
    const after = withChange(
      stored,
      {
        open: { kind: 'cruel', cause: 'shut up', sourceKey: 'message:9' },
        settle: { id: 'row-a', sourceKey: 'message:9' },
      },
      NOW,
    );
    expect(heldNow(after, NOW, 7).map((g) => g.cause)).toEqual(['shut up']);
  });
});

describe('a let-down, as she is told it', () => {
  const letDown = (over: Partial<Grudge> = {}) =>
    grudge({ kind: 'let_down', cause: 'call you tonight', ...over });

  it('says what they undertook, that they owned it, and is hers to raise', () => {
    const g = letDown({ openedAt: ago(DAY + HOUR) });
    const { text, shown } = buildGrudgeBlock([g], {
      now: NOW,
      distressed: false,
    });
    expect(text).toContain('They said they would call you tonight.');
    expect(text).toContain('and yesterday they told you it was on them');
    expect(text).toContain('It let you down');
    expect(text).toContain('let it go');
    expect(text).not.toMatch(GENDERED);
    expect(text).not.toContain('—');
    expect(shown).toEqual([g.id]);
  });

  it('goes quiet like anything else once she has had it in full', () => {
    const { text, shown } = buildGrudgeBlock(
      [letDown({ shownAt: ago(HOUR) })],
      { now: NOW, distressed: false },
    );
    expect(text).toContain('Something they said they would do, and did not');
    expect(text).not.toContain('call you tonight');
    expect(shown).toEqual([]);
  });

  it('is told to the appraiser with its kind', () => {
    expect(forAppraisal([letDown()], NOW)[0]).toMatchObject({
      key: 'g1',
      kind: 'let_down',
      cause: 'call you tonight',
    });
  });
});

describe('what a let-down says they undertook', () => {
  it('is the agreement in its own words, without a full stop', () => {
    expect(letDownCause('Cook dinner and send a picture.')).toBe(
      'Cook dinner and send a picture',
    );
  });

  it('names the part not done when it was not all of it', () => {
    expect(
      letDownCause('cook dinner and send a picture', [
        'a picture of it arrives.',
      ]),
    ).toBe(
      'cook dinner and send a picture (the part not done: a picture of it arrives)',
    );
  });

  it('keeps the part not done whole when the action is long', () => {
    const cause = letDownCause('x'.repeat(250), ['a picture arrives'])!;
    expect(cause.length).toBeLessThanOrEqual(200);
    expect(cause.endsWith('(the part not done: a picture arrives)')).toBe(true);
  });

  it('is nothing with nothing to say, and bounded', () => {
    expect(letDownCause('  ')).toBeNull();
    expect(letDownCause(undefined)).toBeNull();
    const long = letDownCause('x'.repeat(500))!;
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long.endsWith('...')).toBe(true);
  });
});

describe('what she is told', () => {
  it('quotes them once, as hers to raise or not', () => {
    const g = grudge({ openedAt: ago(DAY + HOUR) });
    const { text, shown } = buildGrudgeBlock([g], {
      now: NOW,
      distressed: false,
    });
    expect(text).toContain('ON YOUR MIND:');
    expect(text).toContain(`Yesterday, they said "you're pathetic" to you.`);
    expect(text).toContain('Whether you bring it up, and how, is yours');
    expect(shown).toEqual([g.id]);
    expect(text).not.toMatch(GENDERED);
    expect(text).not.toMatch(/—/);
  });

  it('goes quiet for a day once she has had it in full', () => {
    const g = grudge({ shownAt: ago(GRUDGE_QUIET_MS - HOUR) });
    const { text, shown } = buildGrudgeBlock([g], {
      now: NOW,
      distressed: false,
    });
    expect(text).not.toContain('pathetic');
    expect(text).toContain('you do not need to keep coming back to it');
    expect(shown).toEqual([]);
  });

  it('is only the quiet line when she is reaching out first', () => {
    const { text, shown } = buildGrudgeBlock([grudge()], {
      now: NOW,
      distressed: false,
      quietOnly: true,
    });
    expect(text).not.toContain('pathetic');
    expect(text).toContain('is still with you');
    expect(shown).toEqual([]);
  });

  it('is nothing while they are struggling, or with nothing held', () => {
    expect(
      buildGrudgeBlock([grudge()], { now: NOW, distressed: true }).text,
    ).toBe('');
    expect(buildGrudgeBlock([], { now: NOW, distressed: false }).text).toBe('');
  });

  it('carries at most two', () => {
    const { shown } = buildGrudgeBlock([grudge(), grudge(), grudge()], {
      now: NOW,
      distressed: false,
    });
    expect(shown).toHaveLength(2);
  });
});

describe('how many times', () => {
  const was = (id: string, kind: 'cruel' | 'let_down', msAgo: number) => ({
    id,
    kind,
    openedAt: ago(msAgo),
  });

  it('counts this kind in the month up to this one, this one included', () => {
    const now = was('g', 'cruel', HOUR);
    const history = [
      now,
      was('a', 'cruel', 10 * DAY),
      was('b', 'cruel', 20 * DAY),

      was('c', 'let_down', 5 * DAY),
      was('d', 'cruel', 0),
      was('e', 'cruel', COUNT_WINDOW_MS + 2 * HOUR),
    ];
    expect(timesInMonth(now, history)).toBe(3);

    expect(timesInMonth(now, [])).toBe(1);
  });

  it('says nothing the first time, then the count in words', () => {
    expect(againWords('cruel', 1)).toBe('');
    expect(againWords('cruel', 2)).toBe(
      ' It is the second time in a month they have said something like that to you.',
    );

    expect(againWords('let_down', 3)).toBe(
      ' It is the third time in a month they have told you they did not do something they said they would.',
    );
    expect(againWords('cruel', 7)).toContain('It is 7 times in a month now');

    expect(againWords('cruel', 2, true)).toContain(
      'It is at least the second time',
    );
    expect(againWords('let_down', 2)).not.toMatch(GENDERED);
  });

  it('puts the count in the line she has in full, and only there', () => {
    const g = grudge({ id: 'g9', openedAt: ago(HOUR) });
    const history = [
      { id: 'g9', kind: 'cruel' as const, openedAt: ago(HOUR) },
      { id: 'old', kind: 'cruel' as const, openedAt: ago(9 * DAY) },
    ];
    expect(
      buildGrudgeBlock([g], { now: NOW, distressed: false, history }).text,
    ).toContain('It is the second time in a month');
    expect(
      buildGrudgeBlock([g], { now: NOW, distressed: false }).text,
    ).not.toContain('time in a month');
    expect(
      buildGrudgeBlock([g], {
        now: NOW,
        distressed: false,
        history,
        quietOnly: true,
      }).text,
    ).not.toContain('time in a month');
  });
});
