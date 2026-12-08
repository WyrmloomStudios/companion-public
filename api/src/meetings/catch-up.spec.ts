import {
  afterCatchUp,
  buildCatchUpPrompt,
  catchUpDueAfter,
  catchUpPairs,
  catchUpsDue,
  CatchUpTake,
  inTouchChance,
  CLOSENESS_CAP,
  Knowing,
  pairKey,
  pickDue,
  quietBackoff,
  toCatchUpAnswer,
  whoseToSay,
} from './catch-up';
import {
  driftedRegard,
  feelsNow,
  metLines,
  Party,
  regardWords,
  Side,
} from './meetings';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-10-14T22:50:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

describe('when two who know each other are due', () => {
  it('is sooner the closer they are: a fortnight, down to four days', () => {
    expect(catchUpDueAfter(0)).toBe(14 * DAY);
    expect(catchUpDueAfter(0.2)).toBe(9 * DAY);
    expect(catchUpDueAfter(0.4)).toBe(4 * DAY);
    expect(catchUpDueAfter(0.6)).toBe(4 * DAY);
  });

  it('is in touch a fifth of the time for two who met once, two thirds when close', () => {
    expect(inTouchChance(0.05)).toBeCloseTo(0.25625);
    expect(inTouchChance(0)).toBeCloseTo(0.2);
    expect(inTouchChance(0.4)).toBeCloseTo(0.65);
    expect(inTouchChance(0.6)).toBeCloseTo(0.65);
  });

  it('backs off after a quiet look, a week to four at most', () => {
    expect([1, 2, 3, 4, 9].map((q) => quietBackoff(q) / DAY)).toEqual([
      7, 14, 28, 28, 28,
    ]);
  });

  const party = (id: string, extra: Partial<Party> = {}): Party => ({
    companionId: id,
    name: id.toUpperCase(),
    worldId: 'earth',
    conversationId: `conv-${id}`,
    profileId: null,
    began: ago(60),
    lately: true,
    ...extra,
  });
  const knowing = (
    a: string,
    b: string,
    closeness: number,
    lastDays: number,
  ): Knowing[] => [
    {
      companionId: a,
      otherId: b,
      closeness,
      trust: 0,
      tension: 0,
      lastContactAt: ago(lastDays),
    },
    {
      companionId: b,
      otherId: a,
      closeness,
      trust: 0,
      tension: 0,
      lastContactAt: ago(lastDays),
    },
  ];

  it('is a pair who met, past the cadence their closeness gives', () => {
    const [a, b, c] = [party('a'), party('b'), party('c')];
    const due = catchUpsDue({
      pairs: catchUpPairs([a, b, c], NOW),
      knowing: [...knowing('a', 'b', 0, 15), ...knowing('a', 'c', 0.4, 3)],
      groupContact: new Map(),
      waitUntil: new Map(),
      now: NOW,
    });
    expect(due.map((d) => d.pair.map((p) => p.companionId))).toEqual([
      ['a', 'b'],
    ]);
  });

  it('is not a pair who only know each other one way, or still waiting out a quiet look', () => {
    const [a, b] = [party('a'), party('b')];
    const base = {
      pairs: catchUpPairs([a, b], NOW),
      groupContact: new Map<string, Date>(),
      now: NOW,
    };
    expect(
      catchUpsDue({
        ...base,
        knowing: knowing('a', 'b', 0, 30).slice(0, 1),
        waitUntil: new Map(),
      }),
    ).toEqual([]);
    expect(
      catchUpsDue({
        ...base,
        knowing: knowing('a', 'b', 0, 30),
        waitUntil: new Map([[pairKey('a', 'b'), ago(-2)]]),
      }),
    ).toEqual([]);
  });

  it('counts talking in a group they are both in as being in touch', () => {
    const [a, b] = [party('a'), party('b')];
    expect(
      catchUpsDue({
        pairs: catchUpPairs([a, b], NOW),
        knowing: knowing('a', 'b', 0, 30),
        groupContact: new Map([[pairKey('a', 'b'), ago(2)]]),
        waitUntil: new Map(),
        now: NOW,
      }),
    ).toEqual([]);
  });

  it('is one side heard from lately, neither place brand new', () => {
    const quiet = party('a', { lately: false });
    const other = party('b', { lately: false });
    expect(catchUpPairs([quiet, other], NOW)).toEqual([]);
    const fresh = party('c', { began: new Date(NOW.getTime() - 60_000) });
    expect(catchUpPairs([party('a'), fresh], NOW)).toEqual([]);
  });

  it('sends a pair whose look just failed to the back', () => {
    const [a, b, c] = [party('a'), party('b'), party('c')];
    const due = catchUpsDue({
      pairs: catchUpPairs([a, b, c], NOW),
      knowing: [...knowing('a', 'b', 0, 40), ...knowing('a', 'c', 0, 20)],
      groupContact: new Map(),
      waitUntil: new Map(),

      lastLooked: new Map([[pairKey('a', 'b'), ago(1)]]),
      now: NOW,
    });
    expect(due.map((d) => d.pair.map((p) => p.companionId).join('+'))).toEqual([
      'a+c',
      'a+b',
    ]);
  });

  it('takes the longest overdue, among those within a day of it at random', () => {
    const due = [
      { pair: 'x', waitingSince: ago(10) },
      { pair: 'y', waitingSince: new Date(ago(10).getTime() + 3_600_000) },
      { pair: 'z', waitingSince: ago(2) },
    ];
    expect(pickDue(due, () => 0)).toBe('x');
    expect(pickDue(due, () => 0.99)).toBe('y');
    expect(pickDue([], () => 0)).toBeNull();
  });
});

describe('how it sits with them', () => {
  const take = (extra: Partial<CatchUpTake>): CatchUpTake => ({
    knowsAs: 'a friend from the gym',
    closer: 'same',
    trust: 'same',
    friction: 'same',
    take: 'You laughed at the same thing.',
    ...extra,
  });
  const r = { closeness: 0.1, trust: 0.1, tension: 0.1 };

  it('is unmoved by contact that gives no reason', () => {
    expect(afterCatchUp(r, take({}))).toEqual(r);
  });

  it('moves a step at most, gains tapering towards the cap', () => {
    expect(afterCatchUp(r, take({ closer: 'closer' })).closeness).toBeCloseTo(
      0.1 + 0.05 * (1 - 0.1 / 0.6),
    );
    expect(afterCatchUp(r, take({ closer: 'further' })).closeness).toBeCloseTo(
      0.05,
    );
    expect(afterCatchUp(r, take({ friction: 'less' })).tension).toBeCloseTo(
      0.05,
    );
    let close = r;
    for (let i = 0; i < 500; i++) {
      close = afterCatchUp(close, take({ closer: 'closer', trust: 'more' }));
    }
    expect(close.closeness).toBeLessThanOrEqual(CLOSENESS_CAP);
    expect(close.trust).toBeLessThanOrEqual(0.6);
    expect(
      afterCatchUp(
        { closeness: 0, trust: -0.6, tension: 0 },
        take({ closer: 'further', trust: 'less', friction: 'less' }),
      ),
    ).toEqual({ closeness: 0, trust: -0.6, tension: 0 });
  });

  it('softens in a long silence, closeness only, and never in a month', () => {
    const regard = { closeness: 0.4, trust: 0.2, tension: 0.1 };
    expect(driftedRegard(regard, ago(29), NOW)).toEqual(regard);
    const drifted = driftedRegard(regard, ago(150), NOW);
    expect(drifted.closeness).toBeCloseTo(0.2);
    expect(drifted.trust).toBe(0.2);
    expect(drifted.tension).toBe(0.1);
  });

  it('is said as far as it has gone, and a silence as a silence', () => {
    expect(
      regardWords(
        { closeness: 0.25, trust: 0.35, tension: 0 },
        { caughtUp: true },
      ),
    ).toBe('you are friends, you trust them');
    expect(
      regardWords(
        { closeness: 0.01, trust: 0, tension: 0.25 },
        { caughtUp: true, quietDays: 45 },
      ),
    ).toBe(
      'you know them, though not well, things are strained between you, you have not been in touch for a while',
    );

    expect(regardWords({ closeness: 0.1, trust: 0.15, tension: 0 })).toBe(
      'you got on, though you have only just met, you are inclined to trust them',
    );
    expect(
      regardWords({ closeness: 0.1, trust: 0, tension: 0 }, { quietDays: 40 }),
    ).toBe('you get on, you have not been in touch for a while');
  });

  it('shows her the first meeting and the latest catch-up, with her own takes', () => {
    const lines = metLines(
      [
        {
          name: 'Dawn',
          knowsAs: 'someone from the climbing gym',
          regard: { closeness: 0.22, trust: 0.2, tension: 0 },
          metAt: ago(30),
          summary: 'Sap and Dawn swapped beta at Summit Gym.',
          take: 'You liked how calmly Dawn climbed.',
          lastContactAt: ago(2),
          lately: {
            at: ago(2),
            medium: 'text',
            summary: 'Dawn texted Sap a photo of the new wall.',
            take: 'You want to try it this weekend.',
          },
        },
      ],
      NOW,
      (at) => at.toISOString().slice(0, 10),
    );
    expect(lines[0]).toBe(
      '- Dawn, someone from the climbing gym. You met 4 weeks ago: Sap and Dawn swapped beta at Summit Gym. You liked how calmly Dawn climbed. Lately (2 days ago, by text): Dawn texted Sap a photo of the new wall. You want to try it this weekend. For now you are friends, you are inclined to trust them.',
    );
    expect(
      feelsNow(
        {
          name: 'Dawn',
          knowsAs: 'x',
          regard: { closeness: 0.3, trust: 0, tension: 0 },
          metAt: ago(200),
          summary: '',
          take: '',
        },
        NOW,
      ),
    ).toContain('you have not been in touch for a while');
  });
});

describe('the catch-up look', () => {
  const side = (name: string, extra: Partial<Side> = {}): Side => ({
    id: name.toLowerCase(),
    name,
    identity: '29, works at a climbing gym',
    from: null,
    timezone: 'UTC',
    zoneAuthored: true,
    hasNumber: true,
    away: null,
    pronouns: 'they/them',
    localNow: 'Wednesday 22:50',
    facts: [{ ref: 'F1', line: 'You climb at Summit Gym.' }],
    plan: [],
    days: [],
    ...extra,
  });
  const [sap, dawn] = [side('Sap'), side('Dawn')];
  const together = {
    stories: [
      {
        when: '4 weeks ago',
        medium: null,
        summary: 'Sap and Dawn swapped beta at Summit Gym.',
      },
    ],
    aToB: { knowsAs: 'someone from the gym', feels: 'you know them a little' },
    bToA: { knowsAs: 'someone from the gym', feels: 'you get on' },
  };
  const numbers = [{ ref: 'N1', line: 'Sap has Dawn’s number.' }];
  const window = { least: 1, most: 23 };

  it('shows their history and how each feels, never a take, in words that fit anybody', () => {
    const prompt = buildCatchUpPrompt(
      { name: 'Earth', description: '', rules: '' },
      sap,
      dawn,
      together,
      numbers,
      window,
    );
    expect(prompt).toContain(
      '- 4 weeks ago: Sap and Dawn swapped beta at Summit Gym.',
    );
    expect(prompt).toContain(
      'To Sap, Dawn is someone from the gym. As Sap would put it: you know them a little.',
    );
    expect(prompt).toContain('"how": "text" | "in person"');
    expect(prompt).toContain('between 1 and 23 hours ago');
    expect(GENDERED.test(prompt)).toBe(false);

    expect(
      buildCatchUpPrompt(
        { name: 'Earth', description: '', rules: '' },
        sap,
        dawn,
        together,
        [],
      ),
    ).toContain('"how": "in person"');
  });

  const answer = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      kept: true,
      how: 'text',
      hours_ago: 6,
      grounds: { Sap: ['N1'], Dawn: ['N1'] },
      summary: 'Dawn texted Sap a photo of the new wall at Summit Gym.',
      Sap: {
        knows_as: 'a friend from the gym',
        closer: 'closer',
        trust: 'same',
        friction: 'same',
        take: 'You want to try the new wall with Dawn.',
      },
      Dawn: {
        knows_as: 'a friend from the gym',
        closer: 'same',
        trust: 'same',
        friction: 'same',
        take: 'You were glad Sap answered so fast.',
      },
      ...extra,
    });

  it('keeps a whole answer: a text stands on a number, both sides', () => {
    const kept = toCatchUpAnswer(answer(), sap, dawn, [], numbers, window);
    expect(kept).toMatchObject({ kept: true, medium: 'text', hoursAgo: 6 });
    expect(
      toCatchUpAnswer('{"kept": false, "why": "busy"}', sap, dawn),
    ).toEqual({ kept: false });
  });

  it('refuses a text with no number, in person on a number, out of time, or naming the user', () => {
    expect(toCatchUpAnswer(answer(), sap, dawn, [], [], window)).toBeNull();
    expect(
      toCatchUpAnswer(
        answer({ how: 'in person' }),
        sap,
        dawn,
        [],
        numbers,
        window,
      ),
    ).toBeNull();
    expect(
      toCatchUpAnswer(
        answer({ hours_ago: 26 }),
        sap,
        dawn,
        [],
        numbers,
        window,
      ),
    ).toBeNull();
    expect(
      toCatchUpAnswer(
        answer({
          summary:
            'Dawn texted Sap about Robin and the new wall at Summit Gym.',
        }),
        sap,
        dawn,
        ['Robin'],
        numbers,
        window,
      ),
    ).toBeNull();
  });

  it('lets a meetup they arranged by text stand on the text, and on being there', () => {
    const arranged = answer({
      how: 'in person',
      grounds: { Sap: ['N1', 'F1'], Dawn: ['N1', 'F1'] },
    });
    expect(
      toCatchUpAnswer(arranged, sap, dawn, [], numbers, window),
    ).toMatchObject({ medium: 'in_person' });
  });

  it('swaps numbers only in person, and only when neither drifted', () => {
    const inPerson = (closer: string) =>
      answer({
        how: 'in person',
        grounds: { Sap: ['F1'], Dawn: ['F1'] },
        swapped_numbers: true,
        Dawn: {
          knows_as: 'a friend from the gym',
          closer,
          trust: 'same',
          friction: 'same',
          take: 'You were glad Sap was there.',
        },
      });
    expect(
      toCatchUpAnswer(inPerson('same'), sap, dawn, [], [], window),
    ).toMatchObject({ medium: 'in_person', swapped: true });
    expect(
      toCatchUpAnswer(inPerson('further'), sap, dawn, [], [], window),
    ).toMatchObject({ swapped: false });
  });
});

describe('whose it is to say', () => {
  const known = ['Dawn', 'Blue'];

  it('is the companion a detail is about, by the person it names or by name', () => {
    expect(
      whoseToSay({ person: 'dawn', detail: 'Your best friend.' }, known),
    ).toBe('Dawn');
    expect(
      whoseToSay(
        {
          subject: 'best friend',
          detail: 'Your best friend is Dawn, from college.',
        },
        known,
      ),
    ).toBe('Dawn');
    expect(
      whoseToSay(
        { detail: 'You and Blue went to the same high school.' },
        known,
      ),
    ).toBe('Blue');
  });

  it('is nobody for a colour made of a name', () => {
    expect(
      whoseToSay({ detail: 'You painted the kitchen Sap-green.' }, ['Sap']),
    ).toBeNull();
  });

  it('is nobody for a word that is not a name, a longer name, or a stranger', () => {
    expect(whoseToSay({ detail: 'You run at dawn.' }, known)).toBeNull();
    expect(
      whoseToSay({ detail: 'You work at Blue Bottle Coffee.' }, known),
    ).toBeNull();
    expect(
      whoseToSay({ person: 'Akiko', detail: 'Your cousin Akiko.' }, known),
    ).toBeNull();
  });
});
