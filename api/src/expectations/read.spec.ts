import {
  ReadingContext,
  UNSOLICITED_CEILING,
  capWeight,
  readProposal,
  termsFrom,
} from './read';
import { areTerms } from './terms';

const LONDON = 'Europe/London';
const SAID_AT = new Date('2026-06-16T14:00:00Z');

const TODAY = '2026-06-16';

const SAID = [
  'Make dinner tonight at 7:30 and send me a picture',
  'half seven, 7:30 your time, 19:30 UTC, 19:30 my time',
  'then, in an hour, in a bit, after that',
  'before the weekend, by Tuesday',
].join('. ');

const context = (
  speaker: 'user' | 'companion',
  said: string = SAID,
): ReadingContext => ({
  speaker,
  said,
  assumedZone: { user: LONDON, companion: LONDON },
});

const dinnerAndPhoto = {
  action: 'cook dinner and send a picture',
  responsibleActor: 'user',
  basis: 'requested',
  weight: 0.4,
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
    {
      id: 'photo',
      kind: 'observable',
      what: 'a picture of it arrives',

      time: null,
    },
  ],
};

describe('who proposed it', () => {
  it('takes the proposer from the speaker and ignores the reply', () => {
    const { proposal } = readProposal(
      { ...dinnerAndPhoto, proposedBy: 'user' },
      context('companion'),
    );
    expect(proposal?.proposedBy).toBe('companion');
  });

  it('and the other way round', () => {
    const { proposal } = readProposal(
      { ...dinnerAndPhoto, proposedBy: 'companion' },
      context('user'),
    );
    expect(proposal?.proposedBy).toBe('user');
  });
});

describe('what footing it rests on', () => {
  it.each(['committed', 'intended'] as const)(
    'downgrades %s claimed for somebody who did not speak',
    (basis) => {
      const { proposal, problems } = readProposal(
        { ...dinnerAndPhoto, basis },
        context('companion'),
      );
      expect(proposal?.basis).toBe('requested');
      expect(problems).toHaveLength(1);
    },
  );

  it('allows committed when the actor undertakes it themselves', () => {
    const { proposal, problems } = readProposal(
      {
        action: 'send a picture tomorrow',
        responsibleActor: 'companion',
        basis: 'committed',
        conditions: [
          { id: 'photo', kind: 'observable', what: 'a picture', time: null },
        ],
      },
      context('companion'),
    );
    expect(proposal?.basis).toBe('committed');
    expect(problems).toEqual([]);
  });

  it('treats a missing basis as merely requested', () => {
    const noBasis: Record<string, unknown> = { ...dinnerAndPhoto };
    delete noBasis.basis;

    const { proposal } = readProposal(noBasis, context('companion'));
    expect(proposal?.basis).toBe('requested');
  });

  it('treats an unrecognised basis as merely requested', () => {
    const { proposal } = readProposal(
      { ...dinnerAndPhoto, basis: 'absolutely promised' },
      context('companion'),
    );
    expect(proposal?.basis).toBe('requested');
  });
});

describe('whether the quoted words were really said', () => {
  const timed = (phrase: string) => ({
    ...dinnerAndPhoto,
    conditions: [
      {
        id: 'dinner',
        kind: 'reported',
        what: 'dinner is cooked',
        time: {
          phrase,
          namedZone: null,
          what: { kind: 'at', date: TODAY, time: '19:30' },
        },
      },
    ],
  });

  it('accepts a phrase that is in the message', () => {
    const { proposal } = readProposal(
      timed('tonight at 7:30'),
      context('companion', 'Make dinner tonight at 7:30 please'),
    );
    expect(proposal).not.toBeNull();
  });

  it('is indifferent to case and spacing', () => {
    const { proposal } = readProposal(
      timed('Tonight   At 7:30'),
      context('companion', 'make dinner tonight at 7:30'),
    );
    expect(proposal).not.toBeNull();
  });

  it('refuses a phrase that is not in the message at all', () => {
    const { proposal, problems } = readProposal(
      timed('tonight at 7:30'),
      context('companion', 'what are you up to later'),
    );
    expect(proposal).toBeNull();
    expect(problems).toEqual([
      'condition 0: the quoted words are not in the message',
    ]);
  });

  it('refuses a paraphrase', () => {
    const { proposal } = readProposal(
      timed('at half past seven this evening'),
      context('companion', 'make dinner tonight at 7:30'),
    );
    expect(proposal).toBeNull();
  });
});

describe('no condition inherits another condition deadline', () => {
  it('leaves the photo with no time of its own', () => {
    const { proposal } = readProposal(dinnerAndPhoto, context('companion'));
    expect(proposal?.conditions.map((c) => [c.id, c.time !== null])).toEqual([
      ['dinner', true],
      ['photo', false],
    ]);
  });

  it('and that survives into the stored terms as open, not as 19:30', () => {
    const { proposal } = readProposal(dinnerAndPhoto, context('companion'));
    const terms = termsFrom(proposal!, SAID_AT);

    expect(terms.conditions[0].when.kind).toBe('window');
    expect(terms.conditions[1].when.kind).toBe('open');
    expect(areTerms(terms)).toBe(true);
  });

  it('allows two conditions to cite one phrase that covers both', () => {
    const together = {
      action: 'cook dinner and send a picture',
      responsibleActor: 'user',
      basis: 'requested',
      conditions: ['dinner', 'photo'].map((id) => ({
        id,
        kind: id === 'photo' ? 'observable' : 'reported',
        what: id,
        time: {
          phrase: 'by Tuesday',
          namedZone: null,
          what: { kind: 'within', date: '2026-06-23' },
        },
      })),
    };
    const { proposal } = readProposal(together, context('companion'));
    expect(proposal?.conditions.every((c) => c.time !== null)).toBe(true);
  });
});

describe('which zone the words were read in', () => {
  const zoned = (phrase: string, namedZone: string | null) => ({
    ...dinnerAndPhoto,
    conditions: [
      {
        id: 'dinner',
        kind: 'reported',
        what: 'dinner is cooked',
        time: {
          phrase,
          namedZone,
          what: { kind: 'at', date: TODAY, time: '19:30' },
        },
      },
    ],
  });

  it('uses a named zone and records it as explicit', () => {
    const { proposal } = readProposal(
      zoned('7:30 your time', 'America/New_York'),
      context('companion'),
    );
    expect(proposal?.conditions[0].time).toMatchObject({
      zone: 'America/New_York',
      zoneBasis: 'explicit',
    });
  });

  it('falls back to the responsible actor zone and records it as assumed', () => {
    const { proposal } = readProposal(dinnerAndPhoto, context('companion'));
    expect(proposal?.conditions[0].time).toMatchObject({
      zone: LONDON,
      zoneBasis: 'assumed',
    });
  });

  it('refuses to make UTC explicit when the words did not say so', () => {
    const { proposal } = readProposal(
      zoned('19:30 my time', 'UTC'),
      context('companion'),
    );
    expect(proposal?.conditions[0].time).toMatchObject({
      zone: LONDON,
      zoneBasis: 'assumed',
    });
  });

  it('accepts UTC when the words actually name it', () => {
    const { proposal } = readProposal(
      zoned('19:30 UTC', 'UTC'),
      context('companion'),
    );
    expect(proposal?.conditions[0].time).toMatchObject({
      zone: 'UTC',
      zoneBasis: 'explicit',
    });
  });

  it.each([
    'UTC',
    'utc',
    'Etc/UTC',
    'Etc/UCT',
    'GMT',
    'GMT0',
    'Zulu',
    'Universal',
    'Etc/Greenwich',
  ])('treats %s as no zone at all', (namedZone) => {
    const { proposal } = readProposal(
      zoned('19:30 my time', namedZone),
      context('companion'),
    );
    expect(proposal?.conditions[0].time?.zoneBasis).toBe('assumed');
    expect(proposal?.conditions[0].time?.zone).toBe(LONDON);
  });

  it.each(['utc', 'Etc/UCT', 'GMT0'])(
    'but accepts %s when the words name it',
    (namedZone) => {
      const { proposal } = readProposal(
        zoned('19:30 UTC', namedZone),
        context('companion'),
      );
      expect(proposal?.conditions[0].time?.zoneBasis).toBe('explicit');
    },
  );

  it('does not demand the words name a non-UTC zone', () => {
    const { proposal } = readProposal(
      zoned('19:30 my time', 'Asia/Tokyo'),
      context('companion'),
    );
    expect(proposal?.conditions[0].time).toMatchObject({
      zone: 'Asia/Tokyo',
      zoneBasis: 'explicit',
    });
  });

  it('refuses a named zone it cannot resolve', () => {
    const { proposal, problems } = readProposal(
      zoned('half seven', 'Middle/Earth'),
      {
        speaker: 'companion',
        said: SAID,
        assumedZone: { user: '', companion: '' },
      },
    );
    expect(proposal).toBeNull();
    expect(problems).toHaveLength(1);
  });
});

describe('how much it is allowed to matter', () => {
  const demand = (weight: number) => ({
    action: 'write it out a hundred times',
    responsibleActor: 'user',
    basis: 'requested',
    weight,
    conditions: [
      { id: 'lines', kind: 'observable', what: 'an image of it', time: null },
    ],
  });

  it('caps an unsolicited request at the ceiling', () => {
    const { proposal } = readProposal(demand(0.95), context('companion'));
    expect(proposal?.weight).toBe(UNSOLICITED_CEILING);
  });

  it('leaves a modest unsolicited request alone', () => {
    const { proposal } = readProposal(demand(0.1), context('companion'));
    expect(proposal?.weight).toBe(0.1);
  });

  it('does not cap what somebody took on themselves', () => {
    const { proposal } = readProposal(
      { ...demand(0.95), responsibleActor: 'companion', basis: 'committed' },
      context('companion'),
    );
    expect(proposal?.weight).toBe(0.95);
  });

  it('does not cap what the user asked of themselves', () => {
    const { proposal } = readProposal(
      { ...demand(0.95), basis: 'committed' },
      context('user'),
    );
    expect(proposal?.weight).toBe(0.95);
  });

  it.each([
    ['above the range', 4, UNSOLICITED_CEILING],
    ['below the range', -1, 0],
    ['not a number', 'lots', UNSOLICITED_CEILING],
  ])('handles a weight %s', (_why, given, want) => {
    const { proposal } = readProposal(
      { ...demand(0), weight: given },
      context('companion'),
    );
    expect(proposal?.weight).toBe(want);
  });
});

describe('what it reads as nothing at all', () => {
  it.each([
    ['a non-object', 'cook dinner'],
    ['an empty reply', {}],
    ['an explicit null', { expectation: null }],
    ['no action', { responsibleActor: 'user', conditions: [] }],
  ])('%s', (_why, value) => {
    expect(readProposal(value, context('user')).proposal).toBeNull();
  });

  it('says nothing is wrong when there was simply nothing there', () => {
    expect(
      readProposal({ expectation: null }, context('user')).problems,
    ).toEqual([]);
  });
});

describe('what it refuses outright', () => {
  const withConditions = (conditions: unknown[]) => ({
    ...dinnerAndPhoto,
    conditions,
  });

  it('refuses the whole proposal when one condition is unreadable', () => {
    const { proposal, problems } = readProposal(
      withConditions([dinnerAndPhoto.conditions[0], { kind: 'observable' }]),
      context('companion'),
    );
    expect(proposal).toBeNull();
    expect(problems).toHaveLength(1);
  });

  it('refuses two conditions sharing an id', () => {
    const { proposal } = readProposal(
      withConditions([
        dinnerAndPhoto.conditions[0],
        { ...dinnerAndPhoto.conditions[1], id: 'dinner' },
      ]),
      context('companion'),
    );
    expect(proposal).toBeNull();
  });

  it('refuses a condition with no kind', () => {
    const { proposal } = readProposal(
      withConditions([{ id: 'x', what: 'something', time: null }]),
      context('companion'),
    );
    expect(proposal).toBeNull();
  });

  it('refuses a model elaborating into too many conditions', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      id: `c${i}`,
      kind: 'reported',
      what: 'something',
      time: null,
    }));
    expect(
      readProposal(withConditions(many), context('user')).proposal,
    ).toBeNull();
  });

  it('refuses no conditions at all', () => {
    expect(
      readProposal(withConditions([]), context('user')).proposal,
    ).toBeNull();
  });

  const timed = (what: unknown) =>
    withConditions([
      {
        id: 'x',
        kind: 'reported',
        what: 'something',
        time: { phrase: 'then', namedZone: null, what },
      },
    ]);

  it.each([
    ['a time that is not HH:mm', { kind: 'at', date: TODAY, time: '7:30pm' }],
    ['an hour out of range', { kind: 'at', date: TODAY, time: '25:00' }],
    [
      'a date that is not ISO',
      { kind: 'at', time: '19:30', date: '16/06/2026' },
    ],
    [
      'a day that does not exist',
      { kind: 'at', time: '19:30', date: '2026-02-30' },
    ],
    ['a window with no date', { kind: 'within' }],
    [
      'a window with an impossible date',
      { kind: 'within', date: '2026-13-01' },
    ],
    ['a duration of zero', { kind: 'after', minutes: 0 }],
    ['a duration years out', { kind: 'after', minutes: 60 * 24 * 365 * 9 }],
    ['a fractional duration', { kind: 'after', minutes: 1.5 }],
    ['an unknown kind', { kind: 'whenever' }],
    ['no kind', {}],
  ])('refuses %s', (_why, what) => {
    expect(readProposal(timed(what), context('user')).proposal).toBeNull();
  });

  it('refuses a part of the day it cannot read', () => {
    const { proposal, problems } = readProposal(
      timed({ kind: 'within', date: '2026-06-23', part: 'later' }),
      context('user'),
    );
    expect(proposal).toBeNull();
    expect(problems).toEqual(['condition 0: a part of the day it cannot read']);
  });

  it('still allows a window with no part at all', () => {
    const { proposal } = readProposal(
      timed({ kind: 'within', date: '2026-06-23' }),
      context('user'),
    );
    expect(proposal?.conditions[0].time?.what).toEqual({
      kind: 'within',
      date: '2026-06-23',
    });
  });

  it('allows a part it knows', () => {
    const { proposal } = readProposal(
      timed({ kind: 'within', date: '2026-06-23', part: 'evening' }),
      context('user'),
    );
    expect(proposal?.conditions[0].time?.what).toEqual({
      kind: 'within',
      date: '2026-06-23',
      part: 'evening',
    });
  });

  it('refuses a wall-clock time that names no date', () => {
    const { proposal, problems } = readProposal(
      timed({ kind: 'at', time: '19:30' }),
      context('user'),
    );
    expect(proposal).toBeNull();
    expect(problems).toEqual([
      'condition 0: a wall-clock time with no local date',
    ]);
  });

  it('refuses a time that quotes no words', () => {
    const { proposal } = readProposal(
      withConditions([
        {
          id: 'x',
          kind: 'reported',
          what: 'something',
          time: {
            namedZone: null,
            what: { kind: 'at', date: TODAY, time: '19:30' },
          },
        },
      ]),
      context('user'),
    );
    expect(proposal).toBeNull();
  });

  it('accepts an ordinary duration', () => {
    const { proposal } = readProposal(
      timed({ kind: 'after', minutes: 30 }),
      context('user'),
    );
    expect(proposal?.conditions[0].time?.what).toEqual({
      kind: 'after',
      minutes: 30,
    });
  });
});

describe('an id it cannot use', () => {
  it('falls back to a positional id', () => {
    const { proposal } = readProposal(
      {
        ...dinnerAndPhoto,
        conditions: [
          { ...dinnerAndPhoto.conditions[0], id: 'Dinner Tonight!' },
          dinnerAndPhoto.conditions[1],
        ],
      },
      context('companion'),
    );
    expect(proposal?.conditions.map((c) => c.id)).toEqual(['c1', 'photo']);
  });
});

describe('resolving a proposal into terms', () => {
  it('anchors a relative expression to the message, not to now', () => {
    const { proposal } = readProposal(
      {
        action: 'ring back',
        responsibleActor: 'user',
        basis: 'requested',
        conditions: [
          {
            id: 'call',
            kind: 'reported',
            what: 'they ring back',
            time: {
              phrase: 'in an hour',
              namedZone: null,
              what: { kind: 'after', minutes: 60 },
            },
          },
        ],
      },
      context('companion'),
    );
    const terms = termsFrom(proposal!, SAID_AT);
    const when = terms.conditions[0].when;
    if (when.kind !== 'window') throw new Error('expected a window');

    expect(when.anchorAt).toBe(SAID_AT.toISOString());
    expect(Date.parse(when.window.closesAt) - SAID_AT.getTime()).toBe(
      60 * 60 * 1000,
    );
  });

  it('keeps a time it cannot resolve, with the reason', () => {
    const { proposal } = readProposal(
      {
        action: 'send it over',
        responsibleActor: 'user',
        basis: 'requested',
        conditions: [
          {
            id: 'send',
            kind: 'observable',
            what: 'it arrives',
            time: {
              phrase: 'before the weekend',
              namedZone: null,
              what: { kind: 'unclear', why: 'names no day' },
            },
          },
        ],
      },
      context('companion'),
    );
    const terms = termsFrom(proposal!, SAID_AT);
    const when = terms.conditions[0].when;
    if (when.kind !== 'unresolved') throw new Error('expected unresolved');

    expect(when.problem.why).toBe('needs_clarification');
    expect(when.intent.phrase).toBe('before the weekend');
    expect(areTerms(terms)).toBe(true);
  });

  it('produces terms the validator accepts, at the version given', () => {
    const { proposal } = readProposal(dinnerAndPhoto, context('companion'));
    const terms = termsFrom(proposal!, SAID_AT, 3);

    expect(terms.version).toBe(3);
    expect(terms.action).toBe('cook dinner and send a picture');
    expect(terms.responsibleActor).toBe('user');
    expect(areTerms(terms)).toBe(true);
  });

  it('reads a coarse day window as a day, not a secret instant', () => {
    const { proposal } = readProposal(
      {
        action: 'send a picture of it',
        responsibleActor: 'user',
        basis: 'requested',
        conditions: [
          {
            id: 'photo',
            kind: 'observable',
            what: 'a picture arrives',
            time: {
              phrase: 'by Tuesday',
              namedZone: null,
              what: { kind: 'within', date: '2026-06-23' },
            },
          },
        ],
      },
      context('companion'),
    );
    const terms = termsFrom(proposal!, SAID_AT);
    const when = terms.conditions[0].when;
    if (when.kind !== 'window') throw new Error('expected a window');

    expect(when.window.precision).toBe('day');

    expect(when.window.local).toBe('2026-06-23');

    const closes = new Date(Date.parse(when.window.closesAt));
    expect(
      closes.toLocaleString('en-GB', { timeZone: LONDON, hour12: false }),
    ).toBe('23/06/2026, 23:59:59');
    expect(Date.parse(when.window.closesAt) % 1000).toBe(999);
  });
});

describe('capping an unsolicited request', () => {
  it('caps what she asked of them and nobody agreed to', () => {
    expect(capWeight(0.9, 'user', 'companion', 'requested')).toBe(
      UNSOLICITED_CEILING,
    );
  });

  it('caps a tentative intention the same way', () => {
    expect(capWeight(0.9, 'user', 'companion', 'intended')).toBe(
      UNSOLICITED_CEILING,
    );
  });

  it('leaves an agreed undertaking alone', () => {
    expect(capWeight(0.9, 'user', 'companion', 'committed')).toBe(0.9);
  });

  it('leaves her own promise alone', () => {
    expect(capWeight(0.9, 'companion', 'companion', 'committed')).toBe(0.9);
  });

  it('leaves what she asked of herself alone', () => {
    expect(capWeight(0.9, 'companion', 'companion', 'requested')).toBe(0.9);
  });

  it('leaves what they asked of themselves alone', () => {
    expect(capWeight(0.9, 'user', 'user', 'requested')).toBe(0.9);
  });

  it('does not raise anything', () => {
    expect(capWeight(0.05, 'user', 'companion', 'requested')).toBe(0.05);
  });

  it('sits below the ordinary default weight', () => {
    expect(UNSOLICITED_CEILING).toBeLessThan(0.5);
  });
});
