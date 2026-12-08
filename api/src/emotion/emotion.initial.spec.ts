import { DEFAULT_EMOTION_CONFIG } from './emotion.engine';
import { initialEmotionRow } from './emotion.initial';

describe("a new relationship from the companion's own defaults", () => {
  it('copies her authored baselines and rates', () => {
    const row = initialEmotionRow('u', 'c', {
      defaultWarmth: 71,
      defaultWarmthBaseline: 65,
      warmthDecayRate: 0.2,
      defaultCloseness: 5,
    } as never);

    expect(row).toMatchObject({
      userId: 'u',
      companionId: 'c',
      warmth: 71,
      warmthBaseline: 65,
      warmthDecayRate: 0.2,
      closeness: 5,
      trustScore: 0.5,
      familiarity: 0,
      interactionCount: 0,
    });
  });

  it('falls back to the configured baseline where she has none', () => {
    const row = initialEmotionRow('u', 'c', undefined);

    expect(row.warmth).toBe(DEFAULT_EMOTION_CONFIG.baseline.warmth);
    expect(row.inhibitionDecayRate).toBe(
      DEFAULT_EMOTION_CONFIG.decayRate.inhibition,
    );
    expect(row.closeness).toBe(0);
  });
});
