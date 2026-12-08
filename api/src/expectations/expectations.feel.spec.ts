import {
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  initialState,
} from '../emotion/emotion.engine';
import { TEMPERAMENTS } from '../emotion/temperament';
import {
  FeltAbout,
  feelAboutExpectation,
  feelingFor,
  feelRevision,
  revisionDeltas,
  whatLands,
} from './expectations.feel';

const config = DEFAULT_EMOTION_CONFIG;
const her = TEMPERAMENTS.Ember;
const settled = (): EmotionState => initialState(config);

const agreed: FeltAbout = { basis: 'committed', responsibleActor: 'user' };
const asked: FeltAbout = { basis: 'requested', responsibleActor: 'user' };
const hers: FeltAbout = { basis: 'committed', responsibleActor: 'companion' };

describe('what an event amounts to', () => {
  it('reads a closed window as waiting, never a verdict', () => {
    expect(feelingFor({ kind: 'window_closed' }, agreed)).toBe('waiting');
    expect(feelingFor({ kind: 'window_closed' }, asked)).toBe('waiting');
    expect(feelingFor({ kind: 'window_closed' }, hers)).toBe('waiting');
  });

  it('reads evidence as them coming through', () => {
    expect(feelingFor({ kind: 'evidence' }, asked)).toBe('they_came_through');
  });

  it('reads an assessed success as them coming through', () => {
    expect(feelingFor({ kind: 'assessed', outcome: 'met' }, agreed)).toBe(
      'they_came_through',
    );
  });

  it.each(['evidence', 'assessed'])(
    'reads her own success (%s) as hers, not as credit to them',
    (kind) => {
      expect(feelingFor({ kind, outcome: 'met' }, hers)).toBe(
        'own_promise_kept',
      );
    },
  );

  it('reads an attributable failure of an agreed thing as being let down', () => {
    expect(
      feelingFor(
        { kind: 'assessed', outcome: 'failed', attribution: 'actor' },
        agreed,
      ),
    ).toBe('let_down');
  });

  it.each(['requested', 'intended'] as const)(
    'reads an assessed failure of a %s thing as disappointment only',
    (basis) => {
      expect(
        feelingFor(
          { kind: 'assessed', outcome: 'failed', attribution: 'actor' },
          { basis, responsibleActor: 'user' },
        ),
      ).toBe('wanted_and_missed');
    },
  );

  it('reads her own attributable failure of a promise as guilt', () => {
    expect(
      feelingFor(
        { kind: 'assessed', outcome: 'failed', attribution: 'actor' },
        hers,
      ),
    ).toBe('own_promise_broken');
  });

  it.each(['requested', 'intended'] as const)(
    'reads her unfulfilled %s intention as a slip, not a broken promise',
    (basis) => {
      expect(
        feelingFor(
          { kind: 'assessed', outcome: 'failed', attribution: 'actor' },
          { basis, responsibleActor: 'companion' },
        ),
      ).toBe('own_slip');
    },
  );

  it('reads a withdrawn judgement as nothing', () => {
    expect(feelingFor({ kind: 'assessed', outcome: 'unknown' }, agreed)).toBe(
      null,
    );
  });

  it('reads their refusal as mild, not as a failure', () => {
    expect(feelingFor({ kind: 'declined' }, agreed)).toBe('turned_down');
  });

  it('reads her own refusal as nothing, since it was her no', () => {
    expect(
      feelingFor(
        { kind: 'declined' },
        { ...agreed, responsibleActor: 'companion' },
      ),
    ).toBe(null);
  });

  it.each([
    'proposed',
    'accepted',
    'amended',
    'followed_up',
    'resolved',
    'withdrawn',
  ])('reads %s as bookkeeping', (kind) => {
    expect(feelingFor({ kind }, agreed)).toBe(null);
  });
});

describe('non-fulfilment is not attribution', () => {
  it.each([
    ['circumstance', 'circumstance'],
    ['nobody said', undefined],
    ['explicitly unknown', 'unknown'],
  ] as const)(
    'will not call an agreed failure being let down when attribution is %s',
    (_why, attribution) => {
      expect(
        feelingFor(
          { kind: 'assessed', outcome: 'failed', attribution },
          agreed,
        ),
      ).toBe('wanted_and_missed');
    },
  );

  it('will not call her own unattributed failure a broken promise', () => {
    expect(
      feelingFor(
        { kind: 'assessed', outcome: 'failed', attribution: 'circumstance' },
        hers,
      ),
    ).toBe('own_slip');
  });

  it('uses the footing recorded when the judgement was made', () => {
    expect(
      feelingFor(
        {
          kind: 'assessed',
          outcome: 'failed',
          attribution: 'actor',
          footing: 'requested',
        },

        agreed,
      ),
    ).toBe('wanted_and_missed');
  });

  it('falls back to the row only when the event recorded no footing', () => {
    expect(
      feelingFor(
        { kind: 'assessed', outcome: 'failed', attribution: 'actor' },
        agreed,
      ),
    ).toBe('let_down');
  });
});

describe('what silence must never do', () => {
  const after = (kind: string, about: FeltAbout, outcome?: 'failed') => {
    const feeling = feelingFor(
      { kind, outcome, attribution: outcome ? 'actor' : undefined },
      about,
    );
    if (!feeling) throw new Error('expected a feeling');
    return feelAboutExpectation(settled(), feeling, 1, config, her, 0);
  };

  it.each([
    ['an agreed thing', agreed],
    ['a request nobody agreed to', asked],
    ['one of her own', hers],
  ])('a closed window costs no trust, for %s', (_why, about) => {
    const before = settled();
    const next = after('window_closed', about);
    expect(next.trustScore).toBe(before.trustScore);
  });

  it('a closed window does not cool warmth or raise guard', () => {
    const before = settled();
    const next = after('window_closed', agreed);
    expect(next.warmth).toBe(before.warmth);
    expect(next.guard).toBe(before.guard);
  });

  it('a closed window does not choose a direction for valence', () => {
    const before = settled();
    const next = after('window_closed', agreed);
    expect(next.valence).toBe(before.valence);
    expect(next.intensity).toBeGreaterThan(before.intensity);
  });

  it('a missed request nobody agreed to costs no trust', () => {
    const before = settled();
    const next = after('assessed', asked, 'failed');

    expect(next.trustScore).toBe(before.trustScore);
    expect(next.warmth).toBe(before.warmth);
    expect(next.guard).toBe(before.guard);

    expect(next.valence).toBeLessThan(before.valence);
  });

  it('her own broken promise costs them nothing', () => {
    const before = settled();
    const next = after('assessed', hers, 'failed');

    expect(next.trustScore).toBe(before.trustScore);
    expect(next.warmth).toBe(before.warmth);
    expect(next.guard).toBe(before.guard);
    expect(next.valence).toBeLessThan(before.valence);
  });

  it('a refusal costs no trust', () => {
    const before = settled();
    const next = after('declined', agreed);
    expect(next.trustScore).toBe(before.trustScore);
    expect(next.warmth).toBe(before.warmth);
  });
});

describe('what an accepted undertaking can do', () => {
  const letDown = (weight: number) =>
    feelAboutExpectation(settled(), 'let_down', weight, config, her, 0);

  it('cools warmth and raises guard', () => {
    const before = settled();
    const next = letDown(1);

    expect(next.warmth).toBeLessThan(before.warmth);
    expect(next.guard).toBeGreaterThan(before.guard);
    expect(next.valence).toBeLessThan(before.valence);
  });

  it('lands harder than mere disappointment would', () => {
    const before = settled();
    const down = feelAboutExpectation(
      before,
      'wanted_and_missed',
      1,
      config,
      her,
      0,
    );
    expect(letDown(1).valence).toBeLessThan(down.valence);

    expect(down.warmth).toBe(before.warmth);
    expect(down.guard).toBe(before.guard);
  });

  it('costs less when it mattered less', () => {
    const before = settled();
    expect(letDown(0.2).warmth).toBeGreaterThan(letDown(1).warmth);
    expect(letDown(0.2).warmth).toBeLessThan(before.warmth);
  });

  it.each([
    'let_down',
    'they_came_through',
    'own_promise_broken',
    'own_promise_kept',
    'wanted_and_missed',
    'own_slip',
    'turned_down',
    'waiting',
  ] as const)('leaves trust to the composed judgement: %s', (feeling) => {
    const before = settled();
    const next = feelAboutExpectation(before, feeling, 1, config, her, 0);
    expect(next.trustScore).toBe(before.trustScore);
  });
});

describe('temperament', () => {
  it('makes a setback land harder on somebody raw', () => {
    const robust = Object.values(TEMPERAMENTS).reduce((a, b) =>
      a.setbackSensitivity <= b.setbackSensitivity ? a : b,
    );
    const raw = Object.values(TEMPERAMENTS).reduce((a, b) =>
      a.setbackSensitivity >= b.setbackSensitivity ? a : b,
    );

    const before = settled();
    const hardy = feelAboutExpectation(
      before,
      'wanted_and_missed',
      1,
      config,
      robust,
      0,
    );
    const tender = feelAboutExpectation(
      before,
      'wanted_and_missed',
      1,
      config,
      raw,
      0,
    );

    if (robust.setbackSensitivity !== raw.setbackSensitivity) {
      expect(tender.valence).toBeLessThan(hardy.valence);
    }
  });

  it('does not make good news bigger for the same person', () => {
    const before = settled();
    const seen = Object.values(TEMPERAMENTS).map(
      (t) =>
        feelAboutExpectation(before, 'they_came_through', 1, config, t, 0)
          .valence,
    );
    expect(new Set(seen).size).toBe(1);
  });
});

describe('the clock', () => {
  it('relaxes before applying', () => {
    const stirred = { ...settled(), frustration: 80 };

    const atOnce = feelAboutExpectation(
      stirred,
      'wanted_and_missed',
      1,
      config,
      her,
      0,
    );
    const aDayLater = feelAboutExpectation(
      stirred,
      'wanted_and_missed',
      1,
      config,
      her,
      24 * 60 * 60 * 1000,
    );

    expect(aDayLater.frustration).toBeLessThan(atOnce.frustration);
  });
});

describe('a revision of a failure already felt', () => {
  const failed = (
    attribution: 'actor' | 'circumstance' | 'unknown',
  ): { kind: string; outcome: 'failed'; attribution: typeof attribution } => ({
    kind: 'assessed',
    outcome: 'failed',
    attribution,
  });

  it('lands only the sting of blame when they say it was their fault', () => {
    expect(
      whatLands({ ...failed('actor'), revises: failed('unknown') }, agreed),
    ).toEqual({ before: 'wanted_and_missed', after: 'let_down' });
    expect(revisionDeltas('wanted_and_missed', 'let_down')).toEqual({
      valence: -1.2,
      frustration: 0.2,
      playfulness: -0.8,
      warmth: -1.5,
      guard: 2,
    });
  });

  it('lands nothing more when it was circumstance', () => {
    expect(
      whatLands(
        { ...failed('circumstance'), revises: failed('unknown') },
        agreed,
      ),
    ).toBeNull();
  });

  it('lands nothing for a verdict superseded by a better one', () => {
    expect(
      whatLands({ ...failed('unknown'), superseded: true }, agreed),
    ).toBeNull();
  });

  it('lands in full when there is nothing before it, as it always did', () => {
    expect(whatLands(failed('actor'), agreed)).toEqual({ feeling: 'let_down' });
    expect(whatLands(failed('unknown'), agreed)).toEqual({
      feeling: 'wanted_and_missed',
    });
  });

  it('is her own failure revised the same way', () => {
    expect(
      whatLands({ ...failed('actor'), revises: failed('unknown') }, hers),
    ).toEqual({ before: 'own_slip', after: 'own_promise_broken' });
  });

  it('softens when blame is corrected to circumstance', () => {
    const before = feelAboutExpectation(
      settled(),
      'let_down',
      1,
      config,
      her,
      0,
    );
    const after = feelRevision(
      before,
      'let_down',
      'wanted_and_missed',
      1,
      config,
      her,
      0,
    );
    expect(after.warmth).toBeGreaterThan(before.warmth);
    expect(after.guard).toBeLessThan(before.guard);
  });

  it('ends close to where the informed verdict alone would have put her', () => {
    const informed = feelAboutExpectation(
      settled(),
      'let_down',
      1,
      config,
      her,
      0,
    );
    const disappointed = feelAboutExpectation(
      settled(),
      'wanted_and_missed',
      1,
      config,
      her,
      0,
    );
    const revised = feelRevision(
      disappointed,
      'wanted_and_missed',
      'let_down',
      1,
      config,
      her,
      0,
    );
    const twice = feelAboutExpectation(
      disappointed,
      'let_down',
      1,
      config,
      her,
      0,
    );
    for (const axis of ['valence', 'warmth', 'guard', 'frustration'] as const) {
      expect(Math.abs(revised[axis] - informed[axis])).toBeLessThan(1);
    }
    expect(Math.abs(twice.valence - informed.valence)).toBeGreaterThan(
      Math.abs(revised.valence - informed.valence),
    );
  });
});
