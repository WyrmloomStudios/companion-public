import {
  buildReflectionBlock,
  MIN_TURNS,
  buildOwnedPrompt,
  ownedFrom,
  OWNING,
  OWNS_FROM,
  OWNS_MORE,
  ownsIt,
  REFLECTED_COOLDOWN_MS,
  reflectionToShow,
  shortWithThem,
  TurnMood,
} from './reflection';

const NOW = new Date('2026-10-14T20:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60 * 1000);

function turns(n: number, frustration: number, every = 6): TurnMood[] {
  return Array.from({ length: n }, (_unused, i) => ({
    frustration,
    at: hoursAgo(i * every + 1),
  }));
}

describe('whether she has been short with them', () => {
  it('finds most of a week of sharp turns', () => {
    expect(shortWithThem(turns(10, 75), 50, NOW)).toEqual({
      sharp: 10,
      days: 3,
    });
  });

  it('measures sharp against her own resting frustration', () => {
    expect(shortWithThem(turns(10, 75), 60, NOW)).toBeNull();
  });

  it('does not read one bad evening as a pattern', () => {
    expect(shortWithThem(turns(10, 80, 0.2), 50, NOW)).toBeNull();
  });

  it('does not read a few sharp turns among many as one', () => {
    const week = [...turns(6, 80, 20), ...turns(12, 50, 9)];
    expect(shortWithThem(week, 50, NOW)).toBeNull();
  });

  it('wants enough turns to say anything', () => {
    expect(shortWithThem(turns(MIN_TURNS - 1, 90), 50, NOW)).toBeNull();
  });

  it('only looks at the last week', () => {
    const old = turns(10, 85).map((t) => ({
      ...t,
      at: new Date(t.at!.getTime() - 8 * 24 * 60 * 60 * 1000),
    }));
    expect(shortWithThem(old, 50, NOW)).toBeNull();
  });

  it('skips rows with nothing recorded', () => {
    const rows: TurnMood[] = [
      ...turns(10, 75),
      { frustration: null, at: hoursAgo(2) },
      { frustration: 90, at: null },
    ];
    expect(shortWithThem(rows, 50, NOW)?.sharp).toBe(10);
  });
});

describe('when it is shown', () => {
  const pattern = { sharp: 8, days: 3 };
  const base = {
    pattern,
    reflectedAt: null,
    now: NOW,
    distress: 0,
    estrangement: 0,
  };

  it('shows a pattern she has not reflected on', () => {
    expect(reflectionToShow(base)).toBe(pattern);
  });

  it('is quiet for a few days once shown', () => {
    expect(reflectionToShow({ ...base, reflectedAt: hoursAgo(24) })).toBeNull();
    expect(
      reflectionToShow({
        ...base,
        reflectedAt: new Date(NOW.getTime() - REFLECTED_COOLDOWN_MS - 1),
      }),
    ).toBe(pattern);
  });

  it('says nothing of hers over their distress', () => {
    expect(reflectionToShow({ ...base, distress: 40 })).toBeNull();
  });

  it('does not read frustration with somebody she is estranged from as her habit', () => {
    expect(reflectionToShow({ ...base, estrangement: 0.5 })).toBeNull();
  });
});

describe('the line', () => {
  it('is nothing without a pattern', () => {
    expect(buildReflectionBlock(null)).toBe('');
  });

  it('says the span in buckets, so the cached prefix holds', () => {
    expect(buildReflectionBlock({ sharp: 6, days: 2 })).toContain(
      'the last few days',
    );
    expect(buildReflectionBlock({ sharp: 12, days: 5 })).toContain(
      'most of this week',
    );
    expect(buildReflectionBlock({ sharp: 6, days: 2 })).toBe(
      buildReflectionBlock({ sharp: 7, days: 3 }),
    );
  });

  it('is a fact about her, with no instruction and no gendered word', () => {
    const line = buildReflectionBlock({ sharp: 8, days: 3 });
    expect(line).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
    expect(line).not.toMatch(
      /\b(should|must|say|tell|mention|apologi[sz]e|don't|do not|never)\b/i,
    );
  });
});

describe('whether she owns up', () => {
  const rate = (empathy: number) => {
    let owned = 0;
    const tries = 4000;
    for (let i = 0; i < tries; i++) {
      if (ownsIt(`pair:${i}`, `2026-10-${(i % 28) + 1}`, empathy)) owned += 1;
    }
    return owned / tries;
  };

  it('is a base rate in code, more often the more others reach her, never always', () => {
    expect(rate(0)).toBeCloseTo(OWNS_FROM, 1);
    expect(rate(1)).toBeCloseTo(OWNS_FROM + OWNS_MORE, 1);
    expect(rate(1)).toBeLessThan(0.85);
    expect(rate(0.5)).toBeGreaterThan(rate(0));
  });

  it('is the same however often a day asks', () => {
    for (let i = 0; i < 50; i++) {
      const once = ownsIt(`pair:${i}`, '2026-10-15', 0.6);
      expect(ownsIt(`pair:${i}`, '2026-10-15', 0.6)).toBe(once);
    }
  });

  it('reads an empathy out of range as its nearest end', () => {
    for (let i = 0; i < 50; i++) {
      expect(ownsIt(`pair:${i}`, '2026-10-15', 7)).toBe(
        ownsIt(`pair:${i}`, '2026-10-15', 1),
      );
      expect(ownsIt(`pair:${i}`, '2026-10-15', -3)).toBe(
        ownsIt(`pair:${i}`, '2026-10-15', 0),
      );
    }
  });
});

describe('whether she owned it', () => {
  it('asks the judgement only of a reply that could be owning up', () => {
    for (const owning of [
      "real quick, i know i've been snappy with you this week",
      'Listen, I have been short with you lately. Sharper than I meant.',
      "sorry i've been such a mood all week, it's not you",
      'my bad for being cranky the last few days',
    ]) {
      expect(OWNING.test(owning)).toBe(true);
    }
    for (const day of [
      'hit snooze like four times and did my makeup at a red light',
      'Made a client redo three months of invoices this morning.',
    ]) {
      expect(OWNING.test(day)).toBe(false);
    }
  });

  it('asks with what she said and what owning up means', () => {
    const prompt = buildOwnedPrompt('  sorry, been a mood  ');
    expect(prompt).toContain('sorry, been a mood');
    expect(prompt).toMatch(/An apology for something else/);
    expect(prompt).not.toMatch(/\b(she|her|hers|he|him|his)\b/i);
  });

  it('reads the answer, and an unreadable one as still due', () => {
    expect(ownedFrom('{"owned": true}')).toBe(true);
    expect(ownedFrom('```json\n{"owned": true}\n```')).toBe(true);
    expect(ownedFrom('{"owned": false}')).toBe(false);
    expect(ownedFrom('{"owned": "yes"}')).toBe(false);
    expect(ownedFrom('')).toBe(false);
  });
});
