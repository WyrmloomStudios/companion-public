import { UNATTRIBUTED } from '../appraisal/appraisal.types';
import {
  applyTurn,
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  initialState,
  passTime,
  RIVAL_MOST,
  TurnInput,
} from '../emotion/emotion.engine';
import { deriveSignals } from '../emotion/emotion.signals';
import { RIVAL_CLEARS_MS } from '../emotion/rival-age';
import { temperamentFor } from '../emotion/temperament';
import { analyzeScores, EMOTION_KEYS } from '../sentiment/sentiment.math';

const HOUR = 60 * 60 * 1000;
const config = DEFAULT_EMOTION_CONFIG;
const temperament = temperamentFor(null, config);

function warmSentiment(text: string) {
  return analyzeScores(
    EMOTION_KEYS.map((label) => ({
      label,
      score: label === 'love' ? 0.8 : label === 'admiration' ? 0.6 : 0,
    })),
    text,
    [],
  );
}

function turn(
  prev: EmotionState,
  over: Partial<TurnInput> & { elsewhere?: number; rival?: number },
): EmotionState {
  const text = 'my ex got in touch and honestly I still want us to be together';
  const sentiment = warmSentiment(text);
  const { elsewhere = 0, rival = 0, ...rest } = over;
  return applyTurn(prev, {
    config,
    temperament,
    elapsedMs: 0,
    sentiment,
    signals: deriveSignals(sentiment, text),
    attribution: { ...UNATTRIBUTED, elsewhere, rival },
    ...rest,
  }).next;
}

describe('somebody else, warmly, through the engine', () => {
  it('moves her once, in proportion, with headroom, and opens the suspicion', () => {
    const start = {
      ...initialState(config),
      guard: 30,
      warmth: 60,
      frustration: 50,
    };
    const quiet = turn(start, { elsewhere: 0.8 });
    const jealous = turn(start, {
      elsewhere: 0.8,
      rival: 0.8,
      possessiveness: 1,
    });
    expect(jealous.guard).toBeGreaterThan(quiet.guard + 5);
    expect(jealous.frustration).toBeGreaterThan(quiet.frustration + 4);
    expect(jealous.warmth).toBeLessThan(quiet.warmth - 3);
    expect(jealous.rivalAge).toBe(0);
    expect(quiet.rivalAge).toBeNull();

    expect(jealous.trustScore).toBeCloseTo(quiet.trustScore, 6);

    const mild = turn(start, { elsewhere: 0.8, rival: 0.8, possessiveness: 0 });
    expect(jealous.guard - quiet.guard).toBeGreaterThan(
      mild.guard - quiet.guard,
    );
    expect(mild.guard).toBeGreaterThan(quiet.guard);
    expect(RIVAL_MOST.guard.floor + RIVAL_MOST.guard.more).toBe(12);
  });

  it('is one episode: another mention while it is open moves nothing and does not restart it', () => {
    const start = { ...initialState(config), guard: 30 };
    const opened = turn(start, {
      elsewhere: 0.8,
      rival: 0.8,
      possessiveness: 1,
    });
    const later = passTime(opened, config, temperament, 5 * HOUR);
    const again = turn(later, {
      elsewhere: 0.8,
      rival: 0.8,
      possessiveness: 1,
    });
    const same = turn(later, { elsewhere: 0.8 });
    expect(again.guard).toBeCloseTo(same.guard, 6);
    expect(again.rivalAge).toBe(5 * HOUR);
  });

  it('admits nothing on a turn that resolves the concern, even with a rival in it', () => {
    const start = { ...initialState(config), guard: 30 };
    const quiet = turn(start, { elsewhere: 0.8 });
    const owned = turn(start, {
      elsewhere: 0.8,
      rival: 0.8,
      possessiveness: 1,
      reassurance: true,
    });
    expect(owned.guard).toBeCloseTo(quiet.guard, 6);
    expect(owned.rivalAge).toBeNull();
  });

  it('admits a rival again once the old episode has expired by the clock, and says so', () => {
    const opened = turn(initialState(config), {
      elsewhere: 0.8,
      rival: 0.8,
      possessiveness: 1,
    });
    const text =
      'my ex got in touch and honestly I still want us to be together';
    const sentiment = warmSentiment(text);
    const again = applyTurn(opened, {
      config,
      temperament,

      elapsedMs: RIVAL_CLEARS_MS + HOUR,
      sentiment,
      signals: deriveSignals(sentiment, text),
      attribution: { ...UNATTRIBUTED, elsewhere: 0.8, rival: 0.8 },
      possessiveness: 1,
    });
    expect(again.trace.rival).toBe(0.8);
    expect(again.next.rivalAge).toBe(0);

    const during = applyTurn(opened, {
      config,
      temperament,
      elapsedMs: HOUR,
      sentiment,
      signals: deriveSignals(sentiment, text),
      attribution: { ...UNATTRIBUTED, elsewhere: 0.8, rival: 0.8 },
      possessiveness: 1,
    });
    expect(during.trace.rival).toBe(0);
  });

  it('closes on the concern being addressed, and lets go after three days', () => {
    const opened = turn(initialState(config), {
      elsewhere: 0.8,
      rival: 0.8,
      possessiveness: 1,
    });
    const addressed = turn(opened, { reassurance: true });
    expect(addressed.rivalAge).toBeNull();
    const stale = passTime(opened, config, temperament, RIVAL_CLEARS_MS + 1);
    expect(stale.rivalAge).toBeNull();
    const still = passTime(opened, config, temperament, RIVAL_CLEARS_MS - 1);
    expect(still.rivalAge).toBe(RIVAL_CLEARS_MS - 1);
  });

  it('does not let warmth about somebody else warm her, or lower her guard', () => {
    const start = { ...initialState(config), guard: 40, warmth: 50 };
    const atHer = turn(start, { elsewhere: 0 });
    const aboutThem = turn(start, { elsewhere: 1 });
    expect(atHer.warmth).toBeGreaterThan(start.warmth);
    expect(aboutThem.warmth).toBeCloseTo(start.warmth, 0);
    expect(atHer.guard).toBeLessThan(start.guard);
    expect(aboutThem.guard).toBeCloseTo(start.guard, 0);
  });
});
