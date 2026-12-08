import { Condition, Terms, areTerms, nextEvaluationFor } from './terms';
import { resolve } from './when';

const LONDON = 'Europe/London';
const SAID_AT = new Date('2026-06-16T14:00:00Z');

function at(id: string, time: string, kind: Condition['kind'] = 'observable') {
  const got = resolve(
    {
      phrase: time,
      zone: LONDON,
      zoneBasis: 'explicit',
      what: { kind: 'at', time },
    },
    SAID_AT,
  );
  if (!got.ok) throw new Error('fixture did not resolve');

  const condition: Condition = {
    id,
    kind,
    what: `something at ${time}`,
    when: {
      kind: 'window',
      intent: {
        phrase: time,
        zone: LONDON,
        zoneBasis: 'explicit',
        what: { kind: 'at', time },
      },
      anchorAt: SAID_AT.toISOString(),
      window: {
        opensAt: got.when.opensAt.toISOString(),
        closesAt: got.when.closesAt.toISOString(),
        precision: got.when.precision,
        zone: got.when.zone,
        zoneBasis: got.when.zoneBasis,
        local: got.when.local,
        phrase: got.when.phrase,
      },
    },
  };
  return condition;
}

const terms = (conditions: Condition[]): Terms => ({
  version: 1,
  action: 'cook dinner and send a picture',
  responsibleActor: 'user',
  conditions,
});

describe('reading terms back out of jsonb', () => {
  it('accepts terms it wrote', () => {
    expect(areTerms(terms([at('dinner', '19:30')]))).toBe(true);
  });

  it.each([
    ['not an object', 'a string'],
    ['no conditions', { ...terms([]), conditions: [] }],
    ['no action', { ...terms([at('a', '19:30')]), action: '  ' }],
    ['version zero', { ...terms([at('a', '19:30')]), version: 0 }],
    [
      'an unknown actor',
      { ...terms([at('a', '19:30')]), responsibleActor: 'somebody' },
    ],
  ])('refuses %s', (_why, value) => {
    expect(areTerms(value)).toBe(false);
  });

  it('refuses duplicate condition ids', () => {
    const both = terms([at('dinner', '19:30'), at('dinner', '20:30')]);
    expect(areTerms(both)).toBe(false);
  });

  it('refuses a window whose ends are the wrong way round', () => {
    const broken = terms([at('dinner', '19:30')]);
    const when = broken.conditions[0].when;
    if (when.kind !== 'window') throw new Error('fixture');
    when.window.closesAt = new Date(
      Date.parse(when.window.opensAt) - 1000,
    ).toISOString();

    expect(areTerms(broken)).toBe(false);
  });

  it('accepts a condition with no time, and one whose time could not be read', () => {
    const open = terms([
      {
        id: 'whenever',
        kind: 'reported',
        what: 'cook',
        when: { kind: 'open' },
      },
    ]);
    expect(areTerms(open)).toBe(true);

    const unreadable = terms([
      {
        id: 'vague',
        kind: 'reported',
        what: 'cook',
        when: {
          kind: 'unresolved',
          intent: {
            phrase: 'before the weekend',
            zone: LONDON,
            zoneBasis: 'assumed',
            what: { kind: 'unclear', why: 'names no day' },
          },
          anchorAt: SAID_AT.toISOString(),
          problem: { why: 'needs_clarification', detail: 'names no day' },
        },
      },
    ]);
    expect(areTerms(unreadable)).toBe(true);
  });
});

describe('when to look at it again', () => {
  it('takes the earliest closing still ahead, not the last', () => {
    const compound = terms([at('dinner', '19:30'), at('photo', '21:00')]);
    const next = nextEvaluationFor(compound, SAID_AT);

    const closesAt = (
      compound.conditions[0].when as { window: { closesAt: string } }
    ).window.closesAt;
    expect(next?.getTime()).toBe(Date.parse(closesAt) + 1);
  });

  it('skips a closing that has already passed', () => {
    const compound = terms([at('dinner', '19:30'), at('photo', '21:00')]);

    const next = nextEvaluationFor(compound, new Date('2026-06-16T19:00:00Z'));

    const closesAt = (
      compound.conditions[1].when as { window: { closesAt: string } }
    ).window.closesAt;
    expect(next?.getTime()).toBe(Date.parse(closesAt) + 1);
  });

  it('is null when every closing has passed', () => {
    const compound = terms([at('dinner', '19:30')]);
    expect(nextEvaluationFor(compound, new Date('2026-06-17T00:00:00Z'))).toBe(
      null,
    );
  });

  it('is null when no condition has a time at all', () => {
    const open = terms([
      {
        id: 'whenever',
        kind: 'reported',
        what: 'cook',
        when: { kind: 'open' },
      },
    ]);
    expect(nextEvaluationFor(open, SAID_AT)).toBe(null);
  });
});

describe('the validation gaps a reviewer reproduced', () => {
  const base = () => terms([at('dinner', '19:30')]);

  it('refuses a window missing its precision', () => {
    const broken = base();
    const when = broken.conditions[0].when;
    if (when.kind !== 'window') throw new Error('fixture');
    delete (when.window as { precision?: unknown }).precision;

    expect(areTerms(broken)).toBe(false);
  });

  it('refuses a window missing the intent that produced it', () => {
    const broken = base();
    delete (broken.conditions[0].when as { intent?: unknown }).intent;
    expect(areTerms(broken)).toBe(false);
  });

  it('refuses a window missing its anchor', () => {
    const broken = base();
    delete (broken.conditions[0].when as { anchorAt?: unknown }).anchorAt;
    expect(areTerms(broken)).toBe(false);
  });

  it('refuses an unresolved time with no intent, anchor or problem', () => {
    const bare = terms([
      {
        id: 'vague',
        kind: 'reported',
        what: 'cook',
        when: { kind: 'unresolved' } as never,
      },
    ]);
    expect(areTerms(bare)).toBe(false);
  });

  it('refuses an unresolved time whose problem code it does not know', () => {
    const odd = terms([
      {
        id: 'vague',
        kind: 'reported',
        what: 'cook',
        when: {
          kind: 'unresolved',
          intent: {
            phrase: 'sometime',
            zone: LONDON,
            zoneBasis: 'assumed',
            what: { kind: 'unclear', why: 'no' },
          },
          anchorAt: SAID_AT.toISOString(),
          problem: { why: 'the vibes were off', detail: '' },
        } as never,
      },
    ]);
    expect(areTerms(odd)).toBe(false);
  });

  it('refuses a fractional version', () => {
    expect(areTerms({ ...base(), version: 1.5 })).toBe(false);
  });

  it('refuses an unknown time kind', () => {
    const odd = terms([
      {
        id: 'x',
        kind: 'reported',
        what: 'cook',
        when: { kind: 'eventually' } as never,
      },
    ]);
    expect(areTerms(odd)).toBe(false);
  });
});
