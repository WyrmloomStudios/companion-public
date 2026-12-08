import {
  chooseForPrompt,
  expiresAt,
  renderKnowledge,
  toLearnedList,
} from './knowledge';

const NOW = 1_700_000_000_000;

const told = (fact: string, subject = 'thing') => ({
  subject,
  fact,
  source: 'told',
});

describe('reading what they learned', () => {
  it('takes a plain fact with a source', () => {
    const [learned] = toLearnedList([
      {
        subject: 'football',
        fact: 'Arsenal beat United three-one.',
        source: 'told',
      },
    ]);

    expect(learned.subject).toBe('football');
    expect(learned.source).toBe('told');
  });

  it('keeps the three ways they come to know things apart', () => {
    const list = toLearnedList([
      told('Arsenal beat United.'),
      { subject: 'film', fact: 'The new Dune is out.', source: 'looked_up' },
      {
        subject: 'weather',
        fact: 'The bridge was shut on Sunday.',
        source: 'lived',
      },
    ]);

    expect(list.map((l) => l.source)).toEqual(['told', 'looked_up', 'lived']);
  });

  it('refuses a source it does not recognise', () => {
    expect(
      toLearnedList([
        { subject: 'x', fact: 'Something happened.', source: 'guessed' },
      ]),
    ).toEqual([]);
  });

  it('refuses a fact that has started talking to their', () => {
    for (const fact of [
      'You watched Arsenal beat United.',
      'Your sister is unwell.',
      'you have been to Malibu.',
    ]) {
      expect(toLearnedList([{ subject: 'x', fact, source: 'told' }])).toEqual(
        [],
      );
    }
  });

  it('allows somebody else to be the subject of the sentence', () => {
    const list = toLearnedList([
      told('Their sister has been unwell since the spring.', 'his sister'),
    ]);

    expect(list).toHaveLength(1);
  });

  it('drops a finding missing any part of itself', () => {
    expect(
      toLearnedList([
        { subject: 'football', source: 'told' },
        { fact: 'No subject here.', source: 'told' },
        { subject: 'ok', fact: 'This one is complete.', source: 'told' },
      ]),
    ).toHaveLength(1);
  });

  it('counts one thing said twice as one thing', () => {
    const list = toLearnedList([
      told('Arsenal beat United three-one.'),
      told('arsenal  beat   united three-one. '),
    ]);

    expect(list).toHaveLength(1);
  });

  it('will not turn one conversation into a transcript', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      told(`Fact number ${i}.`),
    );

    expect(toLearnedList(many)).toHaveLength(6);
  });

  it('survives the shapes a model gets wrong', () => {
    for (const bad of [
      null,
      undefined,
      'a string',
      42,
      {},
      [null, 7, 'text'],
    ]) {
      expect(() => toLearnedList(bad)).not.toThrow();
      expect(toLearnedList(bad)).toEqual(expect.any(Array));
    }
  });
});

describe('how it reads in their prompt', () => {
  it('says who they heard it from', () => {
    const block = renderKnowledge([
      { fact: 'Arsenal beat United.', source: 'told' },
      { fact: 'The new Dune is out.', source: 'looked_up' },
    ]);

    expect(block).toContain('THINGS THEY HAVE TOLD YOU:');
    expect(block).toContain('THINGS YOU LOOKED UP:');
  });

  it('leaves out a heading with nothing under it', () => {
    const block = renderKnowledge([{ fact: 'Arsenal won.', source: 'told' }]);

    expect(block).toContain('THINGS THEY HAVE TOLD YOU:');
    expect(block).not.toContain('LOOKED UP');
    expect(block).not.toContain('WERE THERE FOR');
  });

  it('tells them not to take credit for what they were told', () => {
    expect(renderKnowledge([{ fact: 'x', source: 'told' }])).toContain(
      'do not pretend to have found out for',
    );
  });

  it('renders nothing at all when they know nothing', () => {
    expect(renderKnowledge([])).toBe('');
  });
});

describe('how long a thing stays current', () => {
  it('keeps the ordinary fact forever', () => {
    expect(expiresAt('never', NOW)).toBeNull();
  });

  it('gives the perishable ones an end', () => {
    expect(expiresAt('days', NOW)).not.toBeNull();
    expect(expiresAt('weeks', NOW)!.getTime()).toBeGreaterThan(
      expiresAt('days', NOW)!.getTime(),
    );
    expect(expiresAt('months', NOW)!.getTime()).toBeGreaterThan(
      expiresAt('weeks', NOW)!.getTime(),
    );
  });

  it('measures from when it was learned, not from now', () => {
    const learned = NOW - 10 * 24 * 60 * 60 * 1000;

    expect(expiresAt('days', learned)!.getTime()).toBeLessThan(NOW);
  });

  it('reads the shelf off a finding', () => {
    const [learned] = toLearnedList([
      {
        subject: 'film',
        fact: 'Dune is in cinemas only.',
        source: 'told',
        shelf: 'weeks',
      },
    ]);

    expect(learned.shelf).toBe('weeks');
  });

  it('keeps a fact whose shelf it cannot read', () => {
    for (const bad of [undefined, 'soon', 42, null]) {
      const [learned] = toLearnedList([
        {
          subject: 'x',
          fact: 'Something happened.',
          source: 'told',
          shelf: bad,
        },
      ]);

      expect(learned.shelf).toBe('never');
    }
  });
});

describe('what reaches the prompt when they have been reading on their own', () => {
  const rows = (sources: readonly string[]) =>
    sources.map((source, i) => ({ source: source as never, id: i }));

  it('takes the newest when there is room', () => {
    expect(chooseForPrompt(rows(['told', 'told', 'looked_up']))).toHaveLength(
      3,
    );
  });

  it('will not let the background crowd out the conversation', () => {
    const many = [
      ...Array.from({ length: 20 }, () => 'looked_up'),
      ...Array.from({ length: 10 }, () => 'told'),
    ];

    const chosen = chooseForPrompt(rows(many));

    expect(chosen.filter((r) => r.source === 'told')).toHaveLength(10);

    expect(chosen).toHaveLength(20);
  });

  it('bites when both kinds want the same slots', () => {
    const chosen = chooseForPrompt(
      rows([
        ...Array.from({ length: 30 }, () => 'looked_up'),
        ...Array.from({ length: 30 }, () => 'told'),
      ]),
    );

    expect(chosen.filter((r) => r.source === 'looked_up')).toHaveLength(8);
    expect(chosen.filter((r) => r.source === 'told')).toHaveLength(12);
  });

  it('keeps the newest lookups and drops the old ones', () => {
    const chosen = chooseForPrompt(
      rows([
        ...Array.from({ length: 12 }, () => 'looked_up'),
        ...Array.from({ length: 5 }, () => 'told'),
      ]),
      5,
      3,
    );

    expect(
      chosen.filter((r) => r.source === 'looked_up').map((r) => r.id),
    ).toEqual([0, 1, 2]);
    expect(chosen).toHaveLength(5);
  });

  it('gives them all twenty when they have looked nothing up', () => {
    const chosen = chooseForPrompt(
      rows(Array.from({ length: 25 }, () => 'told')),
    );

    expect(chosen).toHaveLength(20);
  });

  it('does not reserve slots that nothing wants', () => {
    expect(chooseForPrompt(rows(['told', 'told', 'told']))).toHaveLength(3);
  });
});

describe('a finding that replaces one they already had', () => {
  const corrects = (correctsIndex: unknown) =>
    toLearnedList(
      [
        {
          subject: 'the bridge',
          fact: 'The Elm Street bridge reopened early.',
          source: 'told',
          shelf: 'never',
          correctsIndex,
        },
      ],
      3,
    )[0];

  it('carries the index of what it replaces', () => {
    expect(corrects(2)?.correctsIndex).toBe(2);
  });

  it('is new by default, which is the safe reading', () => {
    expect(corrects(undefined)?.correctsIndex).toBeUndefined();
  });

  it('refuses an index that points at nothing', () => {
    for (const bad of [0, 4, 99, -1, 1.5, '2', null]) {
      expect(corrects(bad)?.correctsIndex).toBeUndefined();
    }
  });

  it('refuses any index when nothing was shown', () => {
    expect(
      toLearnedList(
        [
          {
            subject: 'x',
            fact: 'Something changed.',
            source: 'told',
            correctsIndex: 1,
          },
        ],
        0,
      )[0]?.correctsIndex,
    ).toBeUndefined();
  });
});
