import {
  ceilingsFrom,
  decide,
  DEFAULT_CEILINGS,
  SearchKind,
  windowStart,
} from './search-budget';

const NOW = 1_700_000_000_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const spent = (kind: SearchKind, used: number, oldestAgoMs = HOUR) => ({
  kind,
  now: NOW,
  pair: { used, oldestAt: NOW - oldestAgoMs },
  everyone: { used: 0, oldestAt: null },
  ceilings: DEFAULT_CEILINGS,
});

describe('whether they may spend', () => {
  it('lets an ordinary question through', () => {
    expect(decide(spent('asked', 0)).ok).toBe(true);
  });

  it('refuses once the pair has had its allowance', () => {
    const out = decide(spent('asked', DEFAULT_CEILINGS.asked.most));

    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('pair');
  });

  it('holds the two kinds to different numbers', () => {
    expect(decide(spent('asked', 3)).ok).toBe(true);
    expect(decide(spent('curious', 3)).ok).toBe(false);
  });

  it('counts each kind against its own window only', () => {
    expect(
      decide({
        kind: 'curious',
        now: NOW,
        pair: { used: 0, oldestAt: null },
        everyone: { used: 0, oldestAt: null },
        ceilings: DEFAULT_CEILINGS,
      }).ok,
    ).toBe(true);
  });

  it('stops everybody when the system total runs away', () => {
    const out = decide({
      kind: 'asked',
      now: NOW,
      pair: { used: 0, oldestAt: null },
      everyone: {
        used: DEFAULT_CEILINGS.everyone.most,
        oldestAt: NOW - 2 * HOUR,
      },
      ceilings: DEFAULT_CEILINGS,
    });

    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('everyone');
  });

  it('blames the pair before it blames the system', () => {
    const out = decide({
      kind: 'asked',
      now: NOW,
      pair: { used: 999, oldestAt: NOW - HOUR },
      everyone: { used: 999_999, oldestAt: NOW - HOUR },
      ceilings: DEFAULT_CEILINGS,
    });

    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toBe('pair');
  });
});

describe('when to come back', () => {
  it('waits for the oldest one to fall out of the window', () => {
    const out = decide(spent('asked', DEFAULT_CEILINGS.asked.most, 6 * HOUR));

    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.retryAfterMs).toBe(18 * HOUR);
  });

  it('never sends a caller straight back', () => {
    const out = decide(spent('asked', DEFAULT_CEILINGS.asked.most, 5 * DAY));

    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.retryAfterMs).toBeGreaterThan(0);
  });

  it('waits a whole window when it cannot see an oldest', () => {
    const out = decide({
      kind: 'curious',
      now: NOW,
      pair: { used: 99, oldestAt: null },
      everyone: { used: 0, oldestAt: null },
      ceilings: DEFAULT_CEILINGS,
    });

    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.retryAfterMs).toBe(DEFAULT_CEILINGS.curious.windowMs);
    }
  });
});

describe('where a window starts', () => {
  it('is the window before now, per kind', () => {
    expect(windowStart('asked', NOW, DEFAULT_CEILINGS)).toBe(NOW - DAY);
    expect(windowStart('curious', NOW, DEFAULT_CEILINGS)).toBe(NOW - 7 * DAY);
  });
});

describe('reading the ceilings from the environment', () => {
  const env = (values: Record<string, string>) => (key: string) => values[key];

  it('takes what it is given', () => {
    const out = ceilingsFrom(env({ SEARCH_MOST_CURIOUS_PER_WEEK: '7' }));

    expect(out.curious.most).toBe(7);
  });

  it('falls back one value at a time', () => {
    const out = ceilingsFrom(env({ SEARCH_MOST_CURIOUS_PER_WEEK: '7' }));

    expect(out.asked.most).toBe(DEFAULT_CEILINGS.asked.most);
  });

  it('treats zero as stop, not as a typo', () => {
    const said: string[] = [];
    const out = ceilingsFrom(env({ SEARCH_MOST_EVERYONE_PER_DAY: '0' }), (m) =>
      said.push(m),
    );

    expect(out.everyone.most).toBe(0);
    expect(said).toHaveLength(1);

    expect(
      decide({
        kind: 'asked',
        now: NOW,
        pair: { used: 0, oldestAt: null },
        everyone: { used: 0, oldestAt: null },
        ceilings: out,
      }).ok,
    ).toBe(false);
  });

  it('treats an unusable value as unset, and says so', () => {
    const said: string[] = [];
    const out = ceilingsFrom(
      env({
        SEARCH_MOST_CURIOUS_PER_WEEK: 'lots',
        SEARCH_MOST_EVERYONE_PER_DAY: 'unlimited',
      }),
      (m) => said.push(m),
    );

    expect(out.curious.most).toBe(DEFAULT_CEILINGS.curious.most);
    expect(out.everyone.most).toBe(DEFAULT_CEILINGS.everyone.most);
    expect(said).toHaveLength(2);
  });

  it('ignores an empty string, which is what an unset variable expands to', () => {
    const said: string[] = [];
    const out = ceilingsFrom(env({ SEARCH_MOST_ASKED_PER_DAY: '   ' }), (m) =>
      said.push(m),
    );

    expect(out.asked.most).toBe(DEFAULT_CEILINGS.asked.most);

    expect(said).toHaveLength(0);
  });

  it('will not accept a fractional allowance', () => {
    expect(
      ceilingsFrom(env({ SEARCH_MOST_ASKED_PER_DAY: '2.7' })).asked.most,
    ).toBe(2);
  });
});
