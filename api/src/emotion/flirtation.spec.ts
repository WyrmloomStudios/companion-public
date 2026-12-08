import { Companion } from '../companions/companions.service';
import {
  Appraisal,
  attributionFrom,
  unappraised,
} from '../appraisal/appraisal.types';
import { interpretAffect } from '../appraisal/appraisal.affect';
import { analyzeScores, EMOTION_KEYS } from '../sentiment/sentiment.math';
import {
  applyTurn,
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  flirtPleasure,
  initialState,
} from './emotion.engine';
import { buildBehavioralBlock } from './emotion.narrate';
import { deriveSignals } from './emotion.signals';
import { Temperament, TEMPERAMENTS, temperamentFor } from './temperament';

const flirting: Appraisal = {
  ...unappraised('llm'),
  target: 'companion',
  register: 'playful',
  bid: 'flirtation',
  confidence: 0.9,
};

function message(desire: number, text = 'I like your voice. A lot.') {
  return analyzeScores(
    EMOTION_KEYS.map((label) => ({
      label,
      score: label === 'desire' ? desire : label === 'admiration' ? 0.2 : 0.01,
    })),
    text,
    [],
  );
}

function warmthFrom(
  name: string,
  start: EmotionState,
  appraisal: Appraisal,
  desire = 0.02,
): { warmth: number; guard: number } {
  const config = DEFAULT_EMOTION_CONFIG;
  const sentiment = message(desire);
  const before = start;
  const { next } = applyTurn(before, {
    config,
    temperament: temperamentFor(name, config),
    sentiment,
    signals: deriveSignals(sentiment, 'I like your voice. A lot.'),
    attribution: attributionFrom(appraisal, before.closeness > 25),
    elapsedMs: 0,
    bid: appraisal.bid,
    uptake: appraisal.uptake,
    stance: appraisal.stance,
    ask: appraisal.ask,
  });
  return {
    warmth: next.warmth - before.warmth,
    guard: next.guard - before.guard,
  };
}

const fresh = initialState(DEFAULT_EMOTION_CONFIG);
const close: EmotionState = {
  ...fresh,
  closeness: 60,
  trustScore: 0.8,
  familiarity: 0.5,
  interactionCount: 200,
};

describe('flirtPleasure', () => {
  it('is nothing unless the appraiser read flirtation', () => {
    expect(flirtPleasure(0, 80, 1, 1, 1)).toBe(0);
  });

  it('pleases a receptive companion more than an unreceptive one, from a stranger', () => {
    expect(flirtPleasure(0.9, 2, 1, 0.75, 0)).toBeGreaterThan(
      flirtPleasure(0.9, 2, 1, 0.3, 0) * 2,
    );
  });

  it('pleases anybody once they are close', () => {
    expect(flirtPleasure(0.9, 2, 1, 0.1, 1)).toBeCloseTo(
      flirtPleasure(0.9, 2, 1, 0.9, 1),
      6,
    );
  });

  it('needs no measurable desire, and measured desire adds to it', () => {
    expect(flirtPleasure(0.9, 0, 1, 0.75, 0)).toBeGreaterThan(3);
    expect(flirtPleasure(0.9, 60, 1, 0.75, 0)).toBeGreaterThan(
      flirtPleasure(0.9, 0, 1, 0.75, 0),
    );
  });

  it('habituates as a whole, once', () => {
    expect(flirtPleasure(0.9, 30, 0.5, 0.75, 0)).toBeCloseTo(
      flirtPleasure(0.9, 30, 1, 0.75, 0) / 2,
      6,
    );
  });
});

describe('being flirted with, through the engine', () => {
  it('warms a companion who likes it, even from a stranger', () => {
    expect(warmthFrom('Darek', fresh, flirting).warmth).toBeGreaterThan(3);
  });

  it('warms one who does not, much less, until they are close', () => {
    const stranger = warmthFrom('Ember', fresh, flirting).warmth;
    expect(stranger).toBeLessThan(warmthFrom('Darek', fresh, flirting).warmth);
    expect(warmthFrom('Ember', close, flirting).warmth).toBeGreaterThan(
      stranger + 2,
    );
  });

  it('is the appraisal doing it, not the words', () => {
    const unread = warmthFrom('Darek', fresh, unappraised('skipped')).warmth;
    expect(warmthFrom('Darek', fresh, flirting).warmth).toBeGreaterThan(
      unread + 3,
    );
  });

  it('gives nothing for flirting the sarcasm check found mocking', () => {
    const config = DEFAULT_EMOTION_CONFIG;
    const text = 'Oh so romantic. You forgot again.';
    const mocking: Appraisal = {
      ...flirting,
      affect: {
        positive: 'sarcastic',
        confidence: 0.95,
        evidence: 'so romantic',
      },
    };
    const corrected = interpretAffect(message(0.02, text), mocking, text);
    expect(corrected.effectiveScores).toBeDefined();
    const turn = (appraisal: Appraisal) =>
      applyTurn(fresh, {
        config,
        temperament: temperamentFor('Darek', config),
        sentiment: corrected,
        signals: deriveSignals(corrected, text),
        attribution: attributionFrom(appraisal, false),
        elapsedMs: 0,
        bid: appraisal.bid,
      }).next.warmth;
    expect(turn(mocking)).toBeCloseTo(turn(unappraised('skipped')), 6);
  });

  it('stiffens a receptive companion less at wanting that arrives early', () => {
    const keen = (name: string) => warmthFrom(name, fresh, flirting, 0.9);
    expect(keen('Darek').guard).toBeLessThan(keen('Ember').guard);
  });
});

describe('what the prompt says about it', () => {
  const block = (name: string, state: EmotionState) =>
    buildBehavioralBlock(state, null, {
      name,
      interests: [],
    } as unknown as Companion);

  it('tells a receptive companion she may enjoy flirting, early on', () => {
    expect(block('Darek', fresh)).toContain('You like being flirted with');
    expect(block('Ember', fresh)).toContain('does not do much for you');
  });

  it('says nothing extra once they are close, where the usual rules govern', () => {
    for (const name of ['Darek', 'Ember']) {
      const text = block(name, close);
      expect(text).not.toContain('You like being flirted with');
      expect(text).not.toContain('does not do much for you');
    }
  });

  it('has a value for every authored companion, and a modest one otherwise', () => {
    for (const t of Object.values(TEMPERAMENTS)) {
      expect(t.flirtReceptivity).toBeGreaterThan(0);
      expect(t.flirtReceptivity).toBeLessThanOrEqual(1);
    }
    const unauthored: Temperament = temperamentFor(
      'Somebody New',
      DEFAULT_EMOTION_CONFIG,
    );
    expect(unauthored.flirtReceptivity).toBe(0.3);
  });
});

describe('what the prose says about flirting, now in authored vectors', () => {
  it('keeps the stated flirt receptivity when the vector is authored', () => {
    expect(
      temperamentFor('Dawn', DEFAULT_EMOTION_CONFIG).flirtReceptivity,
    ).toBe(0.75);
    expect(
      temperamentFor('Nour', DEFAULT_EMOTION_CONFIG).flirtReceptivity,
    ).toBe(0.25);
    expect(
      temperamentFor('Blue', DEFAULT_EMOTION_CONFIG).flirtReceptivity,
    ).toBe(0.5);
  });
});
