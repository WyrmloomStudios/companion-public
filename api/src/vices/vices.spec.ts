import {
  cueToday,
  CUE_SHARE,
  viceLine,
  vicesOf,
  viceToday,
} from '../director/daily-events';
import {
  consequenceAt,
  DailyEventGenerator,
  toGeneratedEvent,
} from '../director/generators/daily-event.generator';
import { TEMPERAMENTS } from '../emotion/temperament';
import { COMPANION_PERSONAS } from '../companions/companion-persona';
import { cueHeldBack, cueLine, viceScale } from './vices';

const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const days = Array.from({ length: 400 }, (_, i) =>
  new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
);

describe('the flaws as authored', () => {
  const all = Object.entries(COMPANION_PERSONAS).flatMap(([name, p]) =>
    vicesOf(p.vices).map((v) => ({ name, ...v })),
  );

  it('have ids, say what they leave, and are written for any companion', () => {
    expect(all.length).toBeGreaterThanOrEqual(17);
    expect(new Set(all.map((v) => v.id)).size).toBe(all.length);
    for (const v of all) {
      expect(['regret', 'none']).toContain(v.feels);
      expect(v.text).not.toMatch(GENDERED);
      if (v.withThem) expect(v.withThem).not.toMatch(GENDERED);
      expect(`${v.text} ${v.withThem ?? ''}`).not.toContain('—');
    }
  });

  it('show with them only where the flaw is about other people', () => {
    const shown = all.filter((v) => v.withThem).map((v) => v.id);
    expect(shown.sort()).toEqual(
      [
        'akiko-agrees',
        'brielle-late',
        'dawn-stirs',
        'ember-runs-lives',
        'hannah-fine',
        'paloma-snaps',
      ].sort(),
    );
  });

  it('keep the boundaries the rest of her prompt keeps', () => {
    const akiko = all.find((v) => v.id === 'akiko-agrees');
    expect(akiko?.withThem).toContain('never anything you do not want');
    const brielle = all.find((v) => v.id === 'brielle-late');
    expect(brielle?.withThem).toContain(
      'do not pretend something failed to send',
    );
    const ember = all.find((v) => v.id === 'ember-runs-lives');
    expect(ember?.withThem).toContain('not something they owe you');
  });

  it('read a plain string as a vice, with an id from its words', () => {
    const [v] = vicesOf(['You run late.']);
    expect(v).toMatchObject({ text: 'You run late.', feels: 'regret' });
    expect(vicesOf(['You run late.'])[0].id).toBe(v.id);
  });
});

describe('the day a flaw shows with them', () => {
  const vice = { id: 'paloma-snaps', text: 'You snap.', withThem: 'Short.' };

  it('is drawn per pair and day, about half the days that show it', () => {
    const offered = days.filter((d) => cueToday('u1', 'c1', d, vice)).length;
    expect(offered / days.length).toBeGreaterThan(CUE_SHARE - 0.1);
    expect(offered / days.length).toBeLessThan(CUE_SHARE + 0.1);
    expect(cueToday('u1', 'c1', days[3], vice)).toBe(
      cueToday('u1', 'c1', days[3], vice),
    );
  });

  it('is never drawn for a flaw that is only hers', () => {
    expect(
      days.some((d) =>
        cueToday('u1', 'c1', d, { id: 'x', text: 'You spend.' }),
      ),
    ).toBe(false);
  });

  it('is held back whenever something between them is raw', () => {
    const calm = {
      distress: 0,
      estranged: 0,
      hurtOpen: false,
      grudgeHeld: false,
      arguing: false,
      fightLive: false,
      pressed: false,
    };
    expect(cueHeldBack(calm)).toBeNull();
    expect(cueHeldBack({ ...calm, distress: 40 })).toBe('struggling');
    expect(cueHeldBack({ ...calm, distress: NaN })).toBe('no distress reading');
    expect(cueHeldBack({ ...calm, estranged: 0.4 })).toBe('estranged');
    expect(cueHeldBack({ ...calm, hurtOpen: true })).toBe('a hurt is open');
    expect(cueHeldBack({ ...calm, grudgeHeld: true })).toBe('a grudge is held');
    expect(cueHeldBack({ ...calm, arguing: true })).toBe(
      'an argument is in play',
    );
    expect(cueHeldBack({ ...calm, fightLive: true })).toBe('a fight is live');
    expect(cueHeldBack({ ...calm, pressed: true })).toBe('being pressed');
  });

  it('says it shows in this reply, small, and not their doing', () => {
    const line = cueLine('Tired and sore today, you are shorter with them.');
    expect(line).toContain('TODAY, WITH THEM:');

    expect(line).toContain('Let it show in this reply');
    expect(line).not.toMatch(/may show|or it may not|tendency/);
    expect(line).toContain('not anything they did');
    expect(line).not.toMatch(/\bthat is real\b/);
    expect(line).not.toMatch(GENDERED);
    expect(line).not.toContain('—');
  });
});

describe("a flaw's cost", () => {
  it('is marked on the one event that shows it, only when said outright', () => {
    expect(
      toGeneratedEvent({ activity: 'You bought a top.', showsFlaw: true })
        ?.showsFlaw,
    ).toBe(true);
    for (const showsFlaw of ['true', 1, 'yes', undefined])
      expect(
        toGeneratedEvent({ activity: 'You bought a top.', showsFlaw })
          ?.showsFlaw,
      ).toBe(false);
    expect(viceLine(vicesOf(['You spend.'])[0])).toContain('"showsFlaw": true');
  });

  it('is asked for in the format on a flaw day, and never on another day', () => {
    const generator = new DailyEventGenerator(
      ...(Array.from(
        { length: 7 },
        () => null,
      ) as never as ConstructorParameters<typeof DailyEventGenerator>),
    );
    const build = (vice: string) =>
      (
        generator as unknown as { buildPrompt: (...a: unknown[]) => string }
      ).buildPrompt(
        {
          name: 'Sap',
          whoIs: 'A retail worker.',
          persona: null,
          life: undefined,
        },
        [],
        [],
        [],
        'UTC',
        '2026-10-14',
        [],
        '',
        '',
        vice,
      );
    const format = (prompt: string) =>
      prompt.slice(prompt.indexOf('Return JSON array only:'));
    expect(format(build(viceLine(vicesOf(['You spend.'])[0])))).toContain(
      '"showsFlaw": true',
    );
    expect(build('')).not.toContain('showsFlaw');
  });

  it('lands at the end of the event, else its start, on her plan clock, else never', () => {
    expect(
      consequenceAt(
        '2026-10-14',
        { from: '13:00', until: '14:30' },
        'America/Denver',
      )?.toISOString(),
    ).toBe('2026-10-14T20:30:00.000Z');
    expect(
      consequenceAt(
        '2026-10-14',
        { from: '13:00', until: null },
        'America/Denver',
      )?.toISOString(),
    ).toBe('2026-10-14T19:00:00.000Z');
    expect(
      consequenceAt(
        '2026-10-14',
        { from: null, until: null },
        'America/Denver',
      ),
    ).toBeNull();

    expect(
      consequenceAt(
        '2026-10-14',
        { from: '23:00', until: '00:30' },
        'America/Denver',
      )?.toISOString(),
    ).toBe('2026-10-15T06:30:00.000Z');
  });

  it('is small, and smaller for somebody who shrugs setbacks off', () => {
    const raw = viceScale(10, TEMPERAMENTS.Brielle);
    const steady = viceScale(10, TEMPERAMENTS.Andrea);

    expect(viceScale(10, TEMPERAMENTS.Brielle)).toBe(
      viceScale(4, TEMPERAMENTS.Brielle),
    );
    expect(raw).toBeLessThan(1);
    expect(
      TEMPERAMENTS.Brielle.setbackSensitivity >
        TEMPERAMENTS.Andrea.setbackSensitivity
        ? raw > steady
        : raw <= steady,
    ).toBe(true);
  });

  it('comes on a day that shows the flaw, picked the same way every time', () => {
    const vices = vicesOf(['You spend.', 'You run late.']);
    const shown = days.filter((d) => viceToday('c1', d, vices));
    expect(shown.length).toBeGreaterThan(0);
    expect(viceToday('c1', shown[0], vices)).toEqual(
      viceToday('c1', shown[0], vices),
    );
  });
});
