import { assessOnSilence, GRACE_MS, Grounds, Standing } from './assess';
import { episodeOf } from './reconcile';
import { Condition, Terms } from './terms';
import { resolve } from './when';

const LONDON = 'Europe/London';
const SAID_AT = new Date('2026-06-16T14:00:00Z');
const BEFORE = new Date('2026-06-16T15:00:00Z');
const AFTER = new Date('2026-06-16T21:00:00Z');
const MUCH_LATER = new Date('2026-06-20T08:00:00Z');

function condition(
  id: string,
  what: string,
  time: string | null,
  kind: Condition['kind'] = 'observable',
): Condition {
  if (!time) return { id, kind, what, when: { kind: 'open' } };

  const intent = {
    phrase: time,
    zone: LONDON,
    zoneBasis: 'explicit' as const,
    what: { kind: 'at' as const, time },
  };
  const got = resolve(intent, SAID_AT);
  if (!got.ok) throw new Error('fixture did not resolve');

  return {
    id,
    kind,
    what,
    when: {
      kind: 'window',
      intent,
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
}

function vague(id: string, what: string): Condition {
  return {
    id,
    kind: 'observable',
    what,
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
  };
}

const terms = (conditions: Condition[]): Terms => ({
  version: 1,
  action: 'cook dinner and send a picture',
  responsibleActor: 'user',
  conditions,
});

const nothing: Standing = {
  met: new Set(),
  failed: new Set(),
  judged: new Set(),
};
const standing = (over: Partial<Standing>): Standing => ({
  ...nothing,
  ...over,
});

const settled: Grounds = { readerCaughtUp: true, historyIsReadable: true };
const grounds = (over: Partial<Grounds>): Grounds => ({ ...settled, ...over });

describe('work she would have seen', () => {
  const photo = () => terms([condition('photo', 'sending a picture', '21:00')]);

  it('is not judged while the window is still open', () => {
    expect(assessOnSilence(photo(), nothing, BEFORE, settled).events).toEqual(
      [],
    );
  });

  it('is assessed as failed once the window closes with nothing in it', () => {
    const got = assessOnSilence(photo(), nothing, AFTER, settled);

    expect(got.failed).toEqual(['photo']);
    expect(got.events).toHaveLength(1);
    expect(got.events[0]).toMatchObject({
      kind: 'assessed',
      payload: { of: 'assessment', conditionId: 'photo', outcome: 'failed' },
    });
  });

  it('is stamped at the closing, not at the moment it was noticed', () => {
    const [event] = assessOnSilence(
      photo(),
      nothing,
      MUCH_LATER,
      settled,
    ).events;
    const [only] = photo().conditions;
    if (only.when.kind !== 'window') throw new Error('fixture');

    expect(event.occurredAt.toISOString()).toBe(only.when.window.closesAt);
  });

  it('is keyed to the episode', () => {
    const [event] = assessOnSilence(photo(), nothing, AFTER, settled).events;
    expect(event.dedupeKey).toBe(episodeOf(photo().conditions[0]));
  });

  it('says what was established rather than what somebody did', () => {
    const [event] = assessOnSilence(photo(), nothing, AFTER, settled).events;

    expect(event.description).toContain('nothing that would have shown it');
    expect(event.description).not.toMatch(/they (did not|didn't)/i);
  });
});

describe('work she can only be told about', () => {
  const dinner = () =>
    terms([condition('dinner', 'making dinner', '19:30', 'reported')]);

  it('is never assessed on silence, however long ago the window closed', () => {
    expect(assessOnSilence(dinner(), nothing, AFTER, settled).events).toEqual(
      [],
    );
    expect(
      assessOnSilence(dinner(), nothing, MUCH_LATER, settled).events,
    ).toEqual([]);
  });

  it('leaves nothing for the fold to apply', () => {
    expect(
      assessOnSilence(dinner(), nothing, MUCH_LATER, settled).failed,
    ).toEqual([]);
  });
});

describe('what it refuses to judge', () => {
  it('never judges an untimed condition, which cannot be overdue', () => {
    const open = terms([condition('tidy', 'tidying up', null)]);
    expect(assessOnSilence(open, nothing, MUCH_LATER, settled).events).toEqual(
      [],
    );
  });

  it('never judges a condition whose time could not be resolved', () => {
    const unclear = terms([vague('sometime', 'getting it done')]);
    expect(
      assessOnSilence(unclear, nothing, MUCH_LATER, settled).events,
    ).toEqual([]);
  });

  it('does not re-judge a condition evidence has already settled', () => {
    const got = assessOnSilence(
      terms([condition('photo', 'sending a picture', '21:00')]),
      standing({ met: new Set(['photo']) }),
      AFTER,
      settled,
    );
    expect(got.events).toEqual([]);
  });

  it('does not repeat a judgement it has already made', () => {
    const got = assessOnSilence(
      terms([condition('photo', 'sending a picture', '21:00')]),
      standing({ failed: new Set(['photo']) }),
      AFTER,
      settled,
    );
    expect(got.events).toEqual([]);
  });
});

describe('a mixed undertaking', () => {
  it('judges only the half she would have seen', () => {
    const got = assessOnSilence(
      terms([
        condition('dinner', 'making dinner', '19:30', 'reported'),
        condition('photo', 'sending a picture of it', '21:00'),
      ]),
      nothing,
      MUCH_LATER,
      settled,
    );

    expect(got.failed).toEqual(['photo']);
    expect(got.events).toHaveLength(1);
  });

  it('judges every observable half that closed', () => {
    const got = assessOnSilence(
      terms([
        condition('photo', 'sending a picture', '19:30'),
        condition('text', 'texting when home', '21:00'),
      ]),
      nothing,
      MUCH_LATER,
      settled,
    );

    expect(got.failed).toEqual(['photo', 'text']);
  });

  it('leaves an open half alone while judging a closed one', () => {
    const got = assessOnSilence(
      terms([
        condition('photo', 'sending a picture', '19:30'),
        condition('later', 'the other thing', null),
      ]),
      nothing,
      AFTER,
      settled,
    );

    expect(got.failed).toEqual(['photo']);
  });
});

describe('what has to be true before silence means anything', () => {
  const photo = () => terms([condition('photo', 'sending a picture', '21:00')]);

  it('will not judge while the reader is behind', () => {
    const got = assessOnSilence(
      photo(),
      nothing,
      MUCH_LATER,
      grounds({ readerCaughtUp: false }),
    );

    expect(got.events).toEqual([]);
    expect(got.failed).toEqual([]);

    expect(got.waitingOn).toEqual(['photo']);
  });

  it('will not judge on a history it could not read', () => {
    const got = assessOnSilence(
      photo(),
      nothing,
      MUCH_LATER,
      grounds({ historyIsReadable: false }),
    );

    expect(got.events).toEqual([]);
    expect(got.waitingOn).toEqual(['photo']);
  });

  it('waits out a grace period after the closing', () => {
    const [only] = photo().conditions;
    if (only.when.kind !== 'window') throw new Error('fixture');
    const justClosed = new Date(
      Date.parse(only.when.window.closesAt) + GRACE_MS / 2,
    );

    const got = assessOnSilence(photo(), nothing, justClosed, settled);

    expect(got.events).toEqual([]);
    expect(got.waitingOn).toEqual(['photo']);
  });

  it('judges it once the grace period is out', () => {
    const [only] = photo().conditions;
    if (only.when.kind !== 'window') throw new Error('fixture');
    const after = new Date(
      Date.parse(only.when.window.closesAt) + GRACE_MS + 1000,
    );

    const got = assessOnSilence(photo(), nothing, after, settled);

    expect(got.failed).toEqual(['photo']);
    expect(got.waitingOn).toEqual([]);
  });

  it('stamps the verdict at the closing, not at the end of the grace', () => {
    const [only] = photo().conditions;
    if (only.when.kind !== 'window') throw new Error('fixture');

    const [event] = assessOnSilence(
      photo(),
      nothing,
      MUCH_LATER,
      settled,
    ).events;

    expect(event.occurredAt.toISOString()).toBe(only.when.window.closesAt);
  });

  it('does not remake a judgement that was withdrawn', () => {
    const got = assessOnSilence(
      photo(),
      standing({ judged: new Set([episodeOf(photo().conditions[0])]) }),
      MUCH_LATER,
      settled,
    );

    expect(got.events).toEqual([]);

    expect(got.waitingOn).toEqual([]);
  });

  it('reports nothing waiting for work it could never judge', () => {
    const got = assessOnSilence(
      terms([condition('dinner', 'making dinner', '19:30', 'reported')]),
      nothing,
      MUCH_LATER,
      grounds({ readerCaughtUp: false }),
    );

    expect(got.waitingOn).toEqual([]);
  });

  it('records the footing it judged against', () => {
    const [event] = assessOnSilence(photo(), nothing, MUCH_LATER, {
      ...settled,
      footing: 'committed',
    }).events;

    expect(event.payload).toMatchObject({
      footing: 'committed',

      attribution: 'unknown',
    });
  });

  it('records which occasion it judged', () => {
    const [event] = assessOnSilence(
      photo(),
      nothing,
      MUCH_LATER,
      settled,
    ).events;

    expect(event.payload).toMatchObject({
      episode: episodeOf(photo().conditions[0]),
    });
  });
});
