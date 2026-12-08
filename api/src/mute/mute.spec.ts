import {
  DEFAULT_EMOTION_CONFIG,
  initialState,
} from '../emotion/emotion.engine';
import { unappraised } from '../appraisal/appraisal.types';
import { EmotionSignals } from '../emotion/emotion.signals';
import {
  MAX_MUTE_HOURS,
  mayMute,
  MIN_MUTE_HOURS,
  MUTE_TOOL,
  muteHours,
} from './mute';

const calm = initialState(DEFAULT_EMOTION_CONFIG);
const signals = (hostility = 0): EmotionSignals =>
  ({ hostility, distress: 0, observed: true }) as EmotionSignals;

describe('mayMute', () => {
  it('is not on the table in an ordinary conversation', () => {
    expect(mayMute(calm, signals())).toBe(false);
  });

  it('is, once she is done with them', () => {
    const done = {
      ...calm,
      trustScore: 0,
      interactionCount: 60,
      guard: 95,
      warmth: 5,
    };
    expect(mayMute(done, signals())).toBe(true);
  });

  it('is, when she is furious and they are being hostile right now', () => {
    const furious = { ...calm, frustration: 85 };
    expect(mayMute(furious, signals(60))).toBe(true);

    expect(mayMute(furious, signals(0))).toBe(false);
  });

  it('is not, when the hostility is about somebody else', () => {
    const furious = { ...calm, frustration: 85 };
    const landlord = {
      ...unappraised('llm'),
      target: 'third_party' as const,
      confidence: 0.9,
    };
    expect(mayMute(furious, signals(60), landlord)).toBe(false);

    expect(mayMute(furious, signals(60), unappraised('unavailable'))).toBe(
      true,
    );
  });
});

describe('muteHours', () => {
  it('clamps to a sane range', () => {
    expect(muteHours(3)).toBe(3);
    expect(muteHours(0)).toBe(MIN_MUTE_HOURS);
    expect(muteHours(500)).toBe(MAX_MUTE_HOURS);
    expect(muteHours('4')).toBe(4);
    expect(muteHours('forever')).toBeNull();
  });
});

describe('the tool', () => {
  it('tells her distress still gets through', () => {
    const description =
      MUTE_TOOL.type === 'function' ? MUTE_TOOL.function.description : '';
    expect(description).toMatch(/struggling it still gets through/);
  });
});
