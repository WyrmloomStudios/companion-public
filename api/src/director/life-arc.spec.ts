import { LifeFact } from '../life/life';
import {
  ACTIVE_DAYS,
  allowedLifeStatuses,
  BREWING_DAYS,
  buildLifeArcPrompt,
  daysSince,
  isStaleLifeArc,
  latelyLines,
  LIFE_ARC_MAX_DAYS,
  lifeArcGuidance,
  MIN_STAGE_DAYS,
  RESOLVING_DAYS,
  LIFE_ARC_CHANCE,
  LIFE_ARC_GAP_DAYS,
  mayStartLifeArc,
  rollsTonight,
  toLifeArc,
} from './life-arc';

const fact = (detail: string): LifeFact => ({
  id: detail,
  kind: 'life',
  subject: 'x',
  detail,
  startedAt: null,
  endedAt: null,
  endReason: null,
  startedBy: null,
  endedBy: null,
});

describe('buildLifeArcPrompt', () => {
  const prompt = buildLifeArcPrompt({
    name: 'Sap',
    identity: 'a 24-year-old living in Denver',
    life: [fact('You work at a clothing store in Denver.')],
    arcs: [{ title: 'Settling in', status: 'ACTIVE' }],
    today: '2026-10-04',
  });

  it('shows her life, numbered, and what is already under way', () => {
    expect(prompt).toContain(
      '1. [life] You work at a clothing store in Denver.',
    );
    expect(prompt).toContain('- Settling in (ACTIVE)');
    expect(prompt).toContain('Today is 2026-10-04.');
  });

  it('makes nothing the normal answer', () => {
    expect(prompt).toMatch(/Most of the time nothing new has started/);
    expect(prompt).toContain('{ "started": false }');
  });

  it('names areas, never a ready-made event', () => {
    expect(prompt).not.toMatch(/fired|laid off|lose (your|their) job|breakup/i);
  });

  it('keeps the relationship out of it', () => {
    expect(prompt).toMatch(/must not be about the person they talk to/);
  });
});

describe('toLifeArc', () => {
  it('reads something that started', () => {
    expect(
      toLifeArc({
        started: true,
        title: 'Rent going up',
        description: 'Your landlord sent a notice.',
        emotionalWeight: 4,
      }),
    ).toEqual({
      title: 'Rent going up',
      description: 'Your landlord sent a notice.',
      emotionalWeight: 4,
    });
  });

  it.each([
    ['nothing started', { started: false }],
    [
      'started not literally true',
      { started: 'yes', title: 'a', description: 'b', emotionalWeight: 3 },
    ],
    ['no description', { started: true, title: 'a', emotionalWeight: 3 }],
    [
      'no weight',
      { started: true, title: 'a', description: 'b', emotionalWeight: 'heavy' },
    ],
    ['not an object', null],
  ])('is null for %s', (_label, value) => {
    expect(toLifeArc(value)).toBeNull();
  });
});

describe('rollsTonight', () => {
  it('lands under the chance and not over it', () => {
    expect(rollsTonight(LIFE_ARC_CHANCE - 0.01)).toBe(true);
    expect(rollsTonight(LIFE_ARC_CHANCE)).toBe(false);
  });
});

describe('rarity', () => {
  const NOW = new Date('2026-10-04T00:00:00Z');
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

  it('lets a quiet life start something', () => {
    expect(mayStartLifeArc([], NOW)).toBe(true);
  });

  it('holds one of her own arcs at a time', () => {
    expect(
      mayStartLifeArc([{ status: 'ACTIVE', startedAt: daysAgo(60) }], NOW),
    ).toBe(false);
  });

  it('waits out the gap after the last one, even once it resolved', () => {
    expect(
      mayStartLifeArc(
        [{ status: 'RESOLVED', startedAt: daysAgo(LIFE_ARC_GAP_DAYS - 1) }],
        NOW,
      ),
    ).toBe(false);
    expect(
      mayStartLifeArc(
        [{ status: 'RESOLVED', startedAt: daysAgo(LIFE_ARC_GAP_DAYS + 1) }],
        NOW,
      ),
    ).toBe(true);
  });

  it('caps a year of nightly yeses at one start per gap', () => {
    const own: { status: string; startedAt: Date }[] = [];
    for (let day = 365; day >= 0; day--) {
      const now = daysAgo(day);
      if (mayStartLifeArc(own, now))
        own.push({ status: 'RESOLVED', startedAt: now });
    }
    expect(own.length).toBeLessThanOrEqual(Math.ceil(366 / LIFE_ARC_GAP_DAYS));
  });

  it('tells the next one what just happened, newest first', () => {
    const lines = latelyLines(
      [
        fact('You work at a clothing store in Denver.'),
        {
          ...fact('You work at Store A.'),
          endedAt: daysAgo(3),
          endReason: 'ended',
        },
        {
          ...fact('You were never a nurse.'),
          endedAt: daysAgo(2),
          endReason: 'corrected',
        },
      ],
      [
        {
          title: 'Trouble at the store',
          status: 'RESOLVED',
          startedAt: daysAgo(10),
        },
      ],
      NOW,
    );
    expect(lines).toEqual([
      'No longer: You work at Store A. (ended 3 days ago)',
      'Trouble at the store (began 10 days ago, resolved)',
    ]);
  });
});

describe('her own arcs move with time', () => {
  const NOW = new Date('2026-10-04T00:00:00Z');
  const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

  it('counts whole days', () => {
    expect(daysSince(daysAgo(3), NOW)).toBe(3);
    expect(daysSince(NOW, daysAgo(1))).toBe(0);
  });

  it('lets one fizzle once it has been open too long', () => {
    const arc = { origin: 'life', status: 'BREWING' };
    expect(
      isStaleLifeArc({ ...arc, startedAt: daysAgo(LIFE_ARC_MAX_DAYS) }, NOW),
    ).toBe(false);
    expect(
      isStaleLifeArc(
        { ...arc, startedAt: daysAgo(LIFE_ARC_MAX_DAYS + 1) },
        NOW,
      ),
    ).toBe(true);
  });

  it('never fizzles a relationship arc or a finished one', () => {
    const old = daysAgo(LIFE_ARC_MAX_DAYS + 30);
    expect(
      isStaleLifeArc(
        { origin: 'relationship', status: 'BREWING', startedAt: old },
        NOW,
      ),
    ).toBe(false);
    expect(
      isStaleLifeArc(
        { origin: 'life', status: 'RESOLVED', startedAt: old },
        NOW,
      ),
    ).toBe(false);
  });

  it('judges by time passing, not by the relationship', () => {
    const guidance = lifeArcGuidance(12, ['ACTIVE', 'RESOLVED', 'INTERRUPTED']);
    expect(guidance).toContain('It began 12 days ago.');
    expect(guidance).toMatch(/moves on its own/);
    expect(guidance).toMatch(/INTERRUPTED: it fizzled/);
    expect(guidance).not.toMatch(/trust|closeness|relationship state/i);
  });

  it('offers only the statuses still allowed', () => {
    const guidance = lifeArcGuidance(12, ['ACTIVE', 'RESOLVED', 'INTERRUPTED']);
    expect(guidance).not.toMatch(/BREWING/);
    expect(guidance).not.toMatch(/still genuinely unfolding/);
  });

  it('takes "not yet" off the menu as time passes', () => {
    expect(allowedLifeStatuses('BREWING', BREWING_DAYS - 1)).toContain(
      'BREWING',
    );
    expect(allowedLifeStatuses('BREWING', BREWING_DAYS)).toEqual([
      'ACTIVE',
      'RESOLVED',
      'INTERRUPTED',
    ]);
    expect(allowedLifeStatuses('ACTIVE', ACTIVE_DAYS)).not.toContain('ACTIVE');
    expect(allowedLifeStatuses('RESOLVING', RESOLVING_DAYS)).toEqual([
      'RESOLVED',
      'INTERRUPTED',
    ]);
  });

  it('leaves both outcomes open once a stage has had its time', () => {
    for (const status of ['BREWING', 'ACTIVE', 'RESOLVING']) {
      for (const days of [MIN_STAGE_DAYS, 10, 30, 60]) {
        expect(allowedLifeStatuses(status, days)).toEqual(
          expect.arrayContaining(['RESOLVED', 'INTERRUPTED']),
        );
      }
    }
  });
});

describe('her own arcs take the time they take', () => {
  it('holds each stage for a minimum, but lets it fizzle', () => {
    expect(allowedLifeStatuses('BREWING', 1, 1)).toEqual([
      'BREWING',
      'INTERRUPTED',
    ]);
    expect(allowedLifeStatuses('ACTIVE', 5, MIN_STAGE_DAYS - 1)).toEqual([
      'ACTIVE',
      'INTERRUPTED',
    ]);
    expect(allowedLifeStatuses('ACTIVE', 5, MIN_STAGE_DAYS)).toContain(
      'RESOLVING',
    );
  });

  it('puts floated-to-settled at least three stages of the minimum apart', () => {
    let status = 'BREWING';
    let entered = 0;
    let day = 0;
    while (!['RESOLVED', 'INTERRUPTED'].includes(status)) {
      const menu = allowedLifeStatuses(status, day, day - entered);
      const next = ['RESOLVING', 'ACTIVE'].find(
        (s) => menu.includes(s) && s !== status,
      );
      if (next) {
        status = next;
        entered = day;
      } else if (status === 'RESOLVING' && menu.includes('RESOLVED')) {
        status = 'RESOLVED';
      }
      day += 1;
    }
    expect(day - 1).toBeGreaterThanOrEqual(3 * MIN_STAGE_DAYS);
  });

  it('lets a deadline win over the minimum', () => {
    expect(allowedLifeStatuses('ACTIVE', ACTIVE_DAYS, 1)).not.toContain(
      'ACTIVE',
    );
  });
});
