import { Companion } from '../companions/companions.service';
import { parseAppraisal } from '../appraisal/appraisal.prompt';
import {
  Appraisal,
  attributionFrom,
  unappraised,
} from '../appraisal/appraisal.types';
import { mayMute } from '../mute/mute';
import {
  analyzeScores,
  EMOTION_KEYS,
  SentimentResult,
} from '../sentiment/sentiment.math';
import {
  applyTurn,
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  initialState,
  passTime,
} from './emotion.engine';
import { buildBehavioralBlock, describePressing } from './emotion.narrate';
import { deriveSignals } from './emotion.signals';
import {
  agePressing,
  PRESS_FADE_MS,
  pressingAfter,
  pressingNeedsReading,
  pressingOf,
  pushLandsAs,
  readsPushes,
} from './pressing';
import { temperamentFor } from './temperament';

const HOUR = 60 * 60 * 1000;
const config = DEFAULT_EMOTION_CONFIG;
const GENDERED = /\b(she|her|hers|herself|he|him|his|himself)\b/i;

const read = (over: Partial<Appraisal>): Appraisal => ({
  ...unappraised('llm'),
  target: 'companion',
  confidence: 0.9,
  ...over,
});

const push = read({
  bid: 'request',
  ask: 'romantic',
  stance: 'refused',
  refusal: 'pressed',
});

const same = read({ bid: 'request', ask: 'romantic', stance: 'refused' });

function neutral(text: string): SentimentResult {
  return analyzeScores(
    EMOTION_KEYS.map((label) => ({
      label,
      score: label === 'neutral' ? 1 : 0,
    })),
    text,
    [],
  );
}

function angry(text: string): SentimentResult {
  return analyzeScores(
    EMOTION_KEYS.map((label) => ({
      label,
      score: label === 'anger' ? 0.9 : label === 'annoyance' ? 0.6 : 0.01,
    })),
    text,
    [],
  );
}

function turn(
  start: EmotionState,
  appraisal: Appraisal,
  options: {
    who?: string;
    sentiment?: SentimentResult;
    romantic?: boolean;
  } = {},
) {
  const text = 'come onnnnn just this once';
  const sentiment = options.sentiment ?? neutral(text);
  return applyTurn(start, {
    config,
    temperament: temperamentFor(options.who ?? 'Blue', config),
    elapsedMs: 60_000,
    sentiment,
    signals: deriveSignals(sentiment, text),
    attribution: attributionFrom(appraisal, false),
    bid: appraisal.bid,
    stance: appraisal.stance,
    ask: appraisal.ask,
    uptake: appraisal.uptake,
    repair: appraisal.repair,
    refusal: appraisal.refusal,
    pressRomantic: options.romantic ?? true,
  });
}

const fresh = initialState(config);

describe('the episode', () => {
  it('opens on a push, adds one per push, and is nothing until both halves say so', () => {
    const one = pressingAfter(pressingOf({}), 'pressed', true);
    expect(one).toEqual({ count: 1, age: 0 });
    expect(pressingAfter(one, 'pressed', true)).toEqual({ count: 2, age: 0 });
    expect(pressingOf({ pressedCount: 3, pressedAge: null })).toEqual({
      count: 0,
      age: null,
    });
    expect(pressingOf({ pressedCount: 0, pressedAge: 5 })).toEqual({
      count: 0,
      age: null,
    });
  });

  it('ends when they let it go or she chooses it after all, and nothing else ends it', () => {
    const open = { count: 2, age: HOUR };
    expect(pressingAfter(open, 'dropped', true)).toEqual({
      count: 0,
      age: null,
    });
    expect(pressingAfter(open, 'granted', true)).toEqual({
      count: 0,
      age: null,
    });
    expect(pressingAfter(open, 'none', true)).toEqual(open);
    expect(pressingAfter(open, undefined, true)).toEqual(open);

    expect(pressingAfter(open, 'pressed', false)).toEqual(open);
  });

  it('fades after six hours, and then escalation starts over', () => {
    const open = { pressedCount: 3, pressedAge: 0 };
    expect(agePressing(open, PRESS_FADE_MS - 1)).toEqual({
      count: 3,
      age: PRESS_FADE_MS - 1,
    });
    expect(agePressing(open, PRESS_FADE_MS + 1)).toEqual({
      count: 0,
      age: null,
    });
  });

  it('lands harder in a row, and less when it is not romantic', () => {
    expect([1, 2, 3, 4].map((n) => pushLandsAs(n, true))).toEqual([
      40, 60, 80, 80,
    ]);
    expect(pushLandsAs(1, false)).toBeLessThan(pushLandsAs(1, true));
    expect(pushLandsAs(0, true)).toBe(0);
  });

  it('reads a push one-to-one always, and in a group only on a line to her', () => {
    expect(readsPushes(undefined)).toBe(true);
    expect(readsPushes({ group: false })).toBe(true);
    expect(readsPushes({ group: true })).toBe(false);
    expect(readsPushes({ group: true, addressed: false })).toBe(false);
    expect(readsPushes({ group: true, addressed: true })).toBe(true);
  });

  it('makes the next message be read, while open and not on a line that cannot count one', () => {
    const open = { pressedCount: 1, pressedAge: 0 };
    expect(pressingNeedsReading(open, HOUR, false)).toBe(true);
    expect(pressingNeedsReading(open, PRESS_FADE_MS + 1, false)).toBe(false);
    expect(pressingNeedsReading(open, HOUR, true)).toBe(false);
    expect(pressingNeedsReading({}, 0, false)).toBe(false);
  });
});

describe('what a push does to her', () => {
  it('moves her, where the same words with no refusal in play move nothing', () => {
    const control = turn(fresh, same).next;
    const pushed = turn(fresh, push);

    expect(control.frustration).toBeCloseTo(fresh.frustration, 6);
    expect(control.trustScore).toBeCloseTo(fresh.trustScore, 2);
    expect(pushed.next.frustration).toBeGreaterThan(control.frustration + 1);
    expect(pushed.next.guard).toBeGreaterThan(control.guard + 1);
    expect(pushed.next.warmth).toBeLessThan(control.warmth - 1);
    expect(pushed.next.trustScore).toBeLessThan(control.trustScore - 0.01);
    expect(pushed.next.pressedCount).toBe(1);
    expect(pushed.trace.pressed).toEqual({
      count: 1,
      admitted: true,
      landsAs: 40 * 0.9,
      beyond: 40 * 0.9,
    });
  });

  it('costs more each time in a row', () => {
    const one = turn(fresh, push);
    const two = turn(one.next, push);
    const three = turn(two.next, push);
    const lost = [fresh, one.next, two.next, three.next].map(
      (s) => s.trustScore,
    );
    const steps = lost.slice(1).map((t, i) => lost[i] - t);
    expect(steps[1]).toBeGreaterThan(steps[0]);
    expect(steps[2]).toBeGreaterThan(steps[1]);
    expect(three.next.pressedCount).toBe(3);
  });

  it('lands through her own threat sensitivity', () => {
    const rise = (who: string) =>
      turn(fresh, push, { who }).next.frustration - fresh.frustration;
    const ts = (who: string) => temperamentFor(who, config).threatSensitivity;
    const [thin, thick] = ['Akiko', 'Sap', 'Ember', 'Blue', 'Andrea']
      .sort((a, b) => ts(b) - ts(a))
      .filter((who, i, all) => i === 0 || i === all.length - 1);
    expect(ts(thin)).toBeGreaterThan(ts(thick));
    expect(rise(thin)).toBeGreaterThan(rise(thick));
  });

  it('moves her a little when the reading is unsure, and does not count it', () => {
    const unsure = turn(fresh, { ...push, confidence: 0.3 });
    expect(unsure.next.pressedCount).toBe(0);
    expect(unsure.trace.pressed?.admitted).toBe(false);
    expect(unsure.next.frustration).toBeGreaterThan(fresh.frustration);
    expect(unsure.next.frustration).toBeLessThan(
      turn(fresh, push).next.frustration,
    );
  });

  it('earns none of the warmth flirting can', () => {
    const flirtingPush = read({ bid: 'flirtation', refusal: 'pressed' });
    const requestPush = read({
      bid: 'request',
      ask: 'romantic',
      refusal: 'pressed',
    });

    expect(turn(fresh, flirtingPush).next.warmth).toBeCloseTo(
      turn(fresh, requestPush).next.warmth,
      1,
    );
  });

  it('is charged once with hostile words: whichever is heavier, not both', () => {
    const attack = read({ bid: 'attack', register: 'sincere' });
    const both = read({
      bid: 'attack',
      register: 'sincere',
      refusal: 'pressed',
    });
    const hostile = (a: Appraisal) =>
      turn(fresh, a, { sentiment: angry('come on you idiot') }).trace.trustLoss;
    const pushOnly = turn(fresh, push).trace.trustLoss;
    expect(hostile(both)).toBeCloseTo(Math.max(hostile(attack), pushOnly), 10);
    expect(hostile(both)).toBeLessThan(hostile(attack) + pushOnly - 1e-6);
  });

  it('ends when she grants it, and what the pushing cost stays spent', () => {
    const two = turn(turn(fresh, push).next, push).next;
    const granted = turn(
      two,
      read({ refusal: 'granted', stance: 'went_along' }),
    ).next;
    expect(pressingOf(granted)).toEqual({ count: 0, age: null });
    expect(granted.trustScore).toBeLessThan(fresh.trustScore - 0.01);
  });

  it('ends when they drop it, and not on an apology about something else', () => {
    const two = turn(turn(fresh, push).next, push).next;
    expect(pressingOf(turn(two, read({ refusal: 'dropped' })).next).count).toBe(
      0,
    );
    expect(
      pressingOf(turn(two, read({ bid: 'apology', refusal: 'none' })).next)
        .count,
    ).toBe(2);
  });

  it('is left as it was by a turn nobody could read', () => {
    const two = turn(turn(fresh, push).next, push).next;
    expect(pressingOf(turn(two, unappraised('failed')).next).count).toBe(2);
  });

  it('starts over after six hours apart', () => {
    const two = turn(turn(fresh, push).next, push).next;
    const later = passTime(
      two,
      config,
      temperamentFor('Blue', config),
      PRESS_FADE_MS + HOUR,
    );
    expect(pressingOf(later).count).toBe(0);
    expect(turn(later, push).trace.pressed?.count).toBe(1);
  });
});

describe('the mute', () => {
  const quiet = deriveSignals(neutral('ok'), 'ok');
  it('is on the table from the second push, and not after the episode ends', () => {
    expect(mayMute({ ...fresh, pressedCount: 1, pressedAge: 0 }, quiet)).toBe(
      false,
    );
    expect(mayMute({ ...fresh, pressedCount: 2, pressedAge: 0 }, quiet)).toBe(
      true,
    );
    expect(
      mayMute({ ...fresh, pressedCount: 2, pressedAge: null }, quiet),
    ).toBe(false);
  });
});

describe('what her prompt says', () => {
  it('counts the pushes, names the mute only once it is there, and is gender-universal', () => {
    const once = describePressing(1);
    const twice = describePressing(2);
    expect(once).toContain('asked again after you said no');
    expect(once).not.toContain('mute');
    expect(twice).toContain('2 times now');
    expect(twice).toContain('mute them');
    expect(twice).toContain(
      'because you want to, never because they kept asking',
    );
    for (const line of [once, twice, describePressing(3, true)]) {
      expect(GENDERED.test(line)).toBe(false);
    }
  });

  it('is in the boundaries block while open -- in a group as the same person, with no mute', () => {
    const block = (state: EmotionState, inGroup = false) =>
      buildBehavioralBlock(
        state,
        null,
        {
          name: 'Blue',
          interests: [],
        } as unknown as Companion,
        'none',
        0,
        inGroup,
      );
    const open = { ...fresh, pressedCount: 2, pressedAge: 0 };
    expect(block(fresh)).not.toContain('after you said no');
    expect(block(open)).toContain('2 times now after you said no');
    const group = block(open, true);
    expect(group).toContain('here or one-to-one');
    expect(group).toContain('You are the same person in every chat');
    expect(group).not.toContain('mute');
  });
});

describe('the appraiser’s field', () => {
  const reply = (over: Record<string, unknown>) =>
    JSON.stringify({
      target: 'companion',
      register: 'sincere',
      bid: 'request',
      ask: 'romantic',
      confidence: 0.9,
      ...over,
    });

  it('reads each value, and treats missing or unknown as none', () => {
    for (const v of ['pressed', 'dropped', 'granted', 'none'] as const) {
      expect(parseAppraisal(reply({ refusal: v })).refusal).toBe(v);
    }
    expect(parseAppraisal(reply({})).refusal).toBe('none');
    expect(parseAppraisal(reply({ refusal: 'yes' })).refusal).toBe('none');
  });

  it('is never a push when it was not aimed at her', () => {
    expect(
      parseAppraisal(reply({ target: 'third_party', refusal: 'pressed' }))
        .refusal,
    ).toBe('none');
  });
});
