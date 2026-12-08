import { needsThinking, TurnToAnswer } from './routing';

const smallTalk: TurnToAnswer = {
  signals: {
    hostility: 5,
    distress: 5,
    contrition: 0,
    affection: 10,
    levity: 15,
    desire: 0,
    engagement: 50,
    directedAsk: 0,
    grievance: 0,
    disclosure: 10,
    observed: true,
  },

  appraisal: {
    bid: 'none',
    register: 'unclear',
    confidence: 0,
    source: 'skipped',
  },
};

const turn = (over: Partial<TurnToAnswer>): TurnToAnswer => ({
  signals: { ...smallTalk.signals, ...(over.signals ?? {}) },
  appraisal: { ...smallTalk.appraisal, ...(over.appraisal ?? {}) },
});

describe('the fast path', () => {
  it('takes it for ordinary conversation', () => {
    expect(needsThinking(smallTalk)).toBe(false);
  });

  it('trusts a skipped appraisal despite it looking uncertain', () => {
    expect(needsThinking(smallTalk)).toBe(false);
    expect(smallTalk.appraisal.register).toBe('unclear');
    expect(smallTalk.appraisal.confidence).toBe(0);
  });
});

describe('when she should think about it', () => {
  it('anyone doing anything to her', () => {
    for (const bid of [
      'attack',
      'apology',
      'support_seeking',
      'affection',
      'flirtation',
      'withdrawal',
      'gratitude',
    ] as const) {
      expect(
        needsThinking(
          turn({ appraisal: { ...smallTalk.appraisal, source: 'llm', bid } }),
        ),
      ).toBe(true);
    }
  });

  it('anything that might not be meant', () => {
    expect(
      needsThinking(
        turn({
          appraisal: {
            ...smallTalk.appraisal,
            source: 'llm',
            register: 'unclear',
          },
        }),
      ),
    ).toBe(true);
    expect(
      needsThinking(
        turn({
          appraisal: {
            ...smallTalk.appraisal,
            source: 'llm',
            register: 'playful',
          },
        }),
      ),
    ).toBe(true);
  });

  it('an appraisal it does not stand behind', () => {
    expect(
      needsThinking(
        turn({
          appraisal: { ...smallTalk.appraisal, source: 'llm', confidence: 0.3 },
        }),
      ),
    ).toBe(true);
  });

  it('someone raw, even with nothing asked of her', () => {
    expect(
      needsThinking(turn({ signals: { ...smallTalk.signals, distress: 60 } })),
    ).toBe(true);
    expect(
      needsThinking(turn({ signals: { ...smallTalk.signals, hostility: 55 } })),
    ).toBe(true);
  });
});

describe('when it could not read the turn at all', () => {
  it('thinks rather than guesses when the classifier did not run', () => {
    expect(
      needsThinking(
        turn({ signals: { ...smallTalk.signals, observed: false } }),
      ),
    ).toBe(true);
  });

  it('and distinguishes a failed appraisal from a skipped one', () => {
    expect(
      needsThinking(
        turn({ appraisal: { ...smallTalk.appraisal, source: 'failed' } }),
      ),
    ).toBe(true);
    expect(
      needsThinking(
        turn({ appraisal: { ...smallTalk.appraisal, source: 'skipped' } }),
      ),
    ).toBe(false);
  });
});

describe('somebody in pain, which the appraiser skips by design', () => {
  it('still thinks about it', () => {
    const venting = turn({
      signals: { ...smallTalk.signals, distress: 70, disclosure: 60 },
      appraisal: {
        bid: 'none',
        register: 'unclear',
        confidence: 0,
        source: 'skipped',
      },
    });

    expect(needsThinking(venting)).toBe(true);
  });
});
