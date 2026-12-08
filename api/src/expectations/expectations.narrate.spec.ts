import {
  ExpectationView,
  buildExpectationsBlock,
} from './expectations.narrate';

const dinner = (over: Partial<ExpectationView> = {}): ExpectationView => ({
  action: 'cook dinner and send a picture',
  mine: false,
  basis: 'requested',
  conditions: [
    { what: 'dinner is cooked', state: 'waiting', said: 'tonight at 7:30' },
    { what: 'a picture arrives', state: 'untimed', said: null },
  ],
  askable: false,
  ...over,
});

describe('saying nothing when there is nothing', () => {
  it('is empty with no agreements', () => {
    expect(buildExpectationsBlock([])).toBe('');
  });
});

describe('what it rests on', () => {
  it.each([
    ['requested', 'you asked, and they have not agreed'],
    ['intended', 'they said they meant to, which is not a promise'],
    ['committed', 'they agreed to'],
  ] as const)('reads a %s obligation of theirs correctly', (basis, said) => {
    expect(buildExpectationsBlock([dinner({ basis })])).toContain(said);
  });

  it('reads her own promise as hers', () => {
    const block = buildExpectationsBlock([
      dinner({ mine: true, basis: 'committed' }),
    ]);
    expect(block).toContain('you said you would');
  });

  it('reads her own unpromised intention as unpromised', () => {
    const block = buildExpectationsBlock([
      dinner({ mine: true, basis: 'intended' }),
    ]);
    expect(block).toContain('have not promised');
  });

  it('never calls an unagreed request a promise', () => {
    const block = buildExpectationsBlock([dinner({ basis: 'requested' })]);
    expect(block).not.toMatch(/promised to|agreed to/);
  });
});

describe('a time that has passed', () => {
  const elapsed = dinner({
    conditions: [
      { what: 'dinner is cooked', state: 'elapsed', said: 'tonight at 7:30' },
    ],
  });

  it('says the time passed and nothing was heard', () => {
    const block = buildExpectationsBlock([elapsed]);
    expect(block).toContain('that time has passed');
    expect(block).toContain('you have not heard either way');
  });

  it.each(['failed', 'let you down', 'broke', 'did not do', 'ignored'])(
    'does not say %s',
    (word) => {
      expect(buildExpectationsBlock([elapsed])).not.toContain(word);
    },
  );

  it('still says plainly when something was judged not done', () => {
    const block = buildExpectationsBlock([
      dinner({
        conditions: [
          { what: 'dinner is cooked', state: 'failed', said: 'tonight' },
        ],
      }),
    ]);
    expect(block).toContain('did not happen');
  });

  it('quotes the words that set the time rather than an instant', () => {
    const block = buildExpectationsBlock([elapsed]);
    expect(block).toContain('(tonight at 7:30)');
    expect(block).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  });

  it('says an untimed condition cannot be late', () => {
    expect(buildExpectationsBlock([dinner()])).toContain('cannot be late');
  });

  it('says when the timing was never pinned down', () => {
    const block = buildExpectationsBlock([
      dinner({
        conditions: [
          {
            what: 'it arrives',
            state: 'unclear',
            said: 'before the weekend',
          },
        ],
      }),
    ]);
    expect(block).toContain('never pinned down');
  });
});

describe('not being an agenda', () => {
  it('says not to recite them or ask after them in turn', () => {
    const block = buildExpectationsBlock([dinner()]);
    expect(block).toContain('not a list to go through');
    expect(block).toContain("Don't recite these");
    expect(block).toContain('in turn');
  });

  it('says a time passing is not the same as being let down', () => {
    expect(buildExpectationsBlock([dinner()])).toContain(
      'not the same as being let down',
    );
  });

  it('marks nothing as askable unless it is told to', () => {
    expect(buildExpectationsBlock([dinner(), dinner()])).not.toContain(
      'fair thing to ask about',
    );
  });

  it('marks the one it is told to, and only that one', () => {
    const block = buildExpectationsBlock([
      dinner({ askable: true }),
      dinner({ action: 'water the plants' }),
    ]);
    expect(block.match(/fair thing to ask about/g)).toHaveLength(1);
  });

  it('renders every agreement even when only one is askable', () => {
    const block = buildExpectationsBlock([
      dinner({ askable: true }),
      dinner({ action: 'water the plants' }),
    ]);
    expect(block).toContain('cook dinner and send a picture');
    expect(block).toContain('water the plants');
  });
});

describe('the pronoun guard would catch it otherwise', () => {
  it('uses no gendered pronoun', () => {
    const block = buildExpectationsBlock([
      dinner({ mine: true, basis: 'committed', askable: true }),
      dinner(),
    ]);
    expect(block).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
  });
});
