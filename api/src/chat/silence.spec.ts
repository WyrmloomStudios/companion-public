import { Appraisal } from '../appraisal/appraisal.types';
import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
} from '../emotion/emotion.engine';
import { EmotionSignals } from '../emotion/emotion.signals';
import { TEMPERAMENTS } from '../emotion/temperament';
import {
  answersAnyway,
  breaksMute,
  decideSilence,
  isStruggling,
  markSilences,
  receiptFor,
  SILENT_TURN,
  silenceChance,
  SilenceInput,
} from './silence';

function signals(over: Partial<EmotionSignals> = {}): EmotionSignals {
  return {
    hostility: 0,
    distress: 0,
    contrition: 0,
    affection: 0,
    levity: 0,
    desire: 0,
    engagement: 50,
    directedAsk: 0,
    grievance: 0,
    disclosure: 0,
    observed: true,
    ...over,
  };
}

function appraisal(over: Partial<Appraisal> = {}): Appraisal {
  return {
    target: 'companion',
    register: 'sincere',
    bid: 'none',
    stance: 'none',
    uptake: 'unclear',
    ask: 'none',
    confidence: 0.9,
    evidence: [],
    source: 'llm',
    ...over,
  };
}

const finished = {
  ...initialState(DEFAULT_EMOTION_CONFIG),
  warmth: 0,
  guard: 100,
  frustration: 95,
  trustScore: 0,
  closeness: 0,
  interactionCount: 21,
};

function input(over: Partial<SilenceInput> = {}): SilenceInput {
  return {
    state: finished,
    signals: signals(),
    appraisal: appraisal(),
    temperament: TEMPERAMENTS.Ember,
    consecutiveSilences: 0,
    roll: 0,
    ...over,
  };
}

describe('when she answers regardless', () => {
  it('answers somebody who is struggling, however finished she is', () => {
    expect(answersAnyway(input({ signals: signals({ distress: 40 }) }))).toBe(
      'they are struggling',
    );

    expect(
      decideSilence(input({ signals: signals({ distress: 40 }), roll: 0 })),
    ).toBeNull();
  });

  it('answers an apology, because that is the way back', () => {
    expect(
      decideSilence(
        input({ appraisal: appraisal({ bid: 'apology' }), roll: 0 }),
      ),
    ).toBeNull();
  });

  it('answers somebody asking for space rather than withholding', () => {
    expect(
      decideSilence(
        input({ appraisal: appraisal({ bid: 'withdrawal' }), roll: 0 }),
      ),
    ).toBeNull();
  });

  it('answers when nothing was read', () => {
    expect(
      decideSilence(input({ signals: signals({ observed: false }), roll: 0 })),
    ).toBeNull();
  });

  it('answers on the third one running', () => {
    expect(
      decideSilence(input({ consecutiveSilences: 2, roll: 0 })),
    ).toBeNull();
    expect(
      decideSilence(input({ consecutiveSilences: 1, roll: 0 })),
    ).not.toBeNull();
  });

  it('answers somebody she has barely spoken to', () => {
    expect(
      decideSilence(
        input({ state: { ...finished, interactionCount: 2 }, roll: 0 }),
      ),
    ).toBeNull();
  });
});

describe('when she might not', () => {
  it('says nothing to somebody she is finished with', () => {
    expect(decideSilence(input({ roll: 0 }))).toBe(
      'the companion is finished with them',
    );
  });

  it('is a chance rather than a rule', () => {
    expect(decideSilence(input({ roll: 0.99 }))).toBeNull();
  });

  it('never considers it for an ordinary relationship', () => {
    const fine = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      interactionCount: 200,
      trustScore: 0.8,
      warmth: 70,
    };
    expect(silenceChance(input({ state: fine }))).toBe(0);
    expect(decideSilence(input({ state: fine, roll: 0 }))).toBeNull();
  });

  it('wants both anger and hostility before an acute silence', () => {
    const cross = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      interactionCount: 40,
      trustScore: 0.6,
      frustration: 90,
    };
    expect(silenceChance(input({ state: cross }))).toBe(0);
    expect(
      silenceChance(
        input({ state: cross, signals: signals({ hostility: 60 }) }),
      ),
    ).toBeGreaterThan(0);
  });

  it('does not count hostility it has explained as somebody being hostile', () => {
    const cross = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      interactionCount: 40,
      trustScore: 0.6,
      closeness: 40,
      frustration: 90,
    };
    const hostile = signals({ hostility: 60 });
    for (const read of [
      appraisal({ target: 'third_party' }),
      appraisal({ bid: 'support_seeking' }),
      appraisal({ register: 'playful' }),
    ])
      expect(
        silenceChance(
          input({ state: cross, signals: hostile, appraisal: read }),
        ),
      ).toBe(0);

    expect(
      silenceChance(
        input({
          state: { ...cross, closeness: 0 },
          signals: hostile,
          appraisal: appraisal({ register: 'playful' }),
        }),
      ),
    ).toBeGreaterThan(0);
  });

  it('is the move of somebody who avoids a fight, not somebody who enjoys one', () => {
    const quiet = silenceChance(input({ temperament: TEMPERAMENTS.Ember }));
    const loud = silenceChance(input({ temperament: TEMPERAMENTS.Maze }));

    expect(quiet).toBeGreaterThan(loud);

    expect(loud).toBeGreaterThan(0);
  });
});

describe('being told she hurt them', () => {
  const ordinary = {
    ...initialState(DEFAULT_EMOTION_CONFIG),
    interactionCount: 40,
    trustScore: 0.6,
  };

  it('is always answered, so she can own it', () => {
    expect(
      answersAnyway(
        input({ state: ordinary, appraisal: appraisal({ repair: 'hurt' }) }),
      ),
    ).toBe('they said the companion hurt them');
  });

  it('not once she is done with them', () => {
    expect(
      answersAnyway(input({ appraisal: appraisal({ repair: 'hurt' }) })),
    ).not.toBe('they said the companion hurt them');
  });
});

describe('somebody trying to come back', () => {
  it('is not ignored on the turns after the apology', () => {
    const justApologised = {
      ...finished,
      recentBids: [{ bid: 'apology' as const, age: 0 }],
    };

    expect(answersAnyway(input({ state: justApologised }))).toBe(
      'they are trying to come back',
    );
    expect(decideSilence(input({ state: justApologised, roll: 0 }))).toBeNull();
  });

  it('does not buy indefinite attention', () => {
    const longAgo = {
      ...finished,
      recentBids: [{ bid: 'apology' as const, age: 40 * 60 * 60 * 1000 }],
    };

    expect(answersAnyway(input({ state: longAgo }))).toBeNull();
  });
});

describe('receipts', () => {
  it('says read when she is awake', () => {
    expect(receiptFor({ drowsiness: 0 })).toBe('read');
    expect(receiptFor({ drowsiness: 0.3 })).toBe('read');
  });

  it('says sent when she is asleep', () => {
    expect(receiptFor({ drowsiness: 0.8 })).toBe('sent');
    expect(receiptFor({ drowsiness: 1 })).toBe('sent');
  });

  it('separates being asleep from choosing not to answer', () => {
    expect(receiptFor({ drowsiness: 1 })).not.toBe(
      receiptFor({ drowsiness: 0 }),
    );
  });
});

describe('markSilences', () => {
  const user = (content: string) => ({ role: 'user', content });
  const her = (content: string | null) => ({ role: 'assistant', content });

  it('leaves an ordinary back-and-forth alone', () => {
    const chat = [user('hey'), her('hey you'), user('how are you')];
    expect(markSilences(chat)).toEqual(chat);
  });

  it('marks the turn she took and said nothing in', () => {
    const marked = markSilences([user('youre worthless'), user('hello?')]);

    expect(marked).toEqual([
      user('youre worthless'),
      her(SILENT_TURN),
      user('hello?'),
    ]);
  });

  it('marks each one separately when she let several go', () => {
    const marked = markSilences([user('a'), user('b'), user('c')]);
    expect(marked.filter((m) => m.content === SILENT_TURN)).toHaveLength(2);
  });

  it('does not claim a failed generation was a decision', () => {
    const marked = markSilences([user('hey'), her(''), user('you there')]);
    expect(marked.some((m) => m.content === SILENT_TURN)).toBe(false);
  });

  it('never marks before the first message', () => {
    expect(markSilences([user('hey')])).toHaveLength(1);
    expect(markSilences([])).toEqual([]);
  });

  it('reads as her own turn, because that is what it was', () => {
    const [, silence] = markSilences([user('a'), user('b')]);
    expect(silence.role).toBe('assistant');
    expect(silence.content).toContain('chose not to reply');
  });
});

describe('when she has them muted', () => {
  const muted = (over: Partial<SilenceInput> = {}) =>
    input({ muted: true, roll: 0.99, ...over });

  it('says nothing, whatever the roll', () => {
    expect(decideSilence(muted())).toBe('the companion has them muted');
  });

  it('is not bound by the two-in-a-row cap', () => {
    expect(decideSilence(muted({ consecutiveSilences: 5 }))).toBe(
      'the companion has them muted',
    );
  });

  it('answers somebody who is struggling, muted or not', () => {
    const struggling = muted({ signals: signals({ distress: 40 }) });
    expect(decideSilence(struggling)).toBeNull();
    expect(isStruggling(struggling.signals)).toBe(true);
  });

  it('answers when distress could not be measured, without lifting the mute', () => {
    const unread = signals({ observed: false });
    expect(decideSilence(muted({ signals: unread }))).toBeNull();
    expect(breaksMute({ signals: unread })).toBe(true);

    expect(isStruggling(unread)).toBe(false);
  });

  it('leaves the message at sent, because she never saw it', () => {
    expect(receiptFor({ drowsiness: 0, muted: true })).toBe('sent');
    expect(receiptFor({ drowsiness: 0 })).toBe('read');
  });
});
