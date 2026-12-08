import { emotionalState } from '../../db/schema';
import { DEFAULT_EMOTION_CONFIG } from './emotion.engine';
import { currentState, rowToEmotionState } from './emotion.utils';
import { temperamentFor } from './temperament';

type DbRow = typeof emotionalState.$inferSelect;

const DAY = 24 * 60 * 60 * 1000;

function row(overrides: Partial<DbRow> = {}): DbRow {
  return {
    userId: 'u1',
    companionId: 'c1',
    ...DEFAULT_EMOTION_CONFIG.baseline,
    closeness: 60,
    trustScore: 0.8,
    familiarity: 0,
    interactionCount: 20,
    userEmotionProfile: {},
    recentBids: [],
    askedForSpaceAge: null,
    compliance: 0.5,
    askedOfCompanion: false,
    learningAgeMs: 0,
    deferenceDrift: 0,
    dominanceDrift: 0,
    updatedAt: new Date(),
    ...overrides,
  } as unknown as DbRow;
}

describe('what she feels now, rather than when it was written', () => {
  const andrea = temperamentFor('Andrea', DEFAULT_EMOTION_CONFIG);
  const now = Date.now();

  it('ages the disposition over a fortnight of silence', () => {
    const written = row({
      dominanceDrift: -0.2,
      updatedAt: new Date(now - 14 * DAY),
    });

    expect(rowToEmotionState(written).dominanceDrift).toBe(-0.2);

    expect(currentState(written, andrea, now).dominanceDrift).toBeCloseTo(
      -0.151,
      3,
    );
  });

  it('accrues the learning bank the turn path would have accrued', () => {
    const written = row({
      learningAgeMs: 0,
      updatedAt: new Date(now - 14 * DAY),
    });

    expect(currentState(written, andrea, now).learningAgeMs).toBe(
      6 * 60 * 60 * 1000,
    );
  });

  it('drops echoes that a fortnight has finished with', () => {
    const written = row({
      recentBids: [{ bid: 'affection', age: 0 }],
      updatedAt: new Date(now - 14 * DAY),
    });

    expect(currentState(written, andrea, now).recentBids).toEqual([]);
  });

  it('still ages a request for space, which it always did', () => {
    const written = row({
      askedForSpaceAge: 0,
      updatedAt: new Date(now - 2 * DAY),
    });

    expect(currentState(written, andrea, now).askedForSpaceAge).toBe(2 * DAY);
  });

  it('advances nothing for a row with no timestamp', () => {
    const written = row({ dominanceDrift: -0.2, updatedAt: null });

    expect(currentState(written, andrea, now).dominanceDrift).toBe(-0.2);
  });
});

describe('how long ago they asked for space, in a 32-bit column', () => {
  const INT_MAX = 2 ** 31 - 1;
  const andrea = temperamentFor('Andrea', DEFAULT_EMOTION_CONFIG);
  const now = Date.now();

  it('stays inside the column however long ago it was', () => {
    const written = row({
      askedForSpaceAge: 20 * DAY,
      updatedAt: new Date(now - 10 * DAY),
    });
    const aged = currentState(written, andrea, now).askedForSpaceAge;
    expect(aged).not.toBeNull();
    expect(aged!).toBeLessThanOrEqual(INT_MAX);
  });

  it('still reads as long ago to the only rule that asks', () => {
    const aged = currentState(
      row({ askedForSpaceAge: 20 * DAY, updatedAt: new Date(now - 10 * DAY) }),
      andrea,
      now,
    ).askedForSpaceAge;
    expect(aged!).toBeGreaterThan(3 * DAY);
  });

  it('ages a recent one exactly, as before', () => {
    const aged = currentState(
      row({ askedForSpaceAge: DAY, updatedAt: new Date(now - DAY) }),
      andrea,
      now,
    ).askedForSpaceAge;
    expect(aged!).toBeCloseTo(2 * DAY, -3);
  });
});
