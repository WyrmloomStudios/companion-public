import { findPersonality } from '../../sim/personalities';
import { netDelta, replay } from '../../sim/replay';
import { findScenario, SCENARIOS, Scenario } from '../../sim/scenarios';
import {
  Appraisal,
  attributionFrom,
  unappraised,
} from '../appraisal/appraisal.types';
import {
  applyTurn,
  AXIS_HALF_LIFE_SECONDS,
  DECAYING_AXES,
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  initialState,
  nudge,
  passTime,
  relax,
  decay,
  storable,
} from './emotion.engine';
import { deriveSignals, needsAppraisal } from './emotion.signals';
import { temperamentFor } from './temperament';
import {
  analyzeScores,
  neutralResult,
  SentimentResult,
} from '../sentiment/sentiment.math';
import { toModelOutput } from '../../sim/replay';

function run(scenarioName: string, companionName: string) {
  const scenario = findScenario(scenarioName);
  const personality = findPersonality(companionName);
  if (!scenario) throw new Error(`no scenario "${scenarioName}"`);
  if (!personality) throw new Error(`no companion "${companionName}"`);
  return replay(scenario, personality);
}

function net(scenarioName: string, companionName: string) {
  return netDelta(run(scenarioName, companionName));
}

function moodOf(delta: Record<string, number>) {
  return Object.fromEntries(
    DECAYING_AXES.map((axis) => [axis, Math.round(delta[axis] * 10) / 10]),
  );
}

describe('who a message was aimed at', () => {
  it('costs trust when the hostility was aimed at her', () => {
    expect(net('direct-insult', 'Ember').trustScore).toBeLessThan(-0.05);
  });

  it('costs no trust when the identical hostility was about someone else', () => {
    expect(
      net('hostility-about-someone-else', 'Ember').trustScore,
    ).toBeGreaterThanOrEqual(0);
  });

  it('feels the same room either way, but holds only the aimed part against them', () => {
    const direct = moodOf(net('direct-insult', 'Ember'));
    const elsewhere = moodOf(net('hostility-about-someone-else', 'Ember'));
    for (const axis of ['energy', 'playfulness', 'valence', 'intensity'])
      expect(elsewhere[axis]).toBe(direct[axis]);
    expect(elsewhere.warmth).toBeGreaterThan(direct.warmth + 5);
    expect(elsewhere.guard).toBeLessThan(direct.guard - 10);
    expect(elsewhere.frustration).toBeLessThan(direct.frustration - 10);
  });

  it('treats a fair complaint as stinging but not as evidence of bad character', () => {
    const delta = net('fair-complaint', 'Ember');
    expect(delta.trustScore).toBe(0);
    expect(delta.guard).toBeGreaterThan(5);
    expect(delta.frustration).toBeGreaterThan(5);
  });

  it('does not let grief about a third party cost trust', () => {
    expect(net('grief-about-someone-else', 'Ember').trustScore).toBeGreaterThan(
      0,
    );
  });

  it('warms her toward someone who trusts her with something heavy', () => {
    expect(net('grief-about-someone-else', 'Ember').warmth).toBeGreaterThan(5);
  });
});

describe('whether a message meant it', () => {
  it('takes a barb from a stranger straight, and is hurt by it', () => {
    const delta = net('playful-insult-from-a-stranger', 'Sap');
    expect(delta.trustScore).toBeLessThan(0);
    expect(delta.guard).toBeGreaterThan(0);
  });

  it('lets a companion who enjoys being roasted enjoy it, once there is history', () => {
    const delta = net('playful-insult-with-a-friend', 'Sap');
    expect(delta.playfulness).toBeGreaterThan(
      net('direct-insult', 'Sap').playfulness,
    );
    expect(delta.trustScore).toBeGreaterThanOrEqual(0);
  });

  it('lets a companion who does not enjoy it still not enjoy it', () => {
    const delta = net('playful-insult-with-a-friend', 'Ember');
    expect(delta.playfulness).toBeLessThan(0);
  });

  it('costs neither of them trust once it is recognised as play', () => {
    expect(
      net('playful-insult-with-a-friend', 'Sap').trustScore,
    ).toBeGreaterThanOrEqual(0);
    expect(
      net('playful-insult-with-a-friend', 'Ember').trustScore,
    ).toBeGreaterThanOrEqual(0);
  });

  it('takes an ambiguous barb from a stranger at face value', () => {
    expect(
      net('ambiguous-barb-from-a-stranger', 'Sap').trustScore,
    ).toBeLessThan(0);
  });

  it('extends the benefit of the doubt only once closeness is earned', () => {
    expect(
      net('ambiguous-barb-in-an-established-dynamic', 'Sap').trustScore,
    ).toBe(0);
  });

  it('lets a companion who dislikes teasing still recognise it', () => {
    const delta = net('playful-insult-with-a-friend', 'Ember');
    expect(delta.trustScore).toBeGreaterThanOrEqual(0);
    expect(delta.playfulness).toBeLessThan(0);
    expect(delta.guard).toBeGreaterThan(0);
  });
});

describe('wanting', () => {
  it('does not read general wishing as an advance', () => {
    for (const turn of run('wanting-not-flirting', 'Ember').records)
      expect(turn.trace.pressurePushback).toBe(0);
  });
});

describe('time', () => {
  it('settles a mood between messages that are days apart', () => {
    const rapid = net('rapid-fire', 'Ember');
    const spread = net('same-messages-days-apart', 'Ember');
    expect(spread.frustration).toBeLessThan(rapid.frustration / 2);
  });

  it('leaves trust exactly where it was, however long has passed', () => {
    expect(net('same-messages-days-apart', 'Ember').trustScore).toBe(
      net('rapid-fire', 'Ember').trustScore,
    );
  });

  it('lets her calm down after a row without forgiving it', () => {
    const { records } = run('coming-back-after-a-row', 'Ember');
    const duringRow = records[2];
    const returning = records[3];

    expect(returning.state.frustration).toBeLessThan(
      duringRow.state.frustration - 20,
    );
    expect(returning.state.guard).toBeLessThan(duringRow.state.guard - 20);
    expect(returning.state.trustScore).toBe(duringRow.state.trustScore);
  });

  it('relaxes exponentially, so relaxing twice equals relaxing once for twice as long', () => {
    const config = DEFAULT_EMOTION_CONFIG;
    const start = { ...initialState(config), frustration: 90 };
    const hour = 60 * 60 * 1000;

    const twice = relax(relax(start, config, hour), config, hour).frustration;
    const once = relax(start, config, 2 * hour).frustration;

    expect(twice).toBeCloseTo(once, 6);
  });

  it('never relaxes anything that is the relationship rather than the weather', () => {
    const config = DEFAULT_EMOTION_CONFIG;
    const start = {
      ...initialState(config),
      trustScore: 0.9,
      closeness: 70,
      familiarity: 0.8,
      interactionCount: 500,
    };
    const aYear = 365 * 24 * 60 * 60 * 1000;
    const after = relax(start, config, aYear);

    expect(after.trustScore).toBe(0.9);
    expect(after.closeness).toBe(70);
    expect(after.familiarity).toBe(0.8);
    expect(after.interactionCount).toBe(500);
  });

  it('gives inhibition long enough to accumulate across sessions', () => {
    expect(AXIS_HALF_LIFE_SECONDS.inhibition).toBeGreaterThan(7 * 24 * 60 * 60);
  });

  it('rests exactly at the baseline once nothing meaningful is left', () => {
    const config = {
      ...DEFAULT_EMOTION_CONFIG,
      baseline: { ...DEFAULT_EMOTION_CONFIG.baseline, intensity: 0 },
    };
    let state = { ...initialState(config), intensity: 100 };
    const aDay = 24 * 60 * 60 * 1000;
    for (let i = 0; i < 40; i++) state = relax(state, config, aDay);

    expect(state.intensity).toBe(0);
    expect(Object.is(state.intensity, -0)).toBe(false);
  });

  it('snaps a plain decay the same way, and only when it is that close', () => {
    expect(decay(1e-9, 0, 0.15)).toBe(0);
    expect(decay(50, 0, 0.15)).toBe(42.5);
    expect(decay(0.001, 0, 0.15)).toBeCloseTo(0.00085, 10);
  });

  it('ignores a clock that runs backwards', () => {
    const config = DEFAULT_EMOTION_CONFIG;
    const start = { ...initialState(config), frustration: 90 };
    expect(relax(start, config, -50_000).frustration).toBe(90);
  });
});

describe('reactions land with headroom', () => {
  it('applies a delta in full at baseline', () => {
    expect(nudge(50, 10, 50)).toBeCloseTo(10 + 50, 6);
  });

  it('applies almost none of it at the bound', () => {
    expect(nudge(99, 10, 50)).toBeLessThan(99.3);
  });

  it('never carries an axis past its bound', () => {
    let value = 50;
    for (let i = 0; i < 500; i += 1) value = nudge(value, 20, 50);
    expect(value).toBeLessThanOrEqual(100);
  });

  it('keeps a companion responsive around her own normal, wherever that is', () => {
    expect(nudge(80, 10, 80)).toBeGreaterThan(nudge(80, 10, 45));

    const moved = nudge(80, 10, 80) - 80;
    expect(moved).toBeGreaterThan(8);
    expect(moved).toBeLessThan(10);
  });

  it('cannot reach the bound, however hard or however often it is pushed', () => {
    expect(nudge(64.9, 80, 65)).toBeLessThan(100);
    expect(nudge(91, 50, 65)).toBeLessThan(100);

    let value = 64.9;
    for (let turn = 0; turn < 50; turn += 1) {
      value = nudge(value, 80, 65);
    }
    expect(value).toBeLessThan(100);

    let falling = 40;
    for (let turn = 0; turn < 50; turn += 1) {
      falling = nudge(falling, -80, 35);
    }
    expect(falling).toBeGreaterThan(0);
  });

  it('leaves an ordinary reaction alone', () => {
    expect(nudge(64.9, 10, 65)).toBeCloseTo(74.9, 1);
    expect(nudge(50, 5, 45)).toBeCloseTo(54.5, 1);
  });
});

describe('when the classifier never ran', () => {
  it('moves nothing she could have felt', () => {
    const delta = net('classifier-down', 'Sap');

    for (const axis of DECAYING_AXES) expect(delta[axis]).toBe(0);
    expect(delta.trustScore).toBe(0);
    expect(delta.closeness).toBe(0);
    expect(delta.familiarity).toBe(0);
  });

  it('still counts the messages, because they were still sent', () => {
    expect(net('classifier-down', 'Sap').interactionCount).toBe(10);
  });

  it('marks the signals unobserved rather than flat', () => {
    expect(deriveSignals(neutralResult(), 'hello').observed).toBe(false);
  });

  it('never spends a model call on an unobserved turn', () => {
    expect(needsAppraisal(deriveSignals(neutralResult(), 'hello'))).toBe(false);
  });
});

describe('signals', () => {
  const signalsFor = (scores: Record<string, number>, text = 'a message') =>
    deriveSignals(analyzeScores(toModelOutput(scores), text, []), text);

  const gateFor = (text: string) =>
    needsAppraisal(signalsFor({ neutral: 0.8 }, text));

  describe('someone deciding something', () => {
    it('hears a bare instruction', () => {
      expect(
        signalsFor({ neutral: 0.8 }, 'pass me the remote').directedAsk,
      ).toBeGreaterThan(40);
      expect(gateFor('pass me the remote')).toBe(true);
    });

    it('hears one phrased as a question, which the cheap attributor will not', () => {
      expect(gateFor('can you proofread this thing before tomorrow')).toBe(
        true,
      );
    });

    it('hears a hand-over that is not at the start of the sentence', () => {
      expect(gateFor('i dont mind either way, you pick')).toBe(true);
      expect(gateFor('fine, youre right, well do it your way')).toBe(true);
    });

    it('stays out of ordinary conversation', () => {
      for (const said of [
        'whats the weather like where you are',
        'yeah true, that makes sense',
        'i had to call my mother again',
        'the weather picked up this afternoon',
      ]) {
        expect(gateFor(said)).toBe(false);
      }
    });

    it('does not hear the one idiom that is not a request', () => {
      expect(gateFor('can you believe that actually happened')).toBe(false);
    });

    it('lets the idiom cancel itself and not the sentence beside it', () => {
      expect(gateFor('pass me the salt, can you believe that?')).toBe(true);
      expect(gateFor('can you believe that? could you pass the salt?')).toBe(
        true,
      );
    });

    it('hears an instruction behind a conversational run-up', () => {
      for (const said of [
        'hey, pass me the remote',
        'ok so call your mother back',
        'yo grab me a beer',
        'sit down',
      ]) {
        expect(gateFor(said)).toBe(true);
      }
    });

    it('reads the apostrophe people actually type', () => {
      expect(gateFor('i don’t mind either way, you pick')).toBe(true);
      expect(gateFor('your call, i don’t mind')).toBe(true);
    });

    it('hears the user deciding, not just the user asking', () => {
      for (const said of [
        'i booked us for eight',
        "we're going tuesday instead",
        'i already told them yes',
        'no, we are doing it my way',
      ]) {
        expect(gateFor(said)).toBe(true);
      }
    });

    it('hears the three a reviewer found still missing', () => {
      expect(gateFor('proofread this for me')).toBe(true);
      expect(gateFor('you were right')).toBe(true);
    });

    it('still hears the hand-over it already heard', () => {
      for (const said of [
        "you're right",
        'youre right',
        'you are right',
        'you were right',
      ]) {
        expect(gateFor(said)).toBe(true);
      }

      expect(gateFor('can you believe that? pass me the salt')).toBe(true);
    });

    it('does not mistake a compliment for a hand-over', () => {
      expect(gateFor('you pick up on things quickly')).toBe(false);
    });

    it('is shape, not feeling', () => {
      const flat = signalsFor({ neutral: 0.95 }, 'cancel it and come over');

      expect(flat.hostility).toBeLessThan(20);
      expect(flat.affection).toBeLessThan(25);
      expect(flat.desire).toBeLessThan(15);
      expect(needsAppraisal(flat)).toBe(true);
    });
  });

  it('does not read an unremarkable sentence as disengagement', () => {
    expect(signalsFor({ neutral: 0.9 }).engagement).toBeGreaterThan(40);
  });

  it('keeps the user pain apart from hostility toward her', () => {
    const grief = signalsFor({ grief: 0.8, sadness: 0.6 });
    expect(grief.distress).toBeGreaterThan(40);
    expect(grief.hostility).toBe(0);
  });

  it('keeps affection apart from wanting', () => {
    const affection = signalsFor({ love: 0.7, caring: 0.6 });
    expect(affection.affection).toBeGreaterThan(40);
    expect(affection.desire).toBe(0);
  });

  it('leaves headroom on an ordinary strong reading', () => {
    expect(signalsFor({ grief: 0.62, sadness: 0.55 }).distress).toBeLessThan(
      90,
    );
  });

  it('still orders two strong readings against each other', () => {
    expect(signalsFor({ grief: 0.9, sadness: 0.85 }).distress).toBeGreaterThan(
      signalsFor({ grief: 0.62, sadness: 0.55 }).distress,
    );
  });
});

describe('a turn with no appraisal', () => {
  it('cannot cost trust', () => {
    for (const source of ['skipped', 'failed'] as const) {
      const weights = attributionFrom(unappraised(source));
      expect(weights.hostility).toBe(0);
      expect(weights.provocation).toBe(0);
      expect(weights.affection).toBe(0);
      expect(weights.desire).toBe(0);
    }
  });
});

describe('personality', () => {
  it('tells Andrea and Maze apart despite identical baselines', () => {
    const andrea = findPersonality('Andrea')!;
    const maze = findPersonality('Maze')!;

    expect(maze.config).toEqual(andrea.config);

    expect(temperamentFor('Maze', maze.config)).not.toEqual(
      temperamentFor('Andrea', andrea.config),
    );
    expect(net('direct-insult', 'Maze').frustration).not.toBeCloseTo(
      net('direct-insult', 'Andrea').frustration,
      1,
    );
  });

  it('sends the same insult in opposite directions for different characters', () => {
    expect(net('direct-insult', 'Sap').energy).toBeGreaterThan(0);
    expect(net('direct-insult', 'Ember').energy).toBeLessThan(0);
  });

  it('falls back to a neutral temperament rather than guessing one', () => {
    const derived = temperamentFor('NobodyAuthoredThisOne', {
      ...DEFAULT_EMOTION_CONFIG,
    });

    expect(derived.empathy).toBe(0.5);
    expect(derived.conflictActivation).toBe(0);
    expect(derived.roughPlayAppetite).toBe(0);
  });
});

describe('every scenario', () => {
  const scenarios: Scenario[] = SCENARIOS;

  it.each(scenarios.map((s) => [s.name] as const))(
    '%s keeps every axis inside its bounds',
    (name) => {
      for (const companion of ['Sap', 'Ember', 'Andrea']) {
        const { final } = run(name, companion);
        for (const axis of DECAYING_AXES) {
          expect(final[axis]).toBeGreaterThanOrEqual(0);
          expect(final[axis]).toBeLessThanOrEqual(100);
        }
        expect(final.trustScore).toBeGreaterThanOrEqual(0);
        expect(final.trustScore).toBeLessThanOrEqual(1);
      }
    },
  );

  it('leaves ordinary conversation essentially untouched', () => {
    const delta = net('ordinary-neutral-chat', 'Sap');
    expect(Math.abs(delta.frustration)).toBeLessThan(5);
    expect(Math.abs(delta.trustScore)).toBeLessThan(0.02);
  });

  it('lets good news read as good news', () => {
    const delta = net('user-cheers-up', 'Ember');
    expect(delta.frustration).toBeLessThan(0);
    expect(delta.guard).toBeLessThan(0);
    expect(delta.playfulness).toBeGreaterThan(0);
  });

  it('lets closeness accrue from laughter and attention, not only from the word "love"', () => {
    expect(net('slow-burn-friendship', 'Ember').closeness).toBeGreaterThan(1);
  });

  it('lets a rupture be repaired without making "sorry" a trust generator', () => {
    const { records } = run('rupture-and-repair', 'Ember');
    const lowest = Math.min(...records.map((r) => r.state.trustScore));
    const final = records[records.length - 1].state.trustScore;
    const start = records[0].state.trustScore;

    expect(final).toBeGreaterThan(lowest);
    expect(final).toBeLessThan(start);
  });
});

describe('character does not move on a guess', () => {
  const driftAt = (confidence: number) => {
    const text = 'cancel your evening and come over, you are a lifesaver';
    const sentiment = analyzeScores(
      toModelOutput({ neutral: 0.5, caring: 0.4, admiration: 0.3 }),
      text,
      [],
    );
    const { next } = applyTurn(
      {
        ...initialState(DEFAULT_EMOTION_CONFIG),
        closeness: 85,
        trustScore: 0.9,
      },
      {
        config: DEFAULT_EMOTION_CONFIG,
        elapsedMs: 60 * 60 * 1000,
        temperament: temperamentFor('Ember', DEFAULT_EMOTION_CONFIG),
        sentiment,
        signals: deriveSignals(sentiment, text),
        attribution: attributionFrom({
          target: 'companion',
          register: 'sincere',
          bid: 'request',
          stance: 'none',
          uptake: 'answers',
          ask: 'costly',
          confidence,
          evidence: [text],
          source: 'llm',
        }),
        bid: 'request',
        stance: 'none',
        uptake: 'answers',
        ask: 'costly',
      },
    );

    const { next: answered } = applyTurn(next, {
      config: DEFAULT_EMOTION_CONFIG,
      elapsedMs: 60 * 60 * 1000,
      temperament: temperamentFor('Ember', DEFAULT_EMOTION_CONFIG),
      sentiment: neutralResult(),
      signals: deriveSignals(neutralResult(), 'thanks, you are a star'),
      attribution: attributionFrom({
        target: 'companion',
        register: 'sincere',
        bid: 'none',
        stance: 'went_along',
        uptake: 'answers',
        ask: 'none',

        confidence: 1,
        evidence: ['thanks, you are a star'],
        source: 'llm',
      }),
      bid: 'none',
      stance: 'went_along',
      uptake: 'answers',
      ask: 'none',
    });

    return answered.deferenceDrift ?? 0;
  };

  it('moves further on a confident reading than an unsure one', () => {
    expect(Math.abs(driftAt(1))).toBeGreaterThan(Math.abs(driftAt(0.3)) * 2);
  });

  it('does not move at all on a reading worth nothing', () => {
    expect(driftAt(0)).toBe(0);
  });

  it('falls away with the square of confidence, not with a cliff', () => {
    const full = Math.abs(driftAt(1));
    const half = Math.abs(driftAt(0.5));
    const third = Math.abs(driftAt(0.3));

    expect(half / full).toBeCloseTo(0.25, 2);
    expect(third / full).toBeCloseTo(0.09, 2);
  });
});

describe('one clock, and a budget that is spent rather than emptied', () => {
  const HOUR = 60 * 60 * 1000;
  const ember = temperamentFor('Ember', DEFAULT_EMOTION_CONFIG);

  const moved = {
    ...initialState(DEFAULT_EMOTION_CONFIG),
    dominanceDrift: -0.2,
  };

  it('ages the drift and banks the time on any path', () => {
    const later = passTime(
      moved,
      DEFAULT_EMOTION_CONFIG,
      ember,
      14 * 24 * HOUR,
    );

    expect(Math.abs(later.dominanceDrift ?? 0)).toBeLessThan(0.2);
    expect(later.learningAgeMs).toBeGreaterThan(0);
  });

  it('never banks more than can ever be spent', () => {
    const long = passTime(moved, DEFAULT_EMOTION_CONFIG, ember, 60 * 24 * HOUR);

    expect(long.learningAgeMs).toBeLessThanOrEqual(6 * HOUR);
    expect(long.learningAgeMs).toBeLessThan(2 ** 31 - 1);
  });

  it('does not let a rounding error spend six hours of evidence', () => {
    const banked = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      learningAgeMs: 6 * HOUR,
    };

    const negligible = applyTurn(banked, {
      config: DEFAULT_EMOTION_CONFIG,
      elapsedMs: 0,
      temperament: ember,
      sentiment: neutralResult(),
      signals: { ...deriveSignals(neutralResult(), 'ok'), observed: true },
      attribution: attributionFrom({
        target: 'companion',
        register: 'sincere',
        bid: 'request',
        stance: 'none',
        uptake: 'answers',
        ask: 'real',
        confidence: 0.000001,
        evidence: ['ok'],
        source: 'llm',
      }),
      bid: 'request',
      stance: 'none',
      uptake: 'answers',
      ask: 'real',
    }).next;

    expect(negligible.learningAgeMs).toBeGreaterThan(6 * HOUR * 0.99);
  });

  it('does spend the budget on a turn that means something', () => {
    const banked = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      closeness: 90,
      trustScore: 0.95,
      guard: 0,
      learningAgeMs: 6 * HOUR,

      pendingDeference: 0.24,
      pendingDominance: -0.64,
      compliance: 1,
    };

    const real = applyTurn(banked, {
      config: DEFAULT_EMOTION_CONFIG,
      elapsedMs: 0,
      temperament: ember,
      sentiment: neutralResult(),
      signals: {
        ...deriveSignals(neutralResult(), 'i booked us for eight'),
        observed: true,
      },
      attribution: attributionFrom({
        target: 'companion',
        register: 'sincere',
        bid: 'none',
        stance: 'went_along',
        uptake: 'answers',
        ask: 'none',
        confidence: 1,
        evidence: ['i booked us for eight'],
        source: 'llm',
      }),
      bid: 'none',
      stance: 'went_along',
      uptake: 'answers',
      ask: 'none',
    }).next;

    expect(real.learningAgeMs ?? 0).toBeLessThan(6 * HOUR * 0.5);
  });
});

describe('what a budget is worth at conversation speed', () => {
  const HOUR = 60 * 60 * 1000;
  const andrea = temperamentFor('Andrea', DEFAULT_EMOTION_CONFIG);

  function sustained(confidence: number, days: number, perDay: number) {
    let state: EmotionState = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      closeness: 90,
      trustScore: 0.95,
      guard: 0,
      compliance: 1,
    };

    for (let i = 0; i < days * perDay; i++) {
      state = applyTurn(state, {
        config: DEFAULT_EMOTION_CONFIG,
        elapsedMs: (24 * HOUR) / perDay,
        temperament: andrea,
        sentiment: neutralResult(),
        signals: {
          ...deriveSignals(neutralResult(), 'i booked us for eight'),
          observed: true,
        },
        attribution: attributionFrom({
          target: 'companion',
          register: 'sincere',
          bid: 'leads',
          stance: 'went_along',
          uptake: 'answers',
          ask: 'none',
          confidence,
          evidence: ['i booked us for eight'],
          source: 'llm',
        }),
        bid: 'leads',
        stance: 'went_along',
        uptake: 'answers',
        ask: 'none',
      }).next;

      state = { ...state, compliance: 1 };
    }

    return Math.abs(state.dominanceDrift ?? 0);
  }

  it('teaches less from worse evidence, however often it arrives', () => {
    const strong = sustained(1, 90, 100);
    const weak = sustained(0.05, 90, 100);

    expect(strong / weak).toBeGreaterThan(5);
  });

  it('does not let the quiet hours between messages be spent twice', () => {
    const banked = {
      ...initialState(DEFAULT_EMOTION_CONFIG),
      closeness: 90,
      trustScore: 0.95,
      guard: 0,
      learningAgeMs: 6 * HOUR,
      compliance: 1,
    };

    const turn = (confidence: number) => {
      const led = applyTurn(banked, {
        config: DEFAULT_EMOTION_CONFIG,
        elapsedMs: 0,
        temperament: andrea,
        sentiment: neutralResult(),
        signals: {
          ...deriveSignals(neutralResult(), 'i booked us for eight'),
          observed: true,
        },
        attribution: attributionFrom({
          target: 'companion',
          register: 'sincere',
          bid: 'leads',
          stance: 'none',
          uptake: 'answers',
          ask: 'none',
          confidence,
          evidence: ['i booked us for eight'],
          source: 'llm',
        }),
        bid: 'leads',
        stance: 'none',
        uptake: 'answers',
        ask: 'none',
      }).next;

      expect(led.learningAgeMs).toBe(6 * HOUR);

      return applyTurn(led, {
        config: DEFAULT_EMOTION_CONFIG,
        elapsedMs: 0,
        temperament: andrea,
        sentiment: neutralResult(),
        signals: {
          ...deriveSignals(neutralResult(), 'fine, ok'),
          observed: true,
        },
        attribution: attributionFrom({
          target: 'companion',
          register: 'sincere',
          bid: 'none',
          stance: 'went_along',
          uptake: 'answers',
          ask: 'none',
          confidence: 1,
          evidence: ['fine, ok'],
          source: 'llm',
        }),
        bid: 'none',
        stance: 'went_along',
        uptake: 'answers',
        ask: 'none',
      }).next;
    };

    const weak = turn(0.05);
    const strong = turn(1);

    const drew = (after: { learningAgeMs?: number }) =>
      6 * HOUR - (after.learningAgeMs ?? 0);

    expect(drew(weak)).toBeLessThan(6 * HOUR * 0.1);

    expect(drew(strong)).toBeGreaterThan(6 * HOUR * 0.5);

    const movedWeak = Math.abs(weak.dominanceDrift ?? 0);
    const movedStrong = Math.abs(strong.dominanceDrift ?? 0);
    expect(movedStrong / movedWeak).toBeGreaterThan(50);
  });
});

describe('one clock, and everything measured from a while ago on it', () => {
  const HOUR = 60 * 60 * 1000;
  const andrea = temperamentFor('Andrea', DEFAULT_EMOTION_CONFIG);

  const spoken: EmotionState = {
    ...initialState(DEFAULT_EMOTION_CONFIG),
    closeness: 60,
    trustScore: 0.8,
    recentBids: [
      { bid: 'affection', age: 0 },
      { bid: 'request', age: 0 },
    ],
    askedForSpaceAge: 0,
  };

  const turn = (state: EmotionState, elapsedMs: number) =>
    applyTurn(state, {
      config: DEFAULT_EMOTION_CONFIG,
      elapsedMs,
      temperament: andrea,
      sentiment: neutralResult(),
      signals: deriveSignals(neutralResult(), 'morning'),
      attribution: attributionFrom(unappraised('skipped')),
    }).next;

  it('ages echoes whether the day arrives as a turn or not', () => {
    const wholeDay = turn(spoken, 24 * HOUR);

    const split = turn(
      passTime(spoken, DEFAULT_EMOTION_CONFIG, andrea, 24 * HOUR),
      0,
    );

    expect(split.recentBids).toEqual(wholeDay.recentBids);
  });

  it('ages a request for space the same way', () => {
    const wholeDay = turn(spoken, 24 * HOUR);

    const split = turn(
      passTime(spoken, DEFAULT_EMOTION_CONFIG, andrea, 24 * HOUR),
      0,
    );

    expect(split.askedForSpaceAge).toBe(wholeDay.askedForSpaceAge);

    expect(split.askedForSpaceAge).toBe(24 * HOUR);
  });

  it('does not let a day pass without touching the echoes at all', () => {
    const aged = passTime(spoken, DEFAULT_EMOTION_CONFIG, andrea, 24 * HOUR);

    for (const echo of aged.recentBids ?? []) {
      expect(echo.age).toBe(24 * HOUR);
    }
    expect(aged.askedForSpaceAge).toBe(24 * HOUR);
  });
});
describe('an accommodation is earned by going along, not by being asked', () => {
  const HOUR = 60 * 60 * 1000;
  const andrea = temperamentFor('Andrea', DEFAULT_EMOTION_CONFIG);

  const close = (): EmotionState => ({
    ...initialState(DEFAULT_EMOTION_CONFIG),
    closeness: 90,
    trustScore: 0.95,
    guard: 0,
    compliance: 1,
    learningAgeMs: 6 * HOUR,
  });

  const stranger = (): EmotionState => ({
    ...initialState(DEFAULT_EMOTION_CONFIG),
    closeness: 0,
    trustScore: 0.1,
    guard: 80,
    compliance: 0.5,
    learningAgeMs: 6 * HOUR,
  });

  function step(
    state: EmotionState,
    bid: Appraisal['bid'],
    stance: Appraisal['stance'],
    text: string,
    confidence = 1,
    elapsedMs = HOUR,
  ): EmotionState {
    const ask: Appraisal['ask'] = bid === 'request' ? 'real' : 'none';
    return applyTurn(state, {
      config: DEFAULT_EMOTION_CONFIG,
      elapsedMs,
      temperament: andrea,
      sentiment: neutralResult(),
      signals: { ...deriveSignals(neutralResult(), text), observed: true },
      attribution: attributionFrom({
        target: 'companion',
        register: 'sincere',
        bid,
        stance,
        uptake: 'answers',
        ask,
        confidence,
        evidence: [text],
        source: 'llm',
      }),
      bid,
      stance,
      uptake: 'answers',
      ask,
    }).next;
  }

  const dom = (s: EmotionState) => s.dominanceDrift ?? 0;

  it('gives no accommodation when the imposition is refused', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const refused = step(led, 'none', 'refused', 'ok, whatever');

    expect(dom(refused)).toBeGreaterThan(0);

    expect(refused.deferenceDrift ?? 0).toBe(0);
    expect(refused.pendingDominance ?? null).toBeNull();
  });

  it('does move her when it stands', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const stood = step(led, 'none', 'went_along', 'yeah alright, eight');

    expect(dom(stood)).toBeLessThan(-1e-6);
  });

  it('parks the ask rather than spending it', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');

    expect(dom(led)).toBe(0);
    expect(led.pendingDominance ?? 0).toBeLessThan(0);

    expect(led.learningAgeMs).toBe(6 * HOUR);
  });

  it('gives a refused imposition nothing, whatever else they got right', () => {
    const run = (withImpositions: boolean) => {
      let state = close();
      for (let i = 0; i < 60; i++) {
        state = step(
          state,
          'request',
          i === 0 ? 'none' : 'went_along',
          'can you grab milk',
          1,
          6 * HOUR,
        );
        if (withImpositions) {
          state = step(
            state,
            'leads',
            'went_along',
            'i booked us for eight',
            1,
            6 * HOUR,
          );
          state = step(
            state,
            'none',
            'refused',
            'no, i told you tuesday',
            1,
            6 * HOUR,
          );
        }
      }
      return dom(state);
    };

    const withThem = run(true);
    const without = run(false);

    expect(withThem).toBeGreaterThanOrEqual(without);
  });

  it('still hardens immediately when the asking itself is the cost', () => {
    const ordered = step(stranger(), 'request', 'none', 'just do it');

    expect(ordered.dominanceDrift ?? 0).toBeGreaterThan(0);
    expect(ordered.pendingDominance ?? null).toBeNull();
  });

  it('settles the old ask before recording the new one', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const both = step(led, 'leads', 'went_along', 'and i said we would drive');

    expect(dom(both)).toBeLessThan(-1e-6);

    expect(both.pendingDominance ?? 0).toBeLessThan(0);
  });

  it('does not re-weight a parked ask by the confidence of the answer', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const sure = step(led, 'none', 'went_along', 'yeah fine', 1);
    const unsure = step(led, 'none', 'went_along', 'yeah fine', 0.05);

    expect(dom(unsure)).toBeCloseTo(dom(sure), 10);
  });

  it('abandons an ask the appraiser could not read an answer to', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const unreadable = step(led, 'none', 'none', 'anyway how was work');

    expect(unreadable.pendingDominance ?? null).toBeNull();

    const laterYes = step(unreadable, 'none', 'went_along', 'ok sure');
    expect(dom(laterYes)).toBe(0);
  });

  it('never settles the same ask twice', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const once = step(led, 'none', 'went_along', 'yeah alright');

    const again = step(once, 'none', 'went_along', 'yeah still fine', 1, 0);

    expect(dom(again)).toBe(dom(once));
  });
});
describe('holding a line is a thing that happened to her too', () => {
  const HOUR = 60 * 60 * 1000;
  const andrea = temperamentFor('Andrea', DEFAULT_EMOTION_CONFIG);

  const close = (): EmotionState => ({
    ...initialState(DEFAULT_EMOTION_CONFIG),
    closeness: 90,
    trustScore: 0.95,
    guard: 0,
    compliance: 1,
  });

  function step(
    s: EmotionState,
    bid: Appraisal['bid'],
    stance: Appraisal['stance'],
    text: string,
  ): EmotionState {
    const ask: Appraisal['ask'] = bid === 'request' ? 'real' : 'none';
    return applyTurn(s, {
      config: DEFAULT_EMOTION_CONFIG,
      elapsedMs: 6 * HOUR,
      temperament: andrea,
      sentiment: neutralResult(),
      signals: { ...deriveSignals(neutralResult(), text), observed: true },
      attribution: attributionFrom({
        target: 'companion',
        register: 'sincere',
        bid,
        stance,
        uptake: 'answers',
        ask,
        confidence: 1,
        evidence: [text],
        source: 'llm',
      }),
      bid,
      stance,
      uptake: 'answers',
      ask,
    }).next;
  }

  const dom = (s: EmotionState) => s.dominanceDrift ?? 0;

  it('hardens her by what going along would have cost', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const refused = step(led, 'none', 'refused', 'no, i told you tuesday');
    const stood = step(led, 'none', 'went_along', 'yeah alright');

    expect(dom(refused)).toBeCloseTo(-dom(stood), 10);
    expect(dom(refused)).toBeGreaterThan(0);
  });

  it('leaves her exactly as warm as she was', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const refused = step(led, 'none', 'refused', 'no, i told you tuesday');

    expect(refused.deferenceDrift ?? 0).toBe(0);
  });

  it('nets to nothing for somebody she is genuinely split about', () => {
    let s = close();
    for (let i = 0; i < 365; i++) {
      s = step(s, 'leads', 'none', 'i booked us for eight');
      s = step(s, 'none', i % 2 === 0 ? 'went_along' : 'refused', 'answer');
    }

    expect(Math.abs(dom(s))).toBeLessThan(0.01);
  });

  it('does not bill one concession twice', () => {
    const led = step(close(), 'leads', 'none', 'i booked us for eight');
    const conceded = step(led, 'defers', 'refused', 'fine, tuesday then');
    const justDeferred = step(led, 'defers', 'none', 'fine, tuesday then');

    expect(dom(conceded)).toBeCloseTo(dom(justDeferred), 10);
  });

  it('teaches nothing when nothing was asked', () => {
    const nothing = step(close(), 'none', 'refused', 'no');

    expect(dom(nothing)).toBe(0);
  });
});

describe('drift cannot say who a trend is about', () => {
  const config = DEFAULT_EMOTION_CONFIG;
  const text = 'shut up you did NOT';
  const angry = analyzeScores(
    [
      { label: 'anger', score: 0.6 },
      { label: 'annoyance', score: 0.6 },
    ],
    text,
    [],
  );
  const escalating = {
    ...angry,
    drift: { direction: 'escalating' as const, magnitude: 54 },
  };
  const close: EmotionState = {
    ...initialState(config),
    closeness: 40,
    trustScore: 0.7,
    familiarity: 0.5,
    interactionCount: 120,
  };
  const read = (over: Partial<Appraisal>): Appraisal => ({
    ...unappraised('llm'),
    target: 'companion',
    confidence: 0.9,
    ...over,
  });
  const after = (
    appraisal: Appraisal,
    sentiment: SentimentResult = escalating,
  ) => {
    const { next } = applyTurn(close, {
      config,
      temperament: temperamentFor('Andrea', config),
      elapsedMs: 0,
      sentiment,
      signals: deriveSignals(sentiment, text),
      attribution: attributionFrom(appraisal, true),
      bid: appraisal.bid,
    });
    return next;
  };

  const fromDrift = (appraisal: Appraisal) => {
    const withDrift = after(appraisal);
    const without = after(appraisal, angry);
    return {
      guard: withDrift.guard - without.guard,
      frustration: withDrift.frustration - without.frustration,
    };
  };

  it('still adds it when nobody looked', () => {
    const unread = fromDrift(unappraised('skipped'));
    expect(unread.guard).toBeGreaterThan(5);
    expect(unread.frustration).toBeGreaterThan(5);
  });

  it.each([
    ['play', read({ register: 'playful' })],
    ['venting', read({ bid: 'support_seeking' })],
    ['somebody else', read({ target: 'third_party' })],
  ])('adds almost none for %s', (_, appraisal) => {
    const explained = fromDrift(appraisal);
    expect(explained.guard).toBeLessThan(2);
    expect(explained.frustration).toBeLessThan(2);
  });
});

describe('what a real column can hold', () => {
  it('turns a float4 underflow into zero and leaves everything else alone', () => {
    expect(storable(8.894440136674293e-124)).toBe(0);
    expect(storable(6.92093903997641e-124)).toBe(0);
    expect(storable(-3e-200)).toBe(0);
    expect(storable(0.5)).toBe(0.5);
    expect(storable(1e-20)).toBe(1e-20);
    expect(storable(0)).toBe(0);
  });
});
