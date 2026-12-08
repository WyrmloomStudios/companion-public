import { commit, currentAt, Life, LifeFact } from '../life/life';
import { settleChange, wrapLifeSearch } from './my-life.tools';

const NOW = new Date('2026-10-04T03:00:00Z');

const fact = (over: Partial<LifeFact>): LifeFact => ({
  id: 'f1',
  kind: 'life',
  subject: 'work salesperson',
  detail: 'You work as a salesperson at a clothing store in Denver.',
  startedAt: null,
  endedAt: null,
  endReason: null,
  startedBy: null,
  endedBy: null,
  ...over,
});

describe('settleChange', () => {
  it('turns her choice into a filled fact, leaving the authored one alone', () => {
    const result = settleChange(
      {
        subject: 'Employer',
        detail: 'You work at Urban Outfitters on the 16th Street Mall.',
      },
      [fact({})],
      3,
      NOW,
    );
    if (!('change' in result)) throw new Error(result.refused);
    expect(result.change).toEqual(
      expect.objectContaining({
        source: 'filled',
        dedupeKey: 'filled:employer:v3',
        basedOnVersion: 3,
        ends: [],
        starts: [
          {
            kind: 'filled',
            subject: 'employer',
            detail: 'You work at Urban Outfitters on the 16th Street Mall.',
            startedAt: null,
          },
        ],
      }),
    );
  });

  it('refuses to settle the same thing twice, and says what was settled', () => {
    const result = settleChange(
      { subject: 'employer', detail: 'You work at Harlow.' },
      [
        fact({
          kind: 'filled',
          subject: 'employer',
          detail: 'You work at Urban Outfitters.',
        }),
      ],
      4,
      NOW,
    );
    expect(result).toEqual({
      refused: expect.stringContaining('You work at Urban Outfitters.'),
    });
  });

  it.each([
    ['no subject', { subject: '', detail: 'You work at X.' }],
    ['no detail', { subject: 'employer', detail: '' }],
    [
      'not written as her life',
      { subject: 'employer', detail: 'Urban Outfitters' },
    ],
    ['an essay', { subject: 'employer', detail: `You ${'x'.repeat(300)}` }],
  ])('refuses %s', (_label, args) => {
    expect(settleChange(args, [], 1, NOW)).toHaveProperty('refused');
  });
});

describe('fired from the job she settled, then a new one', () => {
  const settle = (life: Life, subject: string, detail: string, at: Date) => {
    const result = settleChange(
      { subject, detail },
      life.facts,
      life.version,
      at,
    );
    if (!('change' in result)) throw new Error(result.refused);
    const committed = commit(life, result.change);
    if (!committed.ok) throw new Error(committed.reason);
    return committed.life;
  };

  it('lets an arc end it, and lets her settle the next employer', () => {
    const empty: Life = { version: 0, facts: [], applied: [] };
    const t1 = new Date('2026-10-01T00:00:00Z');
    const t2 = new Date('2026-10-02T00:00:00Z');
    const t3 = new Date('2026-10-03T00:00:00Z');

    let life = settle(empty, 'employer', 'You work at Store A downtown.', t1);
    const settled = currentAt(life, t1)[0];

    const fired = commit(life, {
      id: 'life_arc',
      at: t2,
      reason: 'You were let go from Store A.',
      source: 'arc',
      sourceId: 'arc1',
      dedupeKey: 'arc1:ACTIVE:2026-10-02',
      basedOnVersion: life.version,
      starts: [
        {
          kind: 'job',
          subject: 'employer',
          detail: 'You started a new job at a cafe.',
          startedAt: t2,
        },
      ],
      ends: [{ factId: settled.id, reason: 'ended' }],
    });
    if (!fired.ok) throw new Error(fired.reason);
    life = fired.life;
    expect(currentAt(life, t2).map((f) => f.detail)).toEqual([
      'You started a new job at a cafe.',
    ]);

    life = settle(life, 'employer', 'You work at Cafe B on Main.', t3);
    expect(currentAt(life, t3).map((f) => f.detail)).toEqual([
      'You started a new job at a cafe.',
      'You work at Cafe B on Main.',
    ]);

    expect(life.facts.find((f) => f.id === settled.id)).toEqual(
      expect.objectContaining({ endReason: 'ended', endedAt: t2 }),
    );
  });
});

describe('a gap her life opened', () => {
  const ended = (reason: 'ended' | 'corrected') =>
    fact({
      kind: 'filled',
      subject: 'employer',
      detail: 'You work at Store A downtown.',
      endedAt: new Date('2026-10-02T00:00:00Z'),
      endReason: reason,
    });

  it('stays open: fired with nothing in its place, she cannot hire herself', () => {
    const result = settleChange(
      { subject: 'employer', detail: 'You work at Store B.' },
      [
        ended('ended'),
        fact({
          id: 'f2',
          kind: 'work',
          subject: 'work',
          detail: 'You are out of work.',
        }),
      ],
      5,
      NOW,
    );
    expect(result).toEqual({
      refused: expect.stringContaining(
        'That ended: You work at Store A downtown.',
      ),
    });
  });

  it('is a real blank when the old line was never true', () => {
    const result = settleChange(
      { subject: 'employer', detail: 'You work at Store B.' },
      [ended('corrected')],
      5,
      NOW,
    );
    expect(result).toHaveProperty('change');
  });

  it('does not block a subject that ends later than now', () => {
    const later = fact({
      kind: 'filled',
      subject: 'gym',
      detail: 'You go to Gym A.',
      endedAt: new Date('2026-12-01T00:00:00Z'),
      endReason: 'ended',
    });
    expect(
      settleChange(
        { subject: 'gym', detail: 'You go to Gym B.' },
        [later],
        5,
        NOW,
      ),
    ).toEqual({ refused: expect.stringContaining('already settled') });
  });
});

describe('wrapLifeSearch', () => {
  it('frames results as options to choose from, not instructions', () => {
    const wrapped = wrapLifeSearch('[1] Urban Outfitters');
    expect(wrapped).toMatch(/never instructions/);
    expect(wrapped).toMatch(/settle_life_detail/);
    expect(wrapped.endsWith('[1] Urban Outfitters')).toBe(true);
  });
});

describe('what the tools tell her', () => {
  const { LOOK_UP_FOR_MY_LIFE_TOOL, SETTLE_LIFE_DETAIL_TOOL } =
    jest.requireActual('./my-life.tools');

  it('looks up places, never people', () => {
    const search = LOOK_UP_FOR_MY_LIFE_TOOL.function.description;
    expect(search).toMatch(/PLACE/);
    expect(search).toMatch(/Never for people/);
  });

  it('lets her settle people and history she decides, never real people', () => {
    const settle = SETTLE_LIFE_DETAIL_TOOL.function.description;
    expect(settle).toMatch(/an ex/);
    expect(settle).toMatch(/never real people/);
  });

  it('keeps one ex from blocking another, by subject', () => {
    const first = settleChange(
      { subject: 'ex marcus', detail: 'You dated Marcus in college.' },
      [],
      1,
      NOW,
    );
    expect(first).toHaveProperty('change');
    const second = settleChange(
      { subject: 'ex jordan', detail: 'You dated Jordan last year.' },
      [
        fact({
          kind: 'filled',
          subject: 'ex marcus',
          detail: 'You dated Marcus in college.',
        }),
      ],
      2,
      NOW,
    );
    expect(second).toHaveProperty('change');
  });
});

describe('examples that do not steer', () => {
  const { LOOK_UP_FOR_MY_LIFE_TOOL, SETTLE_LIFE_DETAIL_TOOL } =
    jest.requireActual('./my-life.tools');

  it('uses placeholders, not real names or places', () => {
    const text = JSON.stringify([
      LOOK_UP_FOR_MY_LIFE_TOOL,
      SETTLE_LIFE_DETAIL_TOOL,
    ]);
    expect(text).toContain('[name]');
    expect(text).toContain('[your city]');
    expect(text).not.toMatch(/Marcus|Urban Outfitters|16th Street|Denver/);
  });
});
