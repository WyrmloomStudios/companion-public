import { commit, currentAt, emptyLife, Life, LifeFact } from './life';
import {
  renderCurrentLife,
  renderStandingClaims,
  toRetirements,
  resolveChange,
  toProposedChange,
} from './life.propose';

const AT = new Date('2026-05-14T09:00:00Z');

function lifeWith(details: string[]): Life {
  const start = commit(emptyLife(), {
    id: 'seed',
    at: new Date('2026-01-01T00:00:00Z'),
    reason: 'seeded',
    source: 'seed',
    sourceId: null,
    dedupeKey: 'seed',
    basedOnVersion: 0,
    ends: [],
    starts: details.map((detail, i) => ({
      kind: i === 0 ? 'job' : 'home',
      subject: i === 0 ? 'employer' : 'home',
      detail,
      startedAt: null,
    })),
  });
  if (!start.ok) throw new Error(start.reason);
  return start.life;
}

const shown = (life: Life): LifeFact[] =>
  currentAt(life, new Date('2026-05-01T00:00:00Z'));

describe('reading a proposed change', () => {
  it('takes a change that starts something', () => {
    const p = toProposedChange(
      {
        reason: 'You took the studio job.',
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You work at a studio in Van Nuys.',
          },
        ],
      },
      2,
    );

    expect(p?.starts).toHaveLength(1);
    expect(p?.ends).toHaveLength(0);
  });

  it('takes a change that ends something by pointing at it', () => {
    const p = toProposedChange(
      {
        reason: 'You handed your notice in.',
        ends: [{ index: 1, reason: 'ended' }],
      },
      2,
    );

    expect(p?.ends).toEqual([{ index: 1, reason: 'ended' }]);
  });

  it('drops a reference to a line it was never shown', () => {
    const p = toProposedChange(
      {
        reason: 'Something ended.',
        ends: [
          { index: 9, reason: 'ended' },
          { index: 1, reason: 'ended' },
        ],
      },
      2,
    );

    expect(p?.ends).toEqual([{ index: 1, reason: 'ended' }]);
  });

  it('refuses an index of zero, because the list is 1-based', () => {
    expect(
      toProposedChange(
        { reason: 'x', ends: [{ index: 0, reason: 'ended' }] },
        2,
      ),
    ).toBeNull();
  });

  it('refuses an end reason it does not recognise', () => {
    expect(
      toProposedChange(
        { reason: 'x', ends: [{ index: 1, reason: 'finished' }] },
        2,
      ),
    ).toBeNull();
  });

  it('collapses two references to the same line', () => {
    const p = toProposedChange(
      {
        reason: 'x',
        ends: [
          { index: 1, reason: 'ended' },
          { index: 1, reason: 'corrected' },
        ],
      },
      2,
    );

    expect(p?.ends).toHaveLength(1);
  });

  it('refuses a change that changes nothing', () => {
    expect(toProposedChange({ reason: 'She thought about it.' }, 2)).toBeNull();
    expect(
      toProposedChange({ reason: 'x', starts: [], ends: [] }, 2),
    ).toBeNull();
  });

  it('refuses one with no reason, because the record is the point', () => {
    expect(
      toProposedChange(
        { starts: [{ kind: 'job', subject: 'a', detail: 'b' }] },
        2,
      ),
    ).toBeNull();
  });

  it('drops a started fact that is missing a part of itself', () => {
    const p = toProposedChange(
      {
        reason: 'x',
        starts: [
          { kind: 'job', subject: 'employer' },
          { kind: 'job', subject: 'employer', detail: 'You work at a studio.' },
        ],
      },
      2,
    );

    expect(p?.starts).toHaveLength(1);
  });

  it('will not let one change rewrite her whole life', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      kind: 'job',
      subject: 'employer',
      detail: `Job ${i}.`,
    }));

    expect(
      toProposedChange({ reason: 'x', starts: many }, 2)?.starts,
    ).toHaveLength(4);
  });

  it('ignores a date the model tried to set', () => {
    const p = toProposedChange(
      {
        reason: 'x',
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You work at a studio.',
            startedAt: '1997-03-02T00:00:00Z',
          },
        ],
      },
      2,
    );

    expect(p?.starts[0].startedAt).toBeNull();
  });

  it('survives the shapes a model actually gets wrong', () => {
    for (const bad of [
      null,
      undefined,
      'a string',
      42,
      [],
      { reason: 'x', ends: 'not an array', starts: 'nor this' },
      { reason: 'x', ends: [null, 7], starts: [null, 'text'] },
      { reason: '', starts: [{ kind: 'job', subject: 'a', detail: 'b' }] },
    ]) {
      expect(() => toProposedChange(bad, 2)).not.toThrow();
    }
  });
});

describe('attaching a proposal to the life it was reasoning about', () => {
  it('turns an index into the fact it pointed at', () => {
    const life = lifeWith([
      'You work nights at a gym in Van Nuys.',
      'You rent a one-bed off Sherman Way.',
    ]);
    const facts = shown(life);

    const proposal = toProposedChange(
      {
        reason: 'You handed your notice in and took the studio job.',
        ends: [{ index: 1, reason: 'ended' }],
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You work at a studio in Van Nuys.',
          },
        ],
      },
      facts.length,
    )!;

    const change = resolveChange(proposal, facts, {
      id: 'chg_x',
      at: AT,
      source: 'arc',
      sourceId: 'arc_1',
      dedupeKey: 'arc_1:hired',
      basedOnVersion: life.version,
    });

    expect(change.ends).toEqual([{ factId: facts[0].id, reason: 'ended' }]);

    expect(change.starts[0].startedAt).toEqual(AT);

    const after = commit(life, change);
    expect(after.ok).toBe(true);
    if (!after.ok) return;

    const now = currentAt(after.life, new Date('2026-06-01T00:00:00Z'));
    expect(now.map((f) => f.detail)).toEqual([
      'You rent a one-bed off Sherman Way.',
      'You work at a studio in Van Nuys.',
    ]);
  });

  it('numbers the list the same way the resolver reads it', () => {
    const life = lifeWith(['First fact.', 'Second fact.', 'Third fact.']);
    const facts = shown(life);
    const rendered = renderCurrentLife(facts);

    expect(rendered).toContain('1. [job] First fact.');
    expect(rendered).toContain('2. [home] Second fact.');
    expect(rendered).toContain('3. [home] Third fact.');

    const proposal = toProposedChange(
      { reason: 'x', ends: [{ index: 2, reason: 'ended' }] },
      facts.length,
    )!;
    const change = resolveChange(proposal, facts, {
      id: 'c',
      at: AT,
      source: 'arc',
      sourceId: null,
      dedupeKey: 'k',
      basedOnVersion: life.version,
    });

    expect(change.ends[0].factId).toBe(facts[1].id);
  });

  it('says so plainly when there is nothing to show yet', () => {
    expect(renderCurrentLife([])).toContain('nothing recorded yet');
  });
});

describe('which statements a change makes history', () => {
  it('reads the lines a change retires', () => {
    expect(toRetirements({ retires: [1, 3] }, 4)).toEqual([1, 3]);
  });

  it('takes a bare array too, because models send one', () => {
    expect(toRetirements([1, 3], 4)).toEqual([1, 3]);
  });

  it('retires nothing by default, which is the usual answer', () => {
    expect(toRetirements({}, 4)).toEqual([]);
    expect(toRetirements({ retires: [] }, 4)).toEqual([]);
  });

  it('drops a line it was never shown', () => {
    expect(toRetirements({ retires: [9, 2] }, 3)).toEqual([2]);
  });

  it('ignores retirements when it was shown no claims at all', () => {
    expect(toRetirements({ retires: [1] }, 0)).toEqual([]);
  });

  it('survives the shapes a model gets wrong', () => {
    for (const bad of [
      null,
      undefined,
      'all of them',
      42,
      { retires: 'all of them' },
      { retires: [null, 'two', 1.5, 0, -1] },
    ]) {
      expect(toRetirements(bad, 3)).toEqual([]);
    }
  });

  it('collapses a line named twice', () => {
    expect(toRetirements({ retires: [2, 2, 2] }, 3)).toEqual([2]);
  });

  it('numbers the claims the way the caller maps them back', () => {
    const rendered = renderStandingClaims([
      { claim: 'You train people at a gym.' },
      { claim: 'You met your closest friend there.' },
    ]);

    expect(rendered).toContain('1. You train people at a gym.');
    expect(rendered).toContain('2. You met your closest friend there.');
    expect(renderStandingClaims([])).toContain('nothing yet');
  });
});
describe('the voice a life fact is written in', () => {
  const withDetail = (detail: string) =>
    toProposedChange(
      { reason: 'x', starts: [{ kind: 'job', subject: 'employer', detail }] },
      2,
    );

  it('takes a fact addressed to her', () => {
    expect(
      withDetail('You coach at a private studio in Santa Monica.')?.starts,
    ).toHaveLength(1);
  });

  it('refuses one the model wrote about itself', () => {
    for (const detail of [
      "I've taken a position at a private studio.",
      'I am coaching at a studio now.',
      'My new studio opens on the first.',
      'The studio offered it to me.',
    ]) {
      expect(withDetail(detail)).toBeNull();
    }
  });

  it('leaves third person alone, because it can be about somebody else', () => {
    expect(
      withDetail('Your sister Rae moved to Denver and she loves it.')?.starts,
    ).toHaveLength(1);
  });

  it('does not fire on words that merely contain a pronoun', () => {
    for (const detail of [
      'You took some time off over the summer.',
      'You are training a client called Mimi.',
      'Your gym is on Mission Street.',
      'You have a myth about never missing a Monday.',
    ]) {
      expect(withDetail(detail)?.starts).toHaveLength(1);
    }
  });
});
