import { EventRow, foldEvents } from './observed';
import { reconcile } from './reconcile';
import { Condition, Terms } from './terms';
import { resolve } from './when';

const LONDON = 'Europe/London';
const SAID_AT = new Date('2026-06-16T14:00:00Z');

function at(id: string, time: string): Condition {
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
    kind: 'reported',
    what: `something at ${time}`,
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

const terms = (conditions: Condition[]): Terms => ({
  version: 1,
  action: 'cook dinner and send a picture',
  responsibleActor: 'user',
  conditions,
});

const episodeOf = (condition: Condition) =>
  condition.when.kind === 'window'
    ? `${condition.id}@${condition.when.window.closesAt}`
    : `${condition.id}@${condition.when.kind}`;

function history(...rows: Omit<EventRow, 'seq'>[]): EventRow[] {
  return rows.map((row, i) => ({ ...row, seq: i + 1 }));
}

const evidence = (conditionId: string): Omit<EventRow, 'seq'> => ({
  kind: 'evidence',
  dedupeKey: null,
  payload: {
    of: 'evidence',
    conditionId,
    association: 'actor_report',
    certain: false,
  },
});

const assessed = (
  conditionId: string,
  outcome: 'met' | 'failed' | 'unknown',
): Omit<EventRow, 'seq'> => ({
  kind: 'assessed',
  dedupeKey: null,
  payload: { of: 'assessment', conditionId, outcome, because: 'because' },
});

describe('what the history says', () => {
  it('counts a written evidence row as accepted', () => {
    const { observed } = foldEvents(history(evidence('dinner')));
    expect([...observed.met]).toEqual(['dinner']);
    expect(observed.failed.size).toBe(0);
  });

  it('counts an assessed failure as failed', () => {
    const { observed } = foldEvents(history(assessed('dinner', 'failed')));
    expect([...observed.failed]).toEqual(['dinner']);
  });

  it('lets later evidence overturn an earlier failure', () => {
    const { observed } = foldEvents(
      history(assessed('dinner', 'failed'), evidence('dinner')),
    );
    expect([...observed.met]).toEqual(['dinner']);
    expect(observed.failed.size).toBe(0);
  });

  it('lets a later assessment overturn earlier evidence', () => {
    const { observed } = foldEvents(
      history(evidence('dinner'), assessed('dinner', 'failed')),
    );
    expect([...observed.failed]).toEqual(['dinner']);
    expect(observed.met.size).toBe(0);
  });

  it('removes a condition from both sets when a judgement is withdrawn', () => {
    const { observed } = foldEvents(
      history(evidence('dinner'), assessed('dinner', 'unknown')),
    );
    expect(observed.met.size).toBe(0);
    expect(observed.failed.size).toBe(0);
  });

  it('applies judgements in seq order regardless of array order', () => {
    const rows = history(assessed('dinner', 'failed'), evidence('dinner'));
    const { observed } = foldEvents([...rows].reverse());
    expect([...observed.met]).toEqual(['dinner']);
  });

  it('keeps met and failed disjoint across many judgements', () => {
    const { observed } = foldEvents(
      history(
        evidence('a'),
        assessed('a', 'failed'),
        evidence('b'),
        assessed('a', 'met'),
      ),
    );
    expect([...observed.met].sort()).toEqual(['a', 'b']);
    expect(observed.failed.size).toBe(0);
  });
});

describe('episodes already recorded or raised', () => {
  const dinner = at('dinner', '19:30');
  const episode = episodeOf(dinner);

  it('reads the episode out of the payload', () => {
    const { observed } = foldEvents(
      history(
        {
          kind: 'window_closed',
          dedupeKey: episode,
          payload: { of: 'window_closed', conditionId: 'dinner', episode },
        },
        {
          kind: 'followed_up',
          dedupeKey: episode,
          payload: { of: 'followed_up', conditionId: 'dinner', episode },
        },
      ),
    );
    expect([...observed.recorded]).toEqual([episode]);
    expect([...observed.followedUp]).toEqual([episode]);
  });

  it('falls back to the dedupe key', () => {
    const { observed } = foldEvents(
      history({ kind: 'window_closed', dedupeKey: episode, payload: null }),
    );
    expect([...observed.recorded]).toEqual([episode]);
  });

  it('reports a generated row that names no episode at all', () => {
    const { problems } = foldEvents(
      history({ kind: 'window_closed', dedupeKey: null, payload: null }),
    );
    expect(problems).toHaveLength(1);
  });
});

describe('closing and reopening', () => {
  it('reads a refusal as closed', () => {
    const { observed } = foldEvents(
      history({ kind: 'declined', dedupeKey: null, payload: null }),
    );
    expect(observed.closedBy).toBe('declined');
  });

  it('reads a withdrawal as closed', () => {
    const { observed } = foldEvents(
      history({ kind: 'withdrawn', dedupeKey: null, payload: null }),
    );
    expect(observed.closedBy).toBe('withdrawn');
  });

  it('reopens when something is agreed afterwards', () => {
    const { observed } = foldEvents(
      history(
        { kind: 'declined', dedupeKey: null, payload: null },
        { kind: 'accepted', dedupeKey: null, payload: null },
      ),
    );
    expect(observed.closedBy).toBeUndefined();
  });
});

describe('rows it cannot read', () => {
  it('reports a malformed evidence payload instead of ignoring it', () => {
    const { observed, problems } = foldEvents(
      history({ kind: 'evidence', dedupeKey: null, payload: null }),
    );
    expect(observed.met.size).toBe(0);
    expect(problems).toEqual(['an evidence row carried no evidence payload']);
  });

  it('reports a malformed assessment rather than exposing the older verdict as current', () => {
    const { observed, problems } = foldEvents(
      history(assessed('dinner', 'failed'), {
        kind: 'assessed',
        dedupeKey: null,
        payload: null,
      }),
    );

    expect([...observed.failed]).toEqual(['dinner']);
    expect(problems).toHaveLength(1);
  });
});

describe('folded into the real reconciler', () => {
  const dinner = at('dinner', '19:30');
  const AFTER = new Date('2026-06-17T09:00:00Z');

  it('is fulfilled when evidence arrives after a failure was assessed', () => {
    const { observed } = foldEvents(
      history(assessed('dinner', 'failed'), evidence('dinner')),
    );
    expect(reconcile(terms([dinner]), observed, AFTER).resolution).toBe(
      'fulfilled',
    );
  });

  it('is missed when the failure is the last word', () => {
    const { observed } = foldEvents(
      history(evidence('dinner'), assessed('dinner', 'failed')),
    );
    expect(reconcile(terms([dinner]), observed, AFTER).resolution).toBe(
      'missed',
    );
  });

  it('is pending again when the judgement is withdrawn', () => {
    const { observed } = foldEvents(
      history(assessed('dinner', 'failed'), assessed('dinner', 'unknown')),
    );
    expect(reconcile(terms([dinner]), observed, AFTER).resolution).toBe(
      'pending',
    );
  });

  it('is partly fulfilled when one succeeded and the other was assessed as failed', () => {
    const photo = at('photo', '21:00');
    const { observed } = foldEvents(
      history(evidence('dinner'), assessed('photo', 'failed')),
    );
    expect(reconcile(terms([dinner, photo]), observed, AFTER).resolution).toBe(
      'partly_fulfilled',
    );
  });

  it('stops offering an episode once a follow-up has been recorded for it', () => {
    const episode = episodeOf(dinner);
    const raised = foldEvents(
      history(
        {
          kind: 'window_closed',
          dedupeKey: episode,
          payload: { of: 'window_closed', conditionId: 'dinner', episode },
        },
        {
          kind: 'followed_up',
          dedupeKey: episode,
          payload: { of: 'followed_up', conditionId: 'dinner', episode },
        },
      ),
    );
    const after = reconcile(terms([dinner]), raised.observed, AFTER);
    expect(after.candidates).toEqual([]);

    expect(after.record).toEqual([]);
  });
});
