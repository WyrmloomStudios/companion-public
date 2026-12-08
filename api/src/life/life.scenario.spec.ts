import {
  commit,
  currentAt,
  emptyLife,
  Life,
  LifeChange,
  LifeFact,
} from './life';

const MARCH = new Date('2026-03-10T09:00:00Z');
const APRIL = new Date('2026-04-02T09:00:00Z');
const MAY = new Date('2026-05-14T09:00:00Z');
const JUNE = new Date('2026-06-01T09:00:00Z');

let nextId = 0;
const id = (prefix: string) => `${prefix}_${++nextId}`;

function change(
  over: Partial<LifeChange> & { basedOnVersion: number },
): LifeChange {
  return {
    id: id('chg'),
    at: MARCH,
    reason: 'something happened',
    source: 'arc',
    sourceId: null,
    dedupeKey: id('key'),
    starts: [],
    ends: [],
    ...over,
  };
}

function seeded(): Life {
  const start = commit(
    emptyLife(),
    change({
      at: MARCH,
      reason: 'seeded',
      source: 'seed',
      dedupeKey: 'seed',
      basedOnVersion: 0,
      starts: [
        {
          kind: 'job',
          subject: 'employer',
          detail: 'You work nights at a gym in Van Nuys.',
          startedAt: null,
        },
        {
          kind: 'home',
          subject: 'home',
          detail: 'You rent a one-bed off Sherman Way.',
          startedAt: null,
        },
      ],
    }),
  );

  if (!start.ok) throw new Error(`seeding failed: ${start.reason}`);
  return start.life;
}

const jobIn = (facts: LifeFact[]) => facts.find((f) => f.kind === 'job');

describe('she leaves the gym', () => {
  it('starts with the life the seed gave her', () => {
    const life = seeded();
    const now = currentAt(life, MARCH);

    expect(now).toHaveLength(2);
    expect(jobIn(now)?.detail).toContain('gym');
  });

  it('changes her job without pretending the old one never happened', () => {
    const life = seeded();
    const gym = jobIn(currentAt(life, MARCH))!;

    const moved = commit(
      life,
      change({
        at: MAY,
        reason: 'You handed your notice in and took the studio job.',
        source: 'arc',
        sourceId: 'arc_the_interview',
        dedupeKey: 'arc_the_interview:hired',
        basedOnVersion: life.version,
        ends: [{ factId: gym.id, reason: 'ended' }],
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You work at a studio in Van Nuys.',
            startedAt: MAY,
          },
        ],
      }),
    );

    expect(moved.ok).toBe(true);
    if (!moved.ok) return;

    const now = currentAt(moved.life, JUNE);
    expect(now.filter((f) => f.kind === 'job')).toHaveLength(1);
    expect(jobIn(now)?.detail).toContain('studio');

    const ended = moved.life.facts.find((f) => f.id === gym.id);
    expect(ended?.endedAt).toEqual(MAY);
    expect(ended?.endReason).toBe('ended');
  });

  it('does not let a compression job from March resurrect the gym', () => {
    const life = seeded();
    const gym = jobIn(currentAt(life, MARCH))!;

    const hired = change({
      at: MAY,
      reason: 'You took the studio job.',
      dedupeKey: 'arc_the_interview:hired',
      basedOnVersion: life.version,
      ends: [{ factId: gym.id, reason: 'ended' }],
      starts: [
        {
          kind: 'job',
          subject: 'employer',
          detail: 'You work at a studio in Van Nuys.',
          startedAt: MAY,
        },
      ],
    });

    const first = commit(life, hired);
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const again = commit(first.life, { ...hired, id: id('chg') });

    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.reason).toBe('duplicate');

    expect(jobIn(currentAt(first.life, JUNE))?.detail).toContain('studio');
  });

  it('can still say what was true in March', () => {
    const life = seeded();
    const gym = jobIn(currentAt(life, MARCH))!;

    const moved = commit(
      life,
      change({
        at: MAY,
        dedupeKey: 'hired',
        basedOnVersion: life.version,
        ends: [{ factId: gym.id, reason: 'ended' }],
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You work at a studio in Van Nuys.',
            startedAt: MAY,
          },
        ],
      }),
    );
    if (!moved.ok) throw new Error(moved.reason);

    expect(jobIn(currentAt(moved.life, APRIL))?.detail).toContain('gym');
    expect(jobIn(currentAt(moved.life, JUNE))?.detail).toContain('studio');
  });

  it('refuses a second arc holding a snapshot that has moved on', () => {
    const life = seeded();
    const gym = jobIn(currentAt(life, MARCH))!;
    const readBoth = life.version;

    const first = commit(
      life,
      change({
        at: MAY,
        dedupeKey: 'arc_a:hired',
        basedOnVersion: readBoth,
        ends: [{ factId: gym.id, reason: 'ended' }],
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You work at a studio in Van Nuys.',
            startedAt: MAY,
          },
        ],
      }),
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const second = commit(
      first.life,
      change({
        at: MAY,
        dedupeKey: 'arc_b:hired',
        basedOnVersion: readBoth,
        ends: [{ factId: gym.id, reason: 'ended' }],
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'You took a job at a call centre.',
            startedAt: MAY,
          },
        ],
      }),
    );

    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.reason).toBe('stale');
    expect(jobIn(currentAt(first.life, JUNE))?.detail).toContain('studio');
  });

  it('will not end a fact twice, or one it has never heard of', () => {
    const life = seeded();
    const gym = jobIn(currentAt(life, MARCH))!;

    const moved = commit(
      life,
      change({
        at: MAY,
        dedupeKey: 'hired',
        basedOnVersion: life.version,
        ends: [{ factId: gym.id, reason: 'ended' }],
      }),
    );
    if (!moved.ok) throw new Error(moved.reason);

    const twice = commit(
      moved.life,
      change({
        at: JUNE,
        dedupeKey: 'hired-again',
        basedOnVersion: moved.life.version,
        ends: [{ factId: gym.id, reason: 'ended' }],
      }),
    );
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.reason).toBe('already-ended');

    const ghost = commit(
      moved.life,
      change({
        at: JUNE,
        dedupeKey: 'ghost',
        basedOnVersion: moved.life.version,
        ends: [{ factId: 'never_existed', reason: 'ended' }],
      }),
    );
    expect(ghost.ok).toBe(false);
    if (!ghost.ok) expect(ghost.reason).toBe('unknown-fact');
  });

  it('tells a relationship that ended from one that was never real', () => {
    const life = seeded();

    const met = commit(
      life,
      change({
        at: MARCH,
        dedupeKey: 'met-dan',
        basedOnVersion: life.version,
        starts: [
          {
            kind: 'relationship',
            subject: 'partner',
            detail: 'You are seeing Dan.',
            startedAt: MARCH,
          },
          {
            kind: 'home',
            subject: 'flatmate',
            detail: 'You live with someone called Priya.',
            startedAt: MARCH,
          },
        ],
      }),
    );
    if (!met.ok) throw new Error(met.reason);

    const dan = met.life.facts.find((f) => f.subject === 'partner')!;
    const priya = met.life.facts.find((f) => f.subject === 'flatmate')!;

    const after = commit(
      met.life,
      change({
        at: MAY,
        dedupeKey: 'the-breakup',
        basedOnVersion: met.life.version,
        ends: [
          { factId: dan.id, reason: 'ended' },
          { factId: priya.id, reason: 'corrected' },
        ],
      }),
    );
    if (!after.ok) throw new Error(after.reason);

    const history = after.life.facts;
    expect(history.find((f) => f.id === dan.id)?.endReason).toBe('ended');
    expect(history.find((f) => f.id === priya.id)?.endReason).toBe('corrected');

    expect(currentAt(after.life, JUNE).map((f) => f.id)).not.toContain(dan.id);
    expect(currentAt(after.life, JUNE).map((f) => f.id)).not.toContain(
      priya.id,
    );
  });

  it('lets her be seeing two people at once, because people do', () => {
    const life = seeded();

    const one = commit(
      life,
      change({
        at: MARCH,
        dedupeKey: 'dan',
        basedOnVersion: life.version,
        starts: [
          {
            kind: 'relationship',
            subject: 'partner',
            detail: 'You are seeing Dan.',
            startedAt: MARCH,
          },
        ],
      }),
    );
    if (!one.ok) throw new Error(one.reason);

    const two = commit(
      one.life,
      change({
        at: APRIL,
        dedupeKey: 'the-other-one',
        basedOnVersion: one.life.version,
        starts: [
          {
            kind: 'relationship',
            subject: 'partner',
            detail: 'You have been seeing Marcus, and Dan does not know.',
            startedAt: APRIL,
          },
        ],
      }),
    );
    if (!two.ok) throw new Error(two.reason);

    expect(
      currentAt(two.life, MAY).filter((f) => f.kind === 'relationship'),
    ).toHaveLength(2);
  });

  it('holds her to a pace, so a year is not six jobs', () => {
    const pacing = { most: 2, windowMs: 30 * 24 * 60 * 60 * 1000 };
    let life = seeded();

    for (const [n, when] of [
      [1, MARCH],
      [2, APRIL],
    ] as const) {
      const step = commit(
        life,
        change({
          at: when,
          dedupeKey: `move-${n}`,
          basedOnVersion: life.version,
          starts: [
            {
              kind: 'job',
              subject: 'employer',
              detail: `You started somewhere new (${n}).`,
              startedAt: when,
            },
          ],
        }),
        pacing,
      );
      if (!step.ok) throw new Error(`${n}: ${step.reason}`);
      life = step.life;
    }

    const third = commit(
      life,
      change({
        at: new Date(APRIL.getTime() + 24 * 60 * 60 * 1000),
        dedupeKey: 'move-3',
        basedOnVersion: life.version,
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'And another one.',
            startedAt: MAY,
          },
        ],
      }),
      pacing,
    );

    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.reason).toBe('too-much-at-once');
  });

  it('lets the pace recover once the window has passed', () => {
    const pacing = { most: 1, windowMs: 7 * 24 * 60 * 60 * 1000 };
    const life = seeded();

    const first = commit(
      life,
      change({
        at: MARCH,
        dedupeKey: 'a',
        basedOnVersion: life.version,
        starts: [
          {
            kind: 'job',
            subject: 'employer',
            detail: 'One.',
            startedAt: MARCH,
          },
        ],
      }),
      pacing,
    );
    if (!first.ok) throw new Error(first.reason);

    const later = commit(
      first.life,
      change({
        at: JUNE,
        dedupeKey: 'b',
        basedOnVersion: first.life.version,
        starts: [
          { kind: 'job', subject: 'employer', detail: 'Two.', startedAt: JUNE },
        ],
      }),
      pacing,
    );

    expect(later.ok).toBe(true);
  });
});

describe('the version is the change count', () => {
  it('holds after every commit, because the column does not exist', () => {
    let life = seeded();
    expect(life.version).toBe(life.applied.length);

    for (let i = 0; i < 5; i++) {
      const step = commit(
        life,
        change({
          at: new Date(MARCH.getTime() + i * 86400000),
          dedupeKey: `v-${i}`,
          basedOnVersion: life.version,
          starts: [
            {
              kind: 'note',
              subject: 'note',
              detail: `Something ${i}.`,
              startedAt: null,
            },
          ],
        }),
      );
      if (!step.ok) throw new Error(step.reason);
      life = step.life;
      expect(life.version).toBe(life.applied.length);
    }
  });

  it('does not move on a rejection', () => {
    const life = seeded();
    const before = life.version;

    const stale = commit(
      life,
      change({ dedupeKey: 'x', basedOnVersion: before + 99 }),
    );

    expect(stale.ok).toBe(false);
    expect(life.version).toBe(before);
    expect(life.applied).toHaveLength(before);
  });
});
