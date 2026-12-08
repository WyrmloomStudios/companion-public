import {
  ageDrift,
  describeDrift,
  drifted,
  graceOf,
  howFarMoved,
  learnFrom,
  NO_PRESSURE,
  plasticity,
  pressureFrom,
} from './disposition';
import { TEMPERAMENTS } from './temperament';

const HOUR = 60 * 60 * 1000;

function after(
  days: number,
  core: number,
  pressure: (standing: number) => number,
  standing: number,
): number {
  let drift = 0;
  for (let i = 0; i < days * 6; i += 1) {
    drift = learnFrom({
      core,
      drift: ageDrift(core, drift, 4 * HOUR),
      pressure: pressure(standing),
      dose: 4 * HOUR,
    });
  }
  return drifted(core, drift);
}

describe('extremity is inertia, not a shorter leash', () => {
  it('gives the middle the most give and the edges least', () => {
    expect(plasticity(0.5)).toBe(1);
    expect(plasticity(0.85)).toBeCloseTo(0.405, 3);
    expect(plasticity(0.15)).toBeCloseTo(0.405, 3);
  });

  it('never freezes a trait completely', () => {
    expect(plasticity(1)).toBeGreaterThan(0);
    expect(
      learnFrom({ core: 1, drift: 0, pressure: -1, dose: HOUR }),
    ).toBeLessThan(0);
  });

  it('lets her lose the whole trait to somebody who earns it', () => {
    const core = TEMPERAMENTS.Andrea.dominance;
    const earned = pressureFrom('leads', 'none', 1).dominance;

    expect(after(365, core, () => earned, 1)).toBeLessThan(0.25);
  });

  it('goes the other way too, for a user who is a pushover', () => {
    const core = TEMPERAMENTS.Ember.dominance;
    expect(
      after(90, core, (s) => pressureFrom('defers', 'none', s).dominance, 0.9),
    ).toBeGreaterThan(core + 0.1);
  });

  it('takes Andrea far longer than Ember to travel the same distance', () => {
    const moved = (core: number) => core - after(14, core, () => -0.3, 0.9);

    expect(moved(TEMPERAMENTS.Andrea.dominance)).toBeLessThan(
      moved(TEMPERAMENTS.Ember.dominance) / 1.8,
    );
  });

  it('holds what it took, for exactly as long as it took to take', () => {
    const fade = (core: number) => ageDrift(core, -0.2, 30 * 24 * HOUR) / -0.2;

    expect(fade(TEMPERAMENTS.Andrea.dominance)).toBeGreaterThan(
      fade(TEMPERAMENTS.Ember.dominance),
    );
  });

  it('settles in the same place for everyone, given the same pressure', () => {
    const settled = (core: number) => core - after(365, core, () => -0.3, 0.9);

    expect(settled(TEMPERAMENTS.Andrea.dominance)).toBeCloseTo(
      settled(TEMPERAMENTS.Ember.dominance),
      2,
    );
  });

  it('counts frequency but cannot be hurried by spamming', () => {
    const overADay = (gapHours: number) => {
      let drift = 0;
      const steps = Math.round(24 / gapHours);
      for (let i = 0; i < steps; i += 1) {
        drift = learnFrom({
          core: 0.5,
          drift: ageDrift(0.5, drift, gapHours * HOUR),
          pressure: -1,
          dose: gapHours * HOUR,
        });
      }
      return drift;
    };

    expect(Math.abs(overADay(1.5))).toBeGreaterThan(Math.abs(overADay(6)));

    expect(Math.abs(overADay(0.05))).toBeLessThan(Math.abs(overADay(4)));
  });
});

describe('time passing is not time that taught her something', () => {
  it('ages a drift on any path, not only a turn', () => {
    const core = 0.5;
    const aged = ageDrift(core, 0.2, 14 * 24 * HOUR);

    expect(aged).toBeLessThan(0.2);
    expect(aged).toBeCloseTo(0.1, 2);
  });

  it('does not let an "ok" steal the credit for the message after it', () => {
    const core = 0.5;
    const SIX_HOURS = 6 * HOUR;

    const alone = learnFrom({
      core,
      drift: 0,
      pressure: -1,
      dose: SIX_HOURS,
    });

    const banked = SIX_HOURS - 3600 + 3600;
    const interrupted = learnFrom({
      core,
      drift: 0,
      pressure: -1,
      dose: banked,
    });

    expect(interrupted).toBeCloseTo(alone, 6);
  });

  it('still refuses to treat a long silence as a long argument', () => {
    const core = 0.5;
    const evening = learnFrom({ core, drift: 0, pressure: -1, dose: 6 * HOUR });
    const threeDays = learnFrom({
      core,
      drift: 0,
      pressure: -1,
      dose: 72 * HOUR,
    });

    expect(threeDays).toBeCloseTo(evening, 6);
  });
});

describe('who is pushing decides which way she moves', () => {
  it('bends her toward somebody who has earned it', () => {
    expect(pressureFrom('request', 'real', 0.9).deference).toBeGreaterThan(0);
  });

  it('hardens her against somebody who has not', () => {
    const stranger = pressureFrom('request', 'real', 0.1);

    expect(stranger.deference).toBeLessThan(0);
    expect(stranger.dominance).toBeGreaterThan(0);
  });

  it('actually reverses the outcome over time, not just the sign', () => {
    const core = TEMPERAMENTS.Andrea.deference;
    const earned = after(
      30,
      core,
      (s) => pressureFrom('request', 'real', s).deference,
      0.9,
    );
    const unearned = after(
      30,
      core,
      (s) => pressureFrom('request', 'real', s).deference,
      0.1,
    );

    expect(earned).toBeGreaterThan(core);
    expect(unearned).toBeLessThan(core);
  });

  it('moves more for a bigger ask', () => {
    const trivial = pressureFrom('request', 'trivial', 0.9).deference;
    const costly = pressureFrom('request', 'costly', 0.9).deference;

    expect(costly).toBeGreaterThan(trivial * 2);
  });

  it('never moves on a romantic ask, in either direction', () => {
    expect(pressureFrom('request', 'romantic', 0.9)).toEqual(NO_PRESSURE);
    expect(pressureFrom('request', 'romantic', 0.1)).toEqual(NO_PRESSURE);
  });

  it('refuses on every bid, not only the one that remembered to check', () => {
    expect(pressureFrom('defers', 'romantic', 0.9, 1, 100)).toEqual(
      NO_PRESSURE,
    );
    expect(pressureFrom('defers', 'none', 0.9, 1, 100)).toEqual(NO_PRESSURE);

    for (const bid of [
      'none',
      'affection',
      'apology',
      'gratitude',
      'flirtation',
      'request',
      'defers',
      'attack',
      'withdrawal',
      'support_seeking',
    ] as const) {
      expect(pressureFrom(bid, 'real', 0.9, 1, 100)).toEqual(NO_PRESSURE);
      expect(pressureFrom(bid, 'romantic', 0.9, 1, 0)).toEqual(NO_PRESSURE);
    }
  });
});

describe('she learns from what she did, not from what was said to her', () => {
  const asked = (compliance: number) =>
    pressureFrom('request', 'real', 0.9, 1, 0, compliance);

  it('teaches her nothing from asks she turns down', () => {
    expect(asked(0).deference).toBe(0);
  });

  it('teaches her most from the ones she goes along with', () => {
    expect(asked(1).deference).toBeGreaterThan(asked(0.5).deference);
    expect(asked(0.5).deference).toBeGreaterThan(asked(0.1).deference);
  });

  it('does not let refusal accumulate into accommodation', () => {
    const core = TEMPERAMENTS.Andrea.deference;
    const over30 = (compliance: number) =>
      Math.abs(
        after(
          30,
          core,
          (s) =>
            pressureFrom('request', 'costly', s, 1, 0, compliance).deference,
          0.9,
        ) - core,
      );

    expect(over30(0)).toBe(0);
    expect(over30(0.1)).toBeLessThan(over30(1) / 5);
  });

  it('still hardens her against somebody asking badly, whatever she does', () => {
    for (const compliance of [0, 0.5, 1]) {
      const bark = pressureFrom('request', 'real', 0.1, 0, 0, compliance);
      expect(bark.deference).toBeLessThan(0);
      expect(bark.dominance).toBeGreaterThan(0);
    }
  });

  it('does not take her dominance for a decision she refused', () => {
    expect(pressureFrom('leads', 'none', 1, 0, 0, 0).dominance).toBeCloseTo(
      0,
      10,
    );
    expect(pressureFrom('leads', 'none', 1, 0, 0, 1).dominance).toBeLessThan(
      -0.5,
    );
  });

  it('still hands the wheel back to her when a stranger decides for her', () => {
    for (const compliance of [0, 1]) {
      expect(
        pressureFrom('leads', 'none', 0, 0, 0, compliance).dominance,
      ).toBeGreaterThan(0.5);
    }
  });
});

describe('somebody else doing the deciding', () => {
  it('takes the wheel off her, when they have earned it', () => {
    expect(pressureFrom('leads', 'none', 1).dominance).toBeLessThan(-0.5);
    expect(pressureFrom('leads', 'none', 1).deference).toBeGreaterThan(0);
  });

  it('hands it back when they have not', () => {
    expect(pressureFrom('leads', 'none', 0).dominance).toBeGreaterThan(0.5);
    expect(pressureFrom('leads', 'none', 0).deference).toBeLessThan(0);
  });

  it('is the mirror of being deferred to', () => {
    const led = pressureFrom('leads', 'none', 1);
    const deferred = pressureFrom('defers', 'none', 1);

    expect(led.dominance).toBeCloseTo(-deferred.dominance, 6);
    expect(led.deference).toBeCloseTo(-deferred.deference, 6);
  });

  it('is still not a route into a romantic turn', () => {
    expect(pressureFrom('leads', 'romantic', 1)).toEqual(NO_PRESSURE);
    expect(pressureFrom('leads', 'none', 1, 0, 100)).toEqual(NO_PRESSURE);
  });
});

describe('being deferred to', () => {
  it('makes her more used to making the call', () => {
    expect(pressureFrom('defers', 'none', 0.9).dominance).toBeGreaterThan(0);
  });

  it('counts for almost nothing from somebody she barely knows', () => {
    const near = pressureFrom('defers', 'none', 0.9).dominance;
    const far = pressureFrom('defers', 'none', 0.1).dominance;

    expect(far).toBeLessThan(near / 5);
  });

  it('is the only signal that can raise dominance from nothing', () => {
    const core = TEMPERAMENTS.Ember.dominance;
    expect(
      after(30, core, (s) => pressureFrom('defers', 'none', s).dominance, 0.9),
    ).toBeGreaterThan(core);
  });
});

describe('drift fades', () => {
  it('comes back toward her own shape when nothing is pushing', () => {
    const settled = 0.2;
    const aFortnight = ageDrift(0.5, settled, 14 * 24 * HOUR);

    expect(aFortnight).toBeCloseTo(settled / 2, 2);
  });

  it('does not fade within a conversation', () => {
    const drift = ageDrift(0.5, 0.2, 2 * HOUR);

    expect(drift).toBeCloseTo(0.2, 2);
  });
});

describe('how it was asked', () => {
  const lean = (standing: number, grace: number) =>
    pressureFrom('request', 'real', standing, grace).deference;

  it('lets somebody with nothing earned get somewhere by asking well', () => {
    expect(lean(0.1, 0)).toBeLessThan(0);
    expect(lean(0.1, 1)).toBeGreaterThan(0);
  });

  it('keeps the sliver small, because it is a sliver', () => {
    expect(lean(0.1, 1)).toBeLessThan(lean(0.9, 1) / 3);
  });

  it('does not let closeness buy barking', () => {
    expect(lean(0.9, 0)).toBeLessThan(0.15);
    expect(lean(0.9, 1)).toBeGreaterThan(0.5);
  });

  it('moves continuously rather than flipping', () => {
    const steps = [0, 0.25, 0.5, 0.75, 1].map((g) => lean(0.5, g));
    for (let i = 1; i < steps.length; i += 1) {
      expect(steps[i]).toBeGreaterThan(steps[i - 1]);

      expect(steps[i] - steps[i - 1]).toBeLessThan(0.4);
    }
  });

  it('reads grace off warmth rather than wording', () => {
    expect(graceOf({ affection: 0, levity: 0 })).toBe(0);
    expect(graceOf({ affection: 70, levity: 40 })).toBe(1);
    expect(graceOf({ affection: 20, levity: 10 })).toBeGreaterThan(0);
  });
});

describe('saying she has been moved', () => {
  it('measures the same distance the same way for everybody', () => {
    expect(howFarMoved(0.05)).toBeCloseTo(howFarMoved(0.05), 6);
    expect(howFarMoved(0.2)).toBeGreaterThan(howFarMoved(0.05));
  });

  it('says nothing about a drift that has not gone anywhere', () => {
    expect(describeDrift(TEMPERAMENTS.Ember, 0.05, 0)).toEqual([]);
    expect(describeDrift(TEMPERAMENTS.Ember, 0, 0)).toEqual([]);
  });

  it('speaks up at a real distance, whoever travelled it', () => {
    expect(describeDrift(TEMPERAMENTS.Andrea, 0.12, 0).length).toBe(1);
    expect(describeDrift(TEMPERAMENTS.Ember, 0.12, 0).length).toBe(1);
    expect(describeDrift(TEMPERAMENTS.Andrea, 0.055, 0).length).toBe(0);
  });

  it('says which direction she moved', () => {
    const toward = describeDrift(TEMPERAMENTS.Ember, 0.19, 0).join(' ');
    const away = describeDrift(TEMPERAMENTS.Ember, -0.19, 0).join(' ');

    expect(toward).toContain('You go along with this one');
    expect(toward).toContain('so do it');
    expect(away).toContain('less than you used to');
    expect(away).toContain('not spending it on them today');
  });

  it('makes it about this person rather than about her character', () => {
    for (const said of [
      ...describeDrift(TEMPERAMENTS.Ember, 0.19, 0),
      ...describeDrift(TEMPERAMENTS.Sap, 0, 0.11),
    ]) {
      expect(said).toMatch(/this one|the two of you|here/);
    }
  });
});
