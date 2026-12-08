import { OperationsContext, readOperations } from './operations';

const LONDON = 'Europe/London';
const TODAY = '2026-06-16';

const DINNER = '11111111-1111-1111-1111-111111111111';
const PHOTO = '22222222-2222-2222-2222-222222222222';

const context = (
  speaker: 'user' | 'companion',
  said = 'Make dinner tonight at 7:30 and send me a picture. no, not tonight',
): OperationsContext => ({
  speaker,
  said,
  assumedZone: { user: LONDON, companion: LONDON },
  open: [
    {
      id: DINNER,
      version: 2,
      responsibleActor: 'user' as const,
      conditions: [
        {
          id: 'dinner',
          what: 'dinner is cooked',
          kind: 'reported' as const,
          state: 'unknown' as const,
        },
        {
          id: 'photo',
          what: 'a picture arrives',
          kind: 'reported' as const,
          state: 'unknown' as const,
        },
      ],
    },
    {
      id: PHOTO,
      version: 1,
      responsibleActor: 'user' as const,
      conditions: [],
    },
  ],
});

const create = {
  op: 'create',
  action: 'cook dinner',
  responsibleActor: 'user',
  basis: 'requested',
  conditions: [
    {
      id: 'dinner',
      kind: 'reported',
      what: 'dinner is cooked',
      time: {
        phrase: 'tonight at 7:30',
        namedZone: null,
        what: { kind: 'at', date: TODAY, time: '19:30' },
      },
    },
  ],
};

describe('what it reads', () => {
  it('reads a creation', () => {
    const { operations, problems } = readOperations(
      { operations: [create] },
      context('companion'),
    );
    expect(problems).toEqual([]);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ op: 'create' });
    if (operations[0].op !== 'create') throw new Error('expected a create');
    expect(operations[0].proposal.proposedBy).toBe('companion');
  });

  it('reads an acceptance', () => {
    const { operations } = readOperations(
      { operations: [{ op: 'accept', expectationId: DINNER }] },
      context('user'),
    );
    expect(operations).toEqual([
      { op: 'accept', expectationId: DINNER, expectedVersion: 2 },
    ]);
  });

  it.each([
    ['decline', 'declined'],
    ['withdraw', 'withdrawn'],
  ])('reads a %s', (op, as) => {
    const { operations } = readOperations(
      { operations: [{ op, expectationId: PHOTO }] },
      context('user'),
    );
    expect(operations).toEqual([{ op: 'close', as, expectationId: PHOTO }]);
  });

  it('reads several operations from one message', () => {
    const { operations } = readOperations(
      {
        operations: [create, { op: 'accept', expectationId: PHOTO }],
      },
      context('companion'),
    );
    expect(operations.map((o) => o.op)).toEqual(['create', 'accept']);
  });
});

describe('the two values a model may not supply', () => {
  it('ignores a version the reply claims', () => {
    const { operations } = readOperations(
      {
        operations: [
          { op: 'accept', expectationId: DINNER, expectedVersion: 99 },
        ],
      },
      context('user'),
    );
    expect(operations).toEqual([
      { op: 'accept', expectationId: DINNER, expectedVersion: 2 },
    ]);
  });

  it.each([
    ['an id that was not offered', '33333333-3333-3333-3333-333333333333'],
    ['an obviously invented id', 'the dinner one'],
    ['an empty id', '   '],
  ])('refuses %s', (_why, expectationId) => {
    const { operations, problems } = readOperations(
      { operations: [{ op: 'accept', expectationId }] },
      context('user'),
    );
    expect(operations).toEqual([]);
    expect(problems).toHaveLength(1);
  });

  it('refuses any named id when nothing is open', () => {
    const { operations } = readOperations(
      { operations: [{ op: 'decline', expectationId: DINNER }] },
      { ...context('user'), open: [] },
    );
    expect(operations).toEqual([]);
  });
});

describe('what it reads as nothing', () => {
  it.each([
    ['no operations key', { expectation: null }],
    ['an explicit null', { operations: null }],
    ['an empty list', { operations: [] }],
  ])('%s', (_why, value) => {
    const { operations, problems } = readOperations(value, context('user'));
    expect(operations).toEqual([]);
    expect(problems).toEqual([]);
  });

  it.each([
    ['prose instead of a list', { operations: 'decline it' }],
    ['an object instead of a list', { operations: { op: 'decline' } }],
    ['a number', { operations: 3 }],
  ])('reports %s as unreadable', (_why, value) => {
    const { operations, problems } = readOperations(value, context('user'));
    expect(operations).toEqual([]);
    expect(problems).toEqual(['the reply had operations that were not a list']);
  });

  it('separates an unreadable reply from an empty one', () => {
    expect(readOperations('nothing to do', context('user')).problems).toEqual([
      'the reply was not an object',
    ]);
  });
});

describe('what it refuses', () => {
  it('refuses an unknown action', () => {
    const { operations, problems } = readOperations(
      { operations: [{ op: 'amend', expectationId: DINNER }] },
      context('user'),
    );
    expect(operations).toEqual([]);
    expect(problems).toHaveLength(1);
  });

  it('refuses a model elaborating into too many operations', () => {
    const many = Array.from({ length: 5 }, () => ({
      op: 'decline',
      expectationId: DINNER,
    }));
    const { operations, problems } = readOperations(
      { operations: many },
      context('user'),
    );
    expect(operations).toEqual([]);
    expect(problems).toHaveLength(1);
  });

  it.each([
    ['accept then decline', ['accept', 'decline']],
    ['decline then accept', ['decline', 'accept']],
    ['decline then withdraw', ['decline', 'withdraw']],
  ])('refuses both on %s', (_why, [first, second]) => {
    const { operations, problems } = readOperations(
      {
        operations: [
          { op: first, expectationId: DINNER },
          { op: second, expectationId: DINNER },
        ],
      },
      context('user'),
    );
    expect(operations).toEqual([]);
    expect(problems).toEqual([
      `conflicting operations for expectation ${DINNER}; none applied`,
    ]);
  });

  it('collapses identical duplicates', () => {
    const { operations, problems } = readOperations(
      {
        operations: [
          { op: 'decline', expectationId: DINNER },
          { op: 'decline', expectationId: DINNER },
        ],
      },
      context('user'),
    );
    expect(operations).toEqual([
      { op: 'close', as: 'declined', expectationId: DINNER },
    ]);
    expect(problems).toEqual([]);
  });

  it('keeps operations on other expectations', () => {
    const { operations } = readOperations(
      {
        operations: [
          { op: 'accept', expectationId: DINNER },
          { op: 'decline', expectationId: DINNER },
          { op: 'decline', expectationId: PHOTO },
        ],
      },
      context('user'),
    );
    expect(operations).toEqual([
      { op: 'close', as: 'declined', expectationId: PHOTO },
    ]);
  });

  it('keeps the operations it can read when one is malformed', () => {
    const { operations, problems } = readOperations(
      {
        operations: [
          { op: 'create', action: 'something', conditions: [] },
          { op: 'decline', expectationId: DINNER },
        ],
      },
      context('user'),
    );
    expect(operations).toEqual([
      { op: 'close', as: 'declined', expectationId: DINNER },
    ]);
    expect(problems).toHaveLength(1);
  });

  it('carries a diagnostic from a proposal that was readable but changed', () => {
    const { operations, problems } = readOperations(
      { operations: [{ ...create, basis: 'committed' }] },

      context('companion'),
    );
    expect(operations).toHaveLength(1);
    if (operations[0].op !== 'create') throw new Error('expected a create');
    expect(operations[0].proposal.basis).toBe('requested');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('operation 0:');
    expect(problems[0]).toContain('recorded as requested');
  });

  it('reports why a creation could not be read', () => {
    const { problems } = readOperations(
      {
        operations: [
          {
            ...create,
            conditions: [
              {
                ...create.conditions[0],
                time: {
                  phrase: 'tonight at 7:30',
                  namedZone: null,

                  what: { kind: 'at', time: '19:30' },
                },
              },
            ],
          },
        ],
      },
      context('companion'),
    );
    expect(problems[0]).toContain('no local date');
  });
});

describe('evidence, which is per condition', () => {
  const evidence = (over: Record<string, unknown> = {}) => ({
    op: 'evidence',
    expectationId: DINNER,
    conditionId: 'dinner',
    association: 'actor_report',
    certain: true,
    ...over,
  });

  it('reads one', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence()] },
      context('user', 'made it, it was great'),
    );

    expect(problems).toEqual([]);
    expect(operations).toEqual([
      {
        op: 'evidence',
        expectationId: DINNER,
        conditionId: 'dinner',
        association: 'actor_report',
        certain: true,
      },
    ]);
  });

  it('reads one per condition from a single message', () => {
    const { operations, problems } = readOperations(
      {
        operations: [
          evidence({ conditionId: 'dinner' }),
          evidence({ conditionId: 'photo', association: 'caption' }),
        ],
      },
      context('user', 'made it, and here it is'),
    );

    expect(problems).toEqual([]);

    expect(operations).toHaveLength(2);
    expect(
      operations.map((one) => ('conditionId' in one ? one.conditionId : null)),
    ).toEqual(['dinner', 'photo']);
  });

  it('collapses two reports of the same condition', () => {
    const { operations } = readOperations(
      { operations: [evidence(), evidence()] },
      context('user'),
    );

    expect(operations).toHaveLength(1);
  });

  it('drops evidence that contradicts a refusal in the same message', () => {
    const { operations, problems } = readOperations(
      {
        operations: [evidence(), { op: 'decline', expectationId: DINNER }],
      },
      context('user'),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('conflicting operations');
  });

  it('refuses a condition that is not part of the agreement', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence({ conditionId: 'walk' })] },
      context('user'),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('not part of expectation');
  });

  it('refuses a condition belonging to a different agreement', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence({ expectationId: PHOTO })] },
      context('user'),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('not part of expectation');
  });

  it('refuses evidence for something already done', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence({ conditionId: 'photo' })] },
      {
        ...context('user'),
        open: [
          {
            id: DINNER,
            version: 2,
            responsibleActor: 'user' as const,
            conditions: [
              {
                id: 'dinner',
                what: 'dinner is cooked',
                kind: 'reported' as const,
                state: 'unknown' as const,
              },
              {
                id: 'photo',
                what: 'a picture arrives',
                kind: 'reported' as const,
                state: 'met' as const,
              },
            ],
          },
        ],
      },
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('already satisfied');
  });

  it('refuses an association it does not recognise', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence({ association: 'i_just_know' })] },
      context('user'),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('no readable association');
  });

  it('treats a missing certainty as uncertain', () => {
    const { operations } = readOperations(
      { operations: [{ ...evidence(), certain: undefined }] },
      context('user'),
    );

    expect(operations[0]).toMatchObject({ certain: false });
  });

  it('refuses an expectation that is not open for this pair', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence({ expectationId: 'somebody-elses' })] },
      context('user'),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('not open for this pair');
  });
});

describe('delivery alongside consent and corrections', () => {
  const evidence = {
    op: 'evidence',
    expectationId: DINNER,
    conditionId: 'photo',
    association: 'semantic',
    certain: true,
  };
  const accept = { op: 'accept', expectationId: DINNER };
  it.each([
    [accept, evidence],
    [evidence, accept],
  ])(
    'preserves acceptance and delivery in either order: %j',
    (...operations) => {
      const result = readOperations({ operations }, context('user'));
      expect(result.problems).toEqual([]);
      expect(result.operations.map((one) => one.op)).toEqual([
        'accept',
        'evidence',
      ]);
    },
  );
  it('does not let evidence conceal contradictory consent', () => {
    const result = readOperations(
      {
        operations: [
          accept,
          evidence,
          { op: 'decline', expectationId: DINNER },
        ],
      },
      context('user'),
    );
    expect(result.operations).toEqual([]);
    expect(result.problems).toHaveLength(1);
  });
  it.each(['accept', 'decline', 'withdraw'])(
    'rejects %s against a corrections-only candidate',
    (op) => {
      const ctx = context('user');
      ctx.open = ctx.open.map((one) => ({ ...one, correctionsOnly: true }));
      const result = readOperations(
        { operations: [{ op, expectationId: DINNER }] },
        ctx,
      );
      expect(result.operations).toEqual([]);
      expect(result.problems[0]).toContain('may only correct');
      expect(
        readOperations({ operations: [evidence] }, ctx).operations,
      ).toHaveLength(1);
    },
  );
});

describe('explaining why something did not happen', () => {
  const explain = (over: Record<string, unknown> = {}) => ({
    op: 'explain',
    expectationId: DINNER,
    conditionId: 'dinner',
    attribution: 'actor',
    because: 'I forgot',
    ...over,
  });

  const read = (one: Record<string, unknown>, said = 'sorry, I forgot') =>
    readOperations({ operations: [one] }, context('user', said));

  it('reads one that blames them', () => {
    const { operations, problems } = read(explain());

    expect(problems).toEqual([]);
    expect(operations).toEqual([
      {
        op: 'explain',
        expectationId: DINNER,
        conditionId: 'dinner',
        attribution: 'actor',
        because: 'I forgot',
      },
    ]);
  });

  it('carries an apology for the miss only when the reader said so outright', () => {
    expect(read(explain({ apologised: true })).operations[0]).toMatchObject({
      apologised: true,
    });
    for (const apologised of [false, 'true', 1, 'yes'])
      expect(read(explain({ apologised })).operations[0]).not.toHaveProperty(
        'apologised',
      );
  });

  it('reads one that blames the circumstances', () => {
    const { operations } = read(
      explain({ attribution: 'circumstance', because: 'my flight was cut' }),
      'my flight got cancelled',
    );

    expect(operations[0]).toMatchObject({ attribution: 'circumstance' });
  });

  it.each([undefined, '', 'them', 'unknown', 'bad_luck', 42])(
    'refuses an attribution of %p',
    (attribution) => {
      const { operations, problems } = read(explain({ attribution }));

      expect(operations).toEqual([]);
      expect(problems[0]).toContain('whose shortfall it was');
    },
  );

  it.each([undefined, '', '   '])('refuses a reason of %p', (because) => {
    const { operations, problems } = read(explain({ because }));

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('without saying why');
  });

  it('refuses a condition that is not part of the agreement', () => {
    const { operations, problems } = read(explain({ conditionId: 'nope' }));

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('not part of expectation');
  });

  it('refuses one for a condition already met', () => {
    const where = context('user', 'sorry, I forgot');
    const met = {
      ...where,
      open: where.open.map((one) =>
        one.id !== DINNER
          ? one
          : {
              ...one,
              conditions: one.conditions.map((each) =>
                each.id === 'dinner'
                  ? { ...each, state: 'met' as const }
                  : each,
              ),
            },
      ),
    };

    const { operations, problems } = readOperations(
      { operations: [explain()] },
      met,
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('recorded as done');
  });

  it('reads one for a condition already recorded as failed', () => {
    const where = context('user', 'sorry, I forgot');
    const failed = {
      ...where,
      open: where.open.map((one) =>
        one.id !== DINNER
          ? one
          : {
              ...one,
              conditions: one.conditions.map((each) =>
                each.id === 'dinner'
                  ? { ...each, state: 'failed' as const }
                  : each,
              ),
            },
      ),
    };

    const { operations, problems } = readOperations(
      { operations: [explain()] },
      failed,
    );

    expect(problems).toEqual([]);
    expect(operations).toHaveLength(1);
  });

  it('explains one half without touching the other', () => {
    const { operations } = readOperations(
      { operations: [explain({ conditionId: 'photo' })] },
      context('user', 'never sent the picture, I forgot'),
    );

    expect(operations).toEqual([
      expect.objectContaining({ conditionId: 'photo' }),
    ]);
  });
});

describe('evidence that cannot bear on the condition', () => {
  const withEvidence = (
    evidence: 'delivery' | 'content' | 'word',
    pictures?: { described: boolean }[],
  ): OperationsContext => {
    const base = context('user', 'here you go');
    return {
      ...base,
      pictures,
      open: base.open.map((one) =>
        one.id !== DINNER
          ? one
          : {
              ...one,
              conditions: one.conditions.map((each) =>
                each.id === 'photo' ? { ...each, evidence } : each,
              ),
            },
      ),
    };
  };

  const evidence = (over: Record<string, unknown> = {}) => ({
    op: 'evidence',
    expectationId: DINNER,
    conditionId: 'photo',
    association: 'caption',
    certain: true,
    ...over,
  });

  it('refuses a content condition with nothing looked at', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence()] },
      withEvidence('content', [{ described: false }]),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('nothing looked at');
  });

  it('allows it once something has been looked at', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence()] },
      withEvidence('content', [{ described: true }]),
    );

    expect(problems).toEqual([]);
    expect(operations).toHaveLength(1);
  });

  it.each(['actor_report', 'explicit_confirmation'])(
    'allows %p even with nothing looked at',
    (association) => {
      const { operations } = readOperations(
        { operations: [evidence({ association })] },
        withEvidence('content', [{ described: false }]),
      );

      expect(operations).toHaveLength(1);
    },
  );

  it.each(['caption', 'semantic', 'reply_reference'])(
    'refuses %p with nothing looked at',
    (association) => {
      const { operations } = readOperations(
        { operations: [evidence({ association })] },
        withEvidence('content', [{ described: false }]),
      );

      expect(operations).toEqual([]);
    },
  );

  it('allows a delivery condition with nothing looked at', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence()] },
      withEvidence('delivery', [{ described: false }]),
    );

    expect(problems).toEqual([]);
    expect(operations).toHaveLength(1);
  });

  it('refuses a caption as evidence for a word condition', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence()] },
      withEvidence('word', [{ described: true }]),
    );

    expect(operations).toEqual([]);
    expect(problems[0]).toContain('only somebody saying so');
  });

  it('allows their word for a word condition', () => {
    const { operations } = readOperations(
      { operations: [evidence({ association: 'actor_report' })] },
      withEvidence('word', []),
    );

    expect(operations).toHaveLength(1);
  });

  it('refuses nothing when the terms do not say', () => {
    const { operations, problems } = readOperations(
      { operations: [evidence()] },
      { ...context('user', 'here you go'), pictures: [{ described: false }] },
    );

    expect(problems).toEqual([]);
    expect(operations).toHaveLength(1);
  });

  it('refuses nothing when the pictures are unknown', () => {
    const { operations } = readOperations(
      { operations: [evidence()] },
      withEvidence('content', undefined),
    );

    expect(operations).toHaveLength(1);
  });
});

describe('a create that is the ask for a want', () => {
  const asking = (speaker: 'user' | 'companion', wantId: unknown) =>
    readOperations(
      {
        operations: [
          {
            op: 'create',
            action: 'send a picture of the shelf',
            responsibleActor: 'user',
            basis: 'requested',
            weight: 0.4,
            wantId,
            conditions: [
              {
                id: 'photo',
                kind: 'observable',
                evidence: 'content',
                what: 'a picture of the shelf arrives',
                time: null,
              },
            ],
          },
        ],
      },
      {
        ...context(speaker, 'send me a picture of the shelf when it is up'),
        want: { id: 'want-1' },
      },
    );

  it('carries the want when the companion asks the user for the thing named', () => {
    const { operations, problems } = asking('companion', 'want-1');
    expect(operations[0]).toMatchObject({ op: 'create', wantId: 'want-1' });
    expect(problems).toEqual([]);
  });

  it('drops a want id that was not the one offered, and says so', () => {
    const { operations, problems } = asking('companion', 'want-9');
    expect(operations[0]).toMatchObject({ op: 'create' });
    expect(operations[0]).not.toHaveProperty('wantId');
    expect(problems.join(' ')).toContain('named a want it cannot be for');
  });

  it('never lets the user fulfil a want by asking for something', () => {
    const { operations } = asking('user', 'want-1');
    expect(operations[0]).not.toHaveProperty('wantId');
  });

  it('is unchanged when no want is open', () => {
    const { operations, problems } = readOperations(
      {
        operations: [
          {
            op: 'create',
            action: 'send a picture',
            responsibleActor: 'user',
            basis: 'requested',
            weight: 0.4,
            conditions: [
              {
                id: 'p',
                kind: 'observable',
                evidence: 'delivery',
                what: 'a picture arrives',
                time: null,
              },
            ],
          },
        ],
      },
      context('companion', 'send me a picture'),
    );
    expect(operations[0]).not.toHaveProperty('wantId');
    expect(problems).toEqual([]);
  });
});
