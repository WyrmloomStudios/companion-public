jest.mock('../../src/cdb', () => ({ __esModule: true, default: {} }));

import { and, eq } from 'drizzle-orm';

import { emotionalHistory, emotionalState } from '../../db/schema';
import {
  unappraised,
  attributionFrom,
} from '../../src/appraisal/appraisal.types';
import {
  applyTurn,
  DEFAULT_EMOTION_CONFIG,
  EmotionState,
  initialState,
} from '../../src/emotion/emotion.engine';
import { DrivesRepository } from '../../src/drives/drives.repository';
import { EmotionService } from '../../src/emotion/emotion.service';
import { deriveSignals } from '../../src/emotion/emotion.signals';
import { rowToEmotionState } from '../../src/emotion/emotion.utils';
import { temperamentFor } from '../../src/emotion/temperament';
import { neutralResult } from '../../src/sentiment/sentiment.math';
import { Harness, harness } from './harness';

let h: Harness;
let userId: string;
let companionId: string;

beforeAll(async () => {
  h = await harness();
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  await h.reset();
  ({ userId, companionId } = await h.somebody());
});

function service(): EmotionService {
  const stub = {} as never;
  return new EmotionService(
    h.db,
    stub,
    stub,
    stub,
    { markFelt: () => Promise.resolve() } as never,
    { markFelt: () => Promise.resolve() } as never,

    new DrivesRepository(h.db),
  );
}

type Internals = {
  loadOrInitRow(
    u: string,
    c: string,
  ): Promise<typeof emotionalState.$inferSelect>;
  persist(u: string, c: string, state: EmotionState): Promise<void>;
};

async function readBack(): Promise<EmotionState> {
  const [row] = await h.db
    .select()
    .from(emotionalState)
    .where(
      and(
        eq(emotionalState.userId, userId),
        eq(emotionalState.companionId, companionId),
      ),
    );
  return rowToEmotionState(row);
}

const everythingSet: EmotionState = {
  warmth: 61.5,
  energy: 42.25,
  guard: 17.75,
  playfulness: 73.5,
  frustration: 8.25,
  valence: 55.5,
  intensity: 33.75,
  inhibition: 44.25,
  closeness: 27.5,
  trustScore: 0.625,
  familiarity: 0.375,
  interactionCount: 41,
  userEmotionProfile: { joy: 42, sadness: 7 },
  recentBids: [{ bid: 'affection', age: 1234 }],
  askedForSpaceAge: 3_600_000,
  hurtAge: 7_200_000,
  rivalAge: 10_800_000,
  pressedCount: 2,
  pressedAge: 1_800_000,
  compliance: 0.75,
  askedOfCompanion: true,
  learningAgeMs: 98_765,
  pendingDeference: 0.0125,
  pendingDominance: -0.0045,
  deferenceDrift: 0.05,
  dominanceDrift: -0.03,
};

describe('her state, written and read back', () => {
  it('keeps every field', async () => {
    const s = service() as unknown as Internals;
    await s.loadOrInitRow(userId, companionId);
    await s.persist(userId, companionId, everythingSet);
    const back = await readBack();

    for (const [key, wrote] of Object.entries(everythingSet) as [
      string,
      unknown,
    ][]) {
      const got: unknown = back[key as keyof EmotionState];

      if (typeof wrote === 'number') {
        const kept = typeof got === 'number' && Math.abs(got - wrote) < 1e-4;
        expect({ key, kept, got }).toEqual({ key, kept: true, got });
      } else expect({ key, value: got }).toEqual({ key, value: wrote });
    }
  });

  it('clears what can be cleared', async () => {
    const s = service() as unknown as Internals;
    await s.loadOrInitRow(userId, companionId);
    await s.persist(userId, companionId, everythingSet);
    await s.persist(userId, companionId, {
      ...everythingSet,
      hurtAge: null,
      askedForSpaceAge: null,
      pressedCount: 0,
      pressedAge: null,
      pendingDeference: null,
      pendingDominance: null,
    });
    const back = await readBack();
    expect(back.hurtAge).toBeNull();
    expect(back.pressedAge).toBeNull();
    expect(back.pressedCount).toBe(0);
    expect(back.askedForSpaceAge).toBeNull();
    expect(back.pendingDeference).toBeNull();
    expect(back.pendingDominance).toBeNull();
  });

  it('reads exactly the fields the engine writes', () => {
    const config = DEFAULT_EMOTION_CONFIG;
    const sentiment = neutralResult();
    const { next } = applyTurn(initialState(config), {
      config,
      temperament: temperamentFor('Ember', config),
      elapsedMs: 0,
      sentiment,
      signals: deriveSignals(sentiment, 'hi'),
      attribution: attributionFrom(unappraised('skipped')),
    });
    const produced = Object.keys(next).sort();
    const tested = Object.keys(everythingSet).sort();
    expect(tested).toEqual(produced);
  });
});

describe('her history, turn by turn', () => {
  function bare(): EmotionService {
    const stub = {} as never;
    return new EmotionService(
      h.db,
      stub,
      stub,
      stub,
      { markFelt: () => Promise.resolve() } as never,
      { markFelt: () => Promise.resolve() } as never,
      undefined as never,
    );
  }

  type TurnInternals = {
    loadOrInitRow(u: string, c: string): Promise<unknown>;
    persist(
      u: string,
      c: string,
      state: EmotionState,
      felt: { concerns: string[]; expectations: string[] },
      drives: unknown,
      at: Date,
    ): Promise<void>;
  };

  const felt = { concerns: [], expectations: [] };
  const turn = (room: boolean) => ({
    turn: {} as never,
    seeds: () => Promise.resolve([]),
    room,
  });
  const at = (frustration: number): EmotionState => ({
    ...initialState(DEFAULT_EMOTION_CONFIG),
    frustration,
  });

  it('records her frustration on a one-to-one turn, and a room turn apart', async () => {
    const s = bare() as unknown as TurnInternals;
    await s.loadOrInitRow(userId, companionId);
    await s.persist(userId, companionId, at(77), felt, turn(false), new Date());
    await s.persist(userId, companionId, at(81), felt, turn(true), new Date());

    const rows = await h.db
      .select()
      .from(emotionalHistory)
      .where(
        and(
          eq(emotionalHistory.userId, userId),
          eq(emotionalHistory.companionId, companionId),
        ),
      );
    expect(
      rows.map((r) => [r.trigger, Math.round(r.frustration ?? -1)]).sort(),
    ).toEqual([
      ['group_turn', 81],
      ['turn', 77],
    ]);
  });

  it('reads a week of her being short with them, from one-to-one turns only', async () => {
    const service = bare();
    const s = service as unknown as TurnInternals;
    await s.loadOrInitRow(userId, companionId);
    const now = new Date();
    const hoursAgo = (n: number) => new Date(now.getTime() - n * 3_600_000);

    for (let i = 0; i < 9; i++) {
      await s.persist(
        userId,
        companionId,
        at(85),
        felt,
        turn(true),
        hoursAgo(i * 7 + 1),
      );
    }
    expect(
      (await service.reflection(userId, companionId, now))?.pattern,
    ).toBeNull();

    for (let i = 0; i < 9; i++) {
      await s.persist(
        userId,
        companionId,
        at(85),
        felt,
        turn(false),
        hoursAgo(i * 7 + 2),
      );
    }
    const found = await service.reflection(userId, companionId, now);
    expect(found?.pattern?.sharp).toBe(9);
    expect(found?.reflectedAt).toBeNull();

    await service.markReflected(userId, companionId, now);
    expect(
      (await service.reflection(userId, companionId, now))?.reflectedAt,
    ).toEqual(now);
  });

  it('keeps what she has told, once each, and nothing for a pair with no row', async () => {
    const service = bare();
    const s = service as unknown as TurnInternals;
    expect([...(await service.secretsTold(userId, companionId))]).toEqual([]);

    await s.loadOrInitRow(userId, companionId);
    expect([...(await service.secretsTold(userId, companionId))]).toEqual([]);

    await service.markSecretTold(userId, companionId, 'divorce');
    await service.markSecretTold(userId, companionId, 'divorce');
    await service.markSecretTold(userId, companionId, 'abuela');
    expect(
      [...(await service.secretsTold(userId, companionId))].sort(),
    ).toEqual(['abuela', 'divorce']);
  });
});
