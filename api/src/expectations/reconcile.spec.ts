import { LAPSE_AFTER_MS, Observed, reconcile } from './reconcile';
import { Condition, Terms } from './terms';
import { resolve } from './when';

const LONDON = 'Europe/London';
const SAID_AT = new Date('2026-06-16T14:00:00Z');

const BEFORE = new Date('2026-06-16T15:00:00Z');
const AFTER = new Date('2026-06-16T21:00:00Z');
const NEXT_MORNING = new Date('2026-06-17T08:00:00Z');

function condition(
  id: string,
  what: string,
  time: string | null,
  kind: Condition['kind'] = 'observable',
  zone = LONDON,
  zoneBasis: 'explicit' | 'assumed' = 'explicit',
): Condition {
  if (!time) return { id, kind, what, when: { kind: 'open' } };

  const intent = {
    phrase: time,
    zone,
    zoneBasis,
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
    kind: 'reported',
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

const terms = (conditions: Condition[], version = 1): Terms => ({
  version,
  action: 'cook dinner and send a picture',
  responsibleActor: 'user',
  conditions,
});

const nothing: Observed = {
  met: new Set(),
  failed: new Set(),
  recorded: new Set(),
  followedUp: new Set(),
  judged: new Set(),
};

const seen = (over: Partial<Observed>): Observed => ({ ...nothing, ...over });

const DINNER = () =>
  terms([
    condition('dinner', 'making dinner', '19:30', 'reported'),
    condition('photo', 'sending a picture of it', '21:00'),
  ]);

const episode = (t: Terms, id: string) => {
  const c = t.conditions.find((x) => x.id === id);
  if (!c || c.when.kind !== 'window') throw new Error('no window');
  return `${id}@${c.when.window.closesAt}`;
};

describe('nothing has happened yet', () => {
  it('stays pending and wakes just after the first closing', () => {
    const got = reconcile(DINNER(), nothing, BEFORE);

    expect(got.resolution).toBe('pending');
    expect(got.record).toEqual([]);
    expect(got.candidates).toEqual([]);

    expect(got.nextEvaluationAt?.toISOString()).toBe(
      '2026-06-16T18:30:00.001Z',
    );
  });

  it('reports each condition as still inside its window', () => {
    const got = reconcile(DINNER(), nothing, BEFORE);
    expect(got.conditions.map((c) => [c.timing, c.outcome])).toEqual([
      ['open', 'unknown'],
      ['open', 'unknown'],
    ]);
  });
});

describe('evidence', () => {
  it('accepts evidence that arrives early', () => {
    const got = reconcile(DINNER(), seen({ met: new Set(['photo']) }), BEFORE);
    expect(got.resolution).toBe('pending');
  });

  it('stops scheduling wake-ups for a condition already met', () => {
    const got = reconcile(DINNER(), seen({ met: new Set(['photo']) }), BEFORE);
    expect(got.nextEvaluationAt?.toISOString()).toBe(
      '2026-06-16T18:30:00.001Z',
    );
  });

  it('is fulfilled once every condition is met', () => {
    const got = reconcile(
      DINNER(),
      seen({ met: new Set(['dinner', 'photo']) }),
      AFTER,
    );

    expect(got.resolution).toBe('fulfilled');
    expect(got.nextEvaluationAt).toBe(null);
    expect(got.candidates).toEqual([]);
  });

  it('does not count evidence for a condition no longer in the terms', () => {
    const now = terms([condition('dinner', 'making dinner', '19:30')]);
    const got = reconcile(now, seen({ met: new Set(['removed']) }), AFTER);

    expect(got.resolution).toBe('pending');
    expect(got.candidates.map((c) => c.conditionId)).toEqual(['dinner']);
  });

  it('is fulfilled when the current conditions are met even with stale history', () => {
    const now = terms([condition('dinner', 'making dinner', '19:30')]);
    const got = reconcile(
      now,
      seen({ met: new Set(['dinner', 'removed']) }),
      AFTER,
    );
    expect(got.resolution).toBe('fulfilled');
  });
});

describe('a window closing, which is not a verdict', () => {
  it('records the closing and leaves the outcome unknown', () => {
    const got = reconcile(DINNER(), nothing, NEXT_MORNING);

    expect(got.resolution).toBe('pending');
    expect(got.conditions.map((c) => [c.timing, c.outcome])).toEqual([
      ['elapsed', 'unknown'],
      ['elapsed', 'unknown'],
    ]);
  });

  it('says only what was observed', () => {
    const got = reconcile(DINNER(), nothing, NEXT_MORNING);
    expect(got.record[0].description).toContain(
      'no matching evidence has been recorded',
    );
  });

  it('dates the closing to the closing, not to when it was noticed', () => {
    const got = reconcile(DINNER(), nothing, NEXT_MORNING);
    const dinner = got.record.find((e) => e.dedupeKey?.startsWith('dinner@'));
    expect(dinner?.occurredAt.toISOString()).toBe('2026-06-16T18:30:00.000Z');
  });

  it('records it once however often the sweep runs', () => {
    const t = DINNER();
    const first = reconcile(t, nothing, AFTER);
    expect(first.record).toHaveLength(2);

    const again = reconcile(
      t,
      seen({
        recorded: new Set([episode(t, 'dinner'), episode(t, 'photo')]),
      }),
      NEXT_MORNING,
    );
    expect(again.record).toEqual([]);
  });

  it('is still open on the closing instant, and wakes one millisecond later', () => {
    const one = terms([condition('dinner', 'making dinner', '19:30')]);
    const onTheDot = reconcile(
      one,
      nothing,
      new Date('2026-06-16T18:30:00.000Z'),
    );

    expect(onTheDot.conditions[0].timing).toBe('open');
    expect(onTheDot.nextEvaluationAt?.toISOString()).toBe(
      '2026-06-16T18:30:00.001Z',
    );

    const aMillisecondLater = reconcile(
      one,
      nothing,
      new Date('2026-06-16T18:30:00.001Z'),
    );
    expect(aMillisecondLater.conditions[0].timing).toBe('elapsed');
    expect(aMillisecondLater.record).toHaveLength(1);
  });

  it('treats a coarse or assumed clock the same as any other', () => {
    const assumed = terms([
      condition(
        'dinner',
        'making dinner',
        '19:30',
        'reported',
        'UTC',
        'assumed',
      ),
    ]);
    const got = reconcile(
      assumed,
      seen({ failed: new Set(['dinner']) }),
      NEXT_MORNING,
    );

    expect(got.resolution).toBe('missed');
  });
});

describe('an assessed outcome', () => {
  it('is missed only once failure has been assessed', () => {
    const t = DINNER();
    expect(reconcile(t, nothing, NEXT_MORNING).resolution).toBe('pending');

    const assessed = reconcile(
      t,
      seen({ failed: new Set(['dinner', 'photo']) }),
      NEXT_MORNING,
    );
    expect(assessed.resolution).toBe('missed');
    expect(assessed.nextEvaluationAt).toBe(null);
  });

  it('is partly fulfilled when some was done and the rest was assessed as not', () => {
    const got = reconcile(
      DINNER(),
      seen({ met: new Set(['dinner']), failed: new Set(['photo']) }),
      NEXT_MORNING,
    );
    expect(got.resolution).toBe('partly_fulfilled');
  });

  it('stays pending while any outcome is unknown', () => {
    const got = reconcile(
      DINNER(),
      seen({ met: new Set(['dinner']) }),
      NEXT_MORNING,
    );
    expect(got.resolution).toBe('pending');
  });

  it('revises a missed expectation when evidence turns up late', () => {
    const t = DINNER();
    const later = reconcile(
      t,
      seen({
        met: new Set(['dinner', 'photo']),
        failed: new Set(),
        recorded: new Set([episode(t, 'dinner'), episode(t, 'photo')]),
      }),
      NEXT_MORNING,
    );
    expect(later.resolution).toBe('fulfilled');
  });
});

describe('raising it, once', () => {
  it('offers every elapsed condition with its reason', () => {
    const got = reconcile(DINNER(), nothing, NEXT_MORNING);
    expect(got.candidates.map((c) => [c.conditionId, c.because])).toEqual([
      ['dinner', 'window_elapsed'],
      ['photo', 'window_elapsed'],
    ]);
  });

  it('offers a clarification for a time nobody could read', () => {
    const got = reconcile(
      terms([vague('weekend', 'the thing')]),
      nothing,
      AFTER,
    );
    expect(got.candidates).toEqual([
      {
        conditionId: 'weekend',
        episode: 'weekend@unresolved',
        because: 'needs_clarification',
      },
    ]);
  });

  it('stops offering an episode once it has been raised', () => {
    const t = DINNER();
    const got = reconcile(
      t,
      seen({
        recorded: new Set([episode(t, 'dinner'), episode(t, 'photo')]),
        followedUp: new Set([episode(t, 'dinner'), episode(t, 'photo')]),
      }),
      NEXT_MORNING,
    );
    expect(got.candidates).toEqual([]);
  });

  it('returns every candidate rather than picking one', () => {
    const got = reconcile(DINNER(), nothing, NEXT_MORNING);
    expect(got.candidates).toHaveLength(2);
  });
});

describe('amendments and episodes', () => {
  it('is not silenced by a closing recorded against the old deadline', () => {
    const was = terms([condition('dinner', 'making dinner', '19:30')]);
    const moved = terms([condition('dinner', 'making dinner', '20:30')], 2);

    const got = reconcile(
      moved,
      seen({ recorded: new Set([episode(was, 'dinner')]) }),
      NEXT_MORNING,
    );
    expect(got.record).toHaveLength(1);
    expect(got.record[0].dedupeKey).toBe(episode(moved, 'dinner'));
  });

  it('leaves an untouched deadline alone when something else is amended', () => {
    const before = DINNER();
    const after = terms(
      [
        condition('dinner', 'making dinner', '19:30', 'reported'),
        condition('photo', 'sending a picture of it', '22:00'),
      ],
      2,
    );

    const got = reconcile(
      after,
      seen({
        recorded: new Set([episode(before, 'dinner')]),
        followedUp: new Set([episode(before, 'dinner')]),
      }),
      NEXT_MORNING,
    );

    expect(got.record.map((e) => e.dedupeKey)).toEqual([
      episode(after, 'photo'),
    ]);
    expect(got.candidates.map((c) => c.conditionId)).toEqual(['photo']);
  });
});

describe('refusal', () => {
  it('closes it and stops scheduling', () => {
    const got = reconcile(DINNER(), seen({ closedBy: 'declined' }), BEFORE);

    expect(got.resolution).toBe('declined');
    expect(got.nextEvaluationAt).toBe(null);
    expect(got.candidates).toEqual([]);
    expect(got.record).toEqual([]);
  });

  it('does not keep raising something refused after its window passed', () => {
    const got = reconcile(
      DINNER(),
      seen({ closedBy: 'declined' }),
      NEXT_MORNING,
    );
    expect(got.candidates).toEqual([]);
  });
});

describe('an arrangement with no deadline', () => {
  it('never becomes late and is never raised', () => {
    const whenever = terms([
      condition('dinner', 'making dinner', null, 'reported'),
    ]);
    const got = reconcile(whenever, nothing, NEXT_MORNING);

    expect(got.resolution).toBe('pending');
    expect(got.record).toEqual([]);
    expect(got.candidates).toEqual([]);
    expect(got.nextEvaluationAt).toBe(null);
    expect(got.conditions[0].timing).toBe('untimed');
  });
});

describe('when an agreement the clock cannot settle lapses', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const at = (d: Date, plusMs: number) => new Date(d.getTime() + plusMs);

  it('is a fortnight after the last activity, for untimed work', () => {
    const whenever = terms([
      condition('dinner', 'making dinner', null, 'reported'),
    ]);
    const got = reconcile(whenever, nothing, NEXT_MORNING, {
      lastActivityAt: SAID_AT,
    });
    expect(got.resolution).toBe('pending');
    expect(got.lapsesAt).toEqual(at(SAID_AT, LAPSE_AFTER_MS));

    expect(got.nextEvaluationAt).toBe(null);
  });

  it('is a fortnight after an unclear time too', () => {
    const got = reconcile(
      terms([vague('dinner', 'making dinner')]),
      nothing,
      NEXT_MORNING,
      {
        lastActivityAt: SAID_AT,
      },
    );
    expect(got.lapsesAt).toEqual(at(SAID_AT, LAPSE_AFTER_MS));
  });

  it('counts from the closing of reported work, not from when it was agreed', () => {
    const reported = terms([
      condition('dinner', 'making dinner', '19:30', 'reported'),
    ]);
    const c = reported.conditions[0];
    if (c.when.kind !== 'window') throw new Error('no window');
    const closes = new Date(c.when.window.closesAt);

    const got = reconcile(reported, nothing, at(closes, 3 * DAY), {
      lastActivityAt: at(closes, -30 * DAY),
    });
    expect(got.lapsesAt).toEqual(at(closes, LAPSE_AFTER_MS));
  });

  it('never lapses work the sweep can still judge, or work still ahead', () => {
    const watched = terms([condition('photo', 'sending a picture', '21:00')]);

    expect(
      reconcile(watched, nothing, AFTER, { lastActivityAt: SAID_AT }).lapsesAt,
    ).toBe(null);

    expect(
      reconcile(DINNER(), nothing, BEFORE, { lastActivityAt: SAID_AT })
        .lapsesAt,
    ).toBe(null);
  });

  it('lapses watched work whose verdict was taken back, which nothing will judge again', () => {
    const watched = terms([condition('photo', 'sending a picture', '21:00')]);

    const got = reconcile(
      watched,
      seen({ judged: new Set([episode(watched, 'photo')]) }),
      AFTER,
      { lastActivityAt: SAID_AT },
    );
    expect(got.awaitsVerdict).toBe(false);
    expect(got.lapsesAt).not.toBe(null);
  });

  it('is decided by the unknown conditions, not by one already failed', () => {
    const mixed = terms([
      condition('photo', 'sending a picture', '21:00'),
      condition('dinner', 'making dinner', null, 'reported'),
    ]);
    const got = reconcile(mixed, seen({ failed: new Set(['photo']) }), BEFORE, {
      lastActivityAt: SAID_AT,
    });
    expect(got.resolution).toBe('pending');
    expect(got.lapsesAt).toEqual(at(SAID_AT, LAPSE_AFTER_MS));
  });

  it('never lapses without an activity clock, or once it has an outcome', () => {
    const whenever = terms([
      condition('dinner', 'making dinner', null, 'reported'),
    ]);
    expect(reconcile(whenever, nothing, NEXT_MORNING).lapsesAt).toBe(null);
    expect(
      reconcile(whenever, seen({ met: new Set(['dinner']) }), NEXT_MORNING, {
        lastActivityAt: SAID_AT,
      }).lapsesAt,
    ).toBe(null);
    expect(
      reconcile(whenever, seen({ closedBy: 'declined' }), NEXT_MORNING, {
        lastActivityAt: SAID_AT,
      }).lapsesAt,
    ).toBe(null);
  });
});

describe('a restart', () => {
  it('reaches the same answer from the stored history alone', () => {
    const t = DINNER();
    const history = seen({
      recorded: new Set([episode(t, 'dinner'), episode(t, 'photo')]),
      followedUp: new Set([episode(t, 'dinner')]),
    });

    const before = reconcile(t, history, NEXT_MORNING);
    const afterRestart = reconcile(t, history, NEXT_MORNING);

    expect(afterRestart).toEqual(before);
    expect(afterRestart.record).toEqual([]);
    expect(afterRestart.candidates.map((c) => c.conditionId)).toEqual([
      'photo',
    ]);
  });
});

describe('a message arriving mid-follow-up', () => {
  it('withdraws the candidate once the evidence lands', () => {
    const t = DINNER();
    const history = seen({
      recorded: new Set([episode(t, 'dinner'), episode(t, 'photo')]),
    });

    expect(
      reconcile(t, history, NEXT_MORNING).candidates.map((c) => c.conditionId),
    ).toContain('photo');

    const arrived = reconcile(
      t,
      { ...history, met: new Set(['photo']) },
      NEXT_MORNING,
    );
    expect(arrived.candidates.map((c) => c.conditionId)).not.toContain('photo');
  });
});
