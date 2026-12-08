import { parseAppraisal } from '../appraisal/appraisal.prompt';
import {
  Appraisal,
  attributionFrom,
  unappraised,
} from '../appraisal/appraisal.types';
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
import { buildEmotionalBlock } from './emotion.narrate';
import { deriveSignals, needsAppraisal } from './emotion.signals';
import {
  ageHurt,
  describeRemorse,
  HURT_FRESH_MS,
  HURT_RETENTION_MS,
  nextHurtAge,
  repairInProgress,
  soundsLikeMakingUp,
} from './remorse';
import { temperamentFor } from './temperament';

const HOUR = 60 * 60 * 1000;
const config = DEFAULT_EMOTION_CONFIG;

const read = (over: Partial<Appraisal>): Appraisal => ({
  ...unappraised('llm'),
  target: 'companion',
  confidence: 0.9,
  ...over,
});
const hurt = read({ repair: 'hurt' });
const accepted = read({ repair: 'accepted' });

function wounded(text: string) {
  return analyzeScores(
    EMOTION_KEYS.map((label) => ({
      label,
      score:
        label === 'sadness'
          ? 0.7
          : label === 'disappointment'
            ? 0.6
            : label === 'annoyance'
              ? 0.35
              : 0.01,
    })),
    text,
    [],
  );
}

function turn(
  start: EmotionState,
  appraisal: Appraisal,
  text = 'That really hurt, what you said earlier.',
) {
  const sentiment = wounded(text);
  return applyTurn(start, {
    config,
    temperament: temperamentFor('Ember', config),
    elapsedMs: 0,
    sentiment,
    signals: deriveSignals(sentiment, text),
    attribution: attributionFrom(appraisal, false),
    bid: appraisal.bid,
    repair: appraisal.repair,
  }).next;
}

const fresh = initialState(config);

describe('the open hurt', () => {
  it('opens on a confident hurt, and a second one refreshes it', () => {
    expect(nextHurtAge(null, 0.9, 'hurt', 0.9)).toBe(0);
    expect(nextHurtAge(5 * HOUR, 0.9, 'hurt', 0.9)).toBe(0);
  });

  it('does not open on an unsure one', () => {
    expect(nextHurtAge(null, 0.3, 'hurt', 0.3)).toBeNull();
  });

  it('closes when they accept her making it right, and only then', () => {
    expect(nextHurtAge(2 * HOUR, 0, 'accepted', 0.9)).toBeNull();
    expect(nextHurtAge(2 * HOUR, 0, 'accepted', 0.3)).toBe(2 * HOUR);
    expect(nextHurtAge(2 * HOUR, 0, 'none', 0.9)).toBe(2 * HOUR);

    expect(nextHurtAge(null, 0, 'accepted', 0.9)).toBeNull();
  });

  it('ages forward and stops being raised after a week', () => {
    expect(ageHurt(HOUR, 2 * HOUR)).toBe(3 * HOUR);
    expect(ageHurt(null, HOUR)).toBeNull();
    expect(ageHurt(HURT_RETENTION_MS - HOUR, 2 * HOUR)).toBeNull();

    expect(HURT_RETENTION_MS).toBeLessThan(2 ** 31 - 1);
  });

  it('has every turn read while it is fresh', () => {
    expect(repairInProgress(HOUR)).toBe(true);
    expect(repairInProgress(HURT_FRESH_MS + 1)).toBe(false);
    expect(repairInProgress(null)).toBe(false);
  });
});

describe('through the engine', () => {
  it('does not warm her toward someone she hurt', () => {
    const unread = turn(fresh, unappraised('skipped'));
    const owned = turn(fresh, hurt);
    expect(unread.warmth - fresh.warmth).toBeGreaterThan(3);
    expect(owned.warmth - fresh.warmth).toBeLessThan(1.5);
  });

  it('keeps most of it out of guard and frustration, without making her cold', () => {
    const unread = turn(fresh, unappraised('skipped'));
    const owned = turn(fresh, hurt);
    expect(owned.guard).toBeLessThan(unread.guard);
    expect(owned.frustration).toBeLessThan(unread.frustration);
    expect(owned.warmth - fresh.warmth).toBeGreaterThan(-3);
  });

  it('remembers it, and lets acceptance close it', () => {
    const after = turn(fresh, hurt);
    expect(after.hurtAge).toBe(0);
    const later = passTime(
      after,
      config,
      temperamentFor('Ember', config),
      HOUR,
    );
    expect(later.hurtAge).toBe(HOUR);
    const forgiven = turn(later, accepted, "it's fine, I forgive you");
    expect(forgiven.hurtAge).toBeNull();
  });

  it('leaves it open through a turn nobody looked at', () => {
    const after = turn(fresh, hurt);
    expect(turn(after, unappraised('skipped'), 'ok').hurtAge).toBe(0);
  });
});

describe('what does not count as a hurt to own', () => {
  it('is not contempt, which stays an attack', () => {
    const contempt = read({ bid: 'attack', repair: 'hurt' });
    expect(attributionFrom(contempt).reproach).toBe(0);
    expect(attributionFrom(contempt).hostility).toBe(0.9);
    expect(turn(fresh, contempt).hurtAge).toBeNull();
  });

  it('is not play', () => {
    const banter = read({ register: 'playful', repair: 'hurt' });
    expect(attributionFrom(banter, true).reproach).toBe(0);
    expect(turn(fresh, banter).hurtAge).toBeNull();
  });
});

describe('agreeing with the prompt', () => {
  it('withholds all the warmth once the hurt is sure enough to open', () => {
    const unsure = read({ repair: 'hurt', confidence: 0.6 });
    const after = turn(fresh, unsure);
    expect(after.hurtAge).toBe(0);
    expect(after.warmth - fresh.warmth).toBeLessThan(1.5);
  });

  it('does not let a warming window give it back', () => {
    const text = "I'm not mad, just really hurt.";
    const warming = {
      ...wounded(text),
      drift: { direction: 'warming' as const, magnitude: 23 },
    };
    const next = applyTurn(fresh, {
      config,
      temperament: temperamentFor('Ember', config),
      elapsedMs: 0,
      sentiment: warming,
      signals: deriveSignals(warming, text),
      attribution: attributionFrom(hurt, false),
      bid: hurt.bid,
      repair: hurt.repair,
    }).next;
    expect(next.warmth - fresh.warmth).toBeLessThan(1.5);
  });

  it('keeps an escalating window out of guard for a hurt', () => {
    const text = 'That really hurt, what you said earlier.';
    const escalating = {
      ...wounded(text),
      drift: { direction: 'escalating' as const, magnitude: 45 },
    };
    const guardFrom = (sentiment: SentimentResult) =>
      applyTurn(fresh, {
        config,
        temperament: temperamentFor('Akiko', config),
        elapsedMs: 0,
        sentiment,
        signals: deriveSignals(sentiment, text),
        attribution: attributionFrom(hurt, false),
        bid: hurt.bid,
        repair: hurt.repair,
      }).next.guard;
    expect(guardFrom(escalating) - guardFrom(wounded(text))).toBeLessThan(5);
  });
});

describe('the gate', () => {
  const flat = (text: string) =>
    deriveSignals(
      analyzeScores(
        EMOTION_KEYS.map((label) => ({
          label,
          score: label === 'neutral' ? 0.9 : 0.01,
        })),
        text,
        [],
      ),
      text,
    );
  const cue = (text: string) => flat(text).grievance > 0;

  it.each([
    'That really hurt, what you said earlier.',
    "Honestly I'm disappointed. You said you'd be there.",
    'I feel let down',
    'why would you do that',
    'You forgot my birthday again.',
    "I'm not mad, just really hurt.",
    "I needed you yesterday and you just weren't there.",
    'I needed you to be there',
    'you hurt me',
    'You promised you would not tell anyone.',
  ])('buys a look at %p', (text) => {
    expect(cue(text)).toBe(true);
    expect(needsAppraisal(flat(text))).toBe(true);
  });

  it.each([
    "I'm scared about my test results.",
    'My boss keeps ignoring my work.',
    'I hurt my ankle running',
    'I needed you to grab milk',
    'ok',

    'how would you describe yourself?',
    'how would you feel about pizza tonight',
    'why would you think that?',
    'how could you not love this song',
    'you promised to show me the photos!',
    "you said you'd send me that recipe",
    "I'm so disappointed the finale was bad",
    'I just hurt my back lifting boxes',
    'it hurts so much, my tooth',
    'did you hurt yourself?',
    "you didn't ask but here's my take",
  ])('leaves %p alone', (text) => {
    expect(cue(text)).toBe(false);
  });
});

describe('what the appraiser may say', () => {
  const base = {
    target: 'companion',
    register: 'sincere',
    bid: 'none',
    confidence: 0.9,
    evidence: 'that really hurt',
  };

  it('reads hurt and accepted', () => {
    expect(
      parseAppraisal(JSON.stringify({ ...base, repair: 'hurt' })).repair,
    ).toBe('hurt');
    expect(
      parseAppraisal(JSON.stringify({ ...base, repair: 'accepted' })).repair,
    ).toBe('accepted');
  });

  it('treats a missing or unknown value as none, without failing the reading', () => {
    for (const repair of [undefined, 'sorry', 3]) {
      const appraisal = parseAppraisal(JSON.stringify({ ...base, repair }));
      expect(appraisal.source).toBe('llm');
      expect(appraisal.repair).toBe('none');
    }
  });

  it('only stands when the turn was aimed at her', () => {
    expect(
      parseAppraisal(
        JSON.stringify({ ...base, target: 'third_party', repair: 'hurt' }),
      ).repair,
    ).toBe('none');
  });

  it('turns a hurt into reproach, and stops venting about it counting as elsewhere', () => {
    expect(attributionFrom(hurt).reproach).toBe(0.9);
    const strugglingBecauseOfHer = read({
      bid: 'support_seeking',
      repair: 'hurt',
    });
    expect(attributionFrom(strugglingBecauseOfHer).elsewhere).toBe(0);
    expect(attributionFrom(strugglingBecauseOfHer).reproach).toBe(0.9);
  });
});

describe('what the prompt says', () => {
  it('raises it while it is open, and says not to keep apologising', () => {
    const block = buildEmotionalBlock({ ...fresh, hurtAge: HOUR });
    expect(block).toContain('something you did hurt them');
    expect(block).toContain('do not keep saying it');
  });

  it('tells her to ask rather than guess when she cannot see what it was', () => {
    expect(describeRemorse(HOUR).join(' ')).toContain(
      'ask, rather than guessing',
    );
  });

  it('gives way to estrangement, which says she owes them nothing', () => {
    const done: EmotionState = {
      ...fresh,
      trustScore: 0,
      interactionCount: 60,
      guard: 95,
      warmth: 5,
      hurtAge: HOUR,
    };
    expect(buildEmotionalBlock(done)).not.toContain('make it right');
  });

  it('quietens it once it is older, and drops it once closed', () => {
    expect(describeRemorse(2 * HURT_FRESH_MS).join(' ')).toContain(
      'Do not dwell on it in every message',
    );
    expect(buildEmotionalBlock({ ...fresh, hurtAge: null })).not.toContain(
      'hurt them',
    );
  });
});

describe('them letting it go, after the first day', () => {
  it.each([
    "it's okay, thank you",
    'I forgive you',
    "we're good",
    'thank you for saying that',
    'I appreciate that',
    'apology accepted',
    'It’s fine',

    'okay. thank you.',
    'thank you',
    'ok thanks',
    'all good',
    "it's all good",
    'I accept your apology',
    "don't worry",
    'thanks for the apology',
    'itʼs fine',
    'were good',
  ])('buys a look at %p', (text) => {
    expect(soundsLikeMakingUp(text)).toBe(true);
  });

  it.each([
    "what's for dinner",
    'I am so tired',
    'ok',

    'the kids were good today',
    'the results were ok',
    'thanks for that recipe',
    'I appreciate it when my boss notices',
  ])('leaves %p alone', (text) => {
    expect(soundsLikeMakingUp(text)).toBe(false);
  });
});
