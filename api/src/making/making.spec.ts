import { COMPANION_PERSONAS } from '../companions/companion-persona';
import { PlanBlock } from '../director/daily-events';
import {
  buildMakingBlock,
  gapsIn,
  makingDayLine,
  MakingView,
  SESSION_MIN,
  SESSION_WEIGHT,
  sessionEvent,
  sessionSlot,
  sessionToday,
  SHOW_CLOSENESS,
  Stance,
  stanceFor,
} from './making';
import { WORTH_A_MESSAGE } from '../initiation/initiation.decide';

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const block = (
  dayOfWeek: string,
  startTime: string,
  endTime: string,
  activity = 'Busy',
): PlanBlock => ({
  dayOfWeek,
  startTime,
  endTime,
  activity,
  isRecurring: true,
});

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

describe('what they make, as authored', () => {
  const crafts = Object.entries(COMPANION_PERSONAS).flatMap(([name, p]) =>
    (p.makes ?? []).map((c) => ({ name, ...c })),
  );

  it('is written for any companion, at a level, with a pace', () => {
    expect(crafts.length).toBe(10);
    expect(new Set(crafts.map((c) => c.id)).size).toBe(crafts.length);
    for (const c of crafts) {
      expect(`${c.label} ${c.what} ${c.skill}`).not.toMatch(GENDERED);
      expect(`${c.what} ${c.skill}`).not.toContain('—');
      expect(['proud', 'shy']).toContain(c.shows);
      expect(c.perWeek).toBeGreaterThanOrEqual(1);
      expect(c.perWeek).toBeLessThanOrEqual(3);
    }
  });

  it('leaves out whoever makes nothing in the open', () => {
    for (const name of [
      'Sap',
      'Theo',
      'Andrea',
      'Nour',
      'Dawn',
      'Brielle',
      'Imogen',
    ])
      expect(COMPANION_PERSONAS[name].makes ?? []).toEqual([]);
  });
});

describe('the days she works on it', () => {
  const days = Array.from({ length: 700 }, (_u, i) =>
    new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10),
  );

  it('come as often as she does it, the same every time', () => {
    const craft = { id: 'x', perWeek: 2 };
    const worked = days.filter((d) => sessionToday('u', 'c', d, craft)).length;
    expect(worked / days.length).toBeGreaterThan(2 / 7 - 0.05);
    expect(worked / days.length).toBeLessThan(2 / 7 + 0.05);
    expect(sessionToday('u', 'c', days[5], craft)).toBe(
      sessionToday('u', 'c', days[5], craft),
    );
  });

  it('differ between people she knows', () => {
    const craft = { id: 'x', perWeek: 3 };
    const pattern = (u: string) =>
      days
        .slice(0, 40)
        .map((d) => (sessionToday(u, 'c', d, craft) ? 1 : 0))
        .join('');
    expect(pattern('u1')).not.toBe(pattern('u2'));
  });
});

describe('room in her day', () => {
  it('is what her plan leaves empty, the night before included', () => {
    const plan = [
      block('MONDAY', '22:00', '06:00', 'Asleep'),
      block('TUESDAY', '09:00', '17:00', 'Work'),
      block('TUESDAY', '23:00', '07:00', 'Asleep'),
    ];
    expect(gapsIn(plan, 'TUESDAY')).toEqual([
      [6 * 60, 9 * 60],
      [17 * 60, 23 * 60],
    ]);
  });

  it('puts a session in the evening when there is one, clear of a meeting', () => {
    const plan = [
      block('MONDAY', '23:00', '07:00', 'Asleep'),
      block('TUESDAY', '09:00', '17:00', 'Work'),
    ];
    const slot = sessionSlot(plan, 'TUESDAY', 'k');
    expect(slot).not.toBeNull();
    const from = minutes(slot!.from);
    const until = minutes(slot!.until);
    expect(from).toBeGreaterThanOrEqual(17 * 60);
    expect(until - from).toBeGreaterThanOrEqual(SESSION_MIN);
    expect(until).toBeLessThanOrEqual(23 * 60 + 30);
    expect(sessionSlot(plan, 'TUESDAY', 'k')).toEqual(slot);

    const met = sessionSlot(plan, 'TUESDAY', 'k', [19 * 60]);
    expect(met).not.toBeNull();
    const clear =
      minutes(met!.until) <= 18 * 60 || minutes(met!.from) >= 20 * 60;
    expect(clear).toBe(true);

    expect(
      sessionSlot(plan, 'TUESDAY', 'k', [18 * 60, 20 * 60, 22 * 60]),
    ).toBeNull();
  });

  it('is none when the day is full', () => {
    const plan = [
      block('MONDAY', '23:00', '07:00', 'Asleep'),
      block('TUESDAY', '07:00', '23:00', 'Double shift'),
    ];
    expect(sessionSlot(plan, 'TUESDAY', 'k')).toBeNull();
  });
});

describe('whether she shows it', () => {
  const visible = (over: Record<string, unknown> = {}) => ({
    pride: 'pleased' as const,
    shownAt: null,
    offeredAt: null,
    ...over,
  });
  const at = (over: Partial<Parameters<typeof stanceFor>[0]> = {}) =>
    stanceFor({
      visible: visible(),
      shows: 'proud',
      trust: 0.6,
      closeness: 40,
      heldBack: null,
      ...over,
    });

  it('wants them to see work she is pleased with, once a draft', () => {
    expect(at()).toEqual({ stance: 'wants-to-show', tool: true, offer: true });
    expect(at({ visible: visible({ offeredAt: new Date() }) })).toEqual({
      stance: 'if-asked',
      tool: true,
      offer: false,
    });
  });

  it('keeps even good work close when that is how she is, until asked', () => {
    expect(at({ shows: 'shy' })).toEqual({
      stance: 'if-asked',
      tool: true,
      offer: false,
    });
  });

  it('does not push it over anything raw between them', () => {
    expect(at({ heldBack: 'a fight is live' }).stance).toBe('if-asked');
  });

  it('does not show it when unhappy, not close enough, or already shown', () => {
    expect(at({ visible: visible({ pride: 'unhappy' }) }).tool).toBe(false);
    expect(at({ trust: SHOW_CLOSENESS.proud.trust - 0.01 })).toEqual({
      stance: 'not-close',
      tool: false,
      offer: false,
    });
    expect(
      at({ shows: 'shy', trust: SHOW_CLOSENESS.shy.trust - 0.01 }).stance,
    ).toBe('not-close');

    expect(
      at({ trust: 0.5, closeness: SHOW_CLOSENESS.proud.closeness - 1 }).stance,
    ).toBe('not-close');
    expect(
      at({ shows: 'shy', closeness: SHOW_CLOSENESS.shy.closeness - 1 }).stance,
    ).toBe('not-close');
    expect(
      at({ trust: 0.5, closeness: SHOW_CLOSENESS.proud.closeness }).tool,
    ).toBe(true);
    expect(at({ trust: NaN }).stance).toBe('not-close');
    expect(at({ visible: visible({ shownAt: new Date() }) }).stance).toBe(
      'seen',
    );
    expect(at({ visible: null }).stance).toBe('starting');
  });
});

describe('what she is making, in her prompt', () => {
  const now = new Date('2026-10-18T20:00:00Z');
  const view: MakingView = {
    title: 'Mole negro',
    premise: "abuela's, written down at last",
    finishedAt: null,
    sessions: 2,
    lastWorkedAt: new Date('2026-10-17T20:00:00Z'),
    visible: {
      pride: 'unsure',
      take: 'You think the chile step is still vague.',
      shownAt: null,
      offeredAt: null,
    },
  };
  const stances: Stance[] = [
    'starting',
    'not-close',
    'seen',
    'unhappy',
    'wants-to-show',
    'if-asked',
  ];

  it('says what it is, how far, and what she thinks of it', () => {
    const block = buildMakingBlock(view, 'if-asked', now, 'UTC');
    expect(block).toContain("WHAT YOU'RE MAKING");
    expect(block).toContain("Mole negro: abuela's, written down at last");
    expect(block).toContain('2 sessions in; you last worked on it yesterday');
    expect(block).toContain('You think the chile step is still vague.');
    expect(block).toContain('Say it is not finished.');
  });

  it('tells her plainly when she wants them to see it, and never to paste it', () => {
    const block = buildMakingBlock(view, 'wants-to-show', now, 'UTC');
    expect(block).toContain(
      'Show it to them in this reply with show_your_work',
    );
    expect(block).toContain('Never write it out yourself');
    expect(buildMakingBlock(view, 'unhappy', now, 'UTC')).not.toContain(
      'show_your_work',
    );
  });

  it('is written for anybody, with no em dashes, in every stance', () => {
    for (const stance of stances) {
      const block = buildMakingBlock(
        { ...view, title: 'It', premise: null },
        stance,
        now,
        'UTC',
      );
      expect(block).not.toMatch(GENDERED);
      expect(block).not.toContain('—');
    }
    expect(buildMakingBlock(null, 'if-asked', now, 'UTC')).toBe('');
  });
});

describe('a session in her day', () => {
  const craft = { label: 'the set list' };

  it('keeps the day off its time, and off the work on a day without one', () => {
    expect(makingDayLine(craft, { from: '19:00', until: '20:30' })).toContain(
      'From 19:00 to 20:30 you work on the set list',
    );
    expect(makingDayLine(craft, null)).toContain(
      'You do not work on the set list today',
    );
    for (const line of [
      makingDayLine(craft, { from: '19:00', until: '20:30' }),
      makingDayLine(craft, null),
    ])
      expect(line).not.toMatch(GENDERED);
  });

  it('says what she did and nothing of how, too light to text about alone', () => {
    expect(sessionEvent(craft, { from: '19:00', until: '20:30' })).toBe(
      'You spent an hour and a half on the set list.',
    );
    expect(SESSION_WEIGHT).toBeLessThan(WORTH_A_MESSAGE);
  });
});
