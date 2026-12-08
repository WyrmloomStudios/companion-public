import { EmotionService } from './emotion.service';
import { DEFAULT_EMOTION_CONFIG } from './emotion.engine';
import { neutralResult } from '../sentiment/sentiment.math';
import { unappraised } from '../appraisal/appraisal.types';
import { Undertaking } from '../expectations/expectations.trust';

const CONVERSATIONAL = 0.5;

function owing(over: Partial<Undertaking> = {}): Undertaking {
  return {
    responsibleActor: 'user',
    basis: 'committed',
    accepted: true,
    resolution: 'missed',
    weight: 1,

    attribution: 'actor',
    noticed: true,
    settledAt: new Date(),
    ...over,
  };
}

function fixture(
  undertakings: Undertaking[] | Error | 'absent' = [],
  trustScore = CONVERSATIONAL,

  closeness = 20,
) {
  const sentiment = {
    analyze: jest.fn(async () => neutralResult()),
    remember: jest.fn(),
  };
  const read = jest.fn(async () => {
    if (undertakings instanceof Error) throw undertakings;
    return undertakings;
  });
  const service = new EmotionService(
    undefined as any,
    sentiment as any,
    { appraise: jest.fn(async () => unappraised('skipped')) } as any,
    {
      getScheduleState: async () => {
        throw new Error('no schedule');
      },
    } as any,
    { unfelt: async () => [] } as any,
    {
      unfelt: async () => [],
      markFelt: async () => undefined,

      ...(undertakings === 'absent' ? {} : { undertakingsFor: read }),
    } as any,

    undefined as any,
  );
  const internals = service as any;
  const row = {
    ...DEFAULT_EMOTION_CONFIG.baseline,
    closeness,
    trustScore,
    familiarity: 0,
    interactionCount: 0,
    userEmotionProfile: {},
    recentBids: [],
    updatedAt: new Date(),
  };
  internals.loadOrInitRow = jest.fn(async () => row);

  internals.companionName = jest.fn(async () => 'Somebody New');
  internals.persist = jest.fn(async () => undefined);
  return {
    service,
    internals,
    read,
    warn: jest.spyOn(internals.logger, 'warn'),
  };
}

async function turn(f: ReturnType<typeof fixture>) {
  const draft = await f.service.prepareMessage(
    'u',
    'c',
    'hello',
    [],
    new AbortController().signal,
  );
  return draft;
}

describe('what their record does to trust', () => {
  it('lowers it for a commitment they took on and missed', async () => {
    const state = await fixture([owing()]).service.settledState('u', 'c');

    expect(state.trustScore).toBeCloseTo(CONVERSATIONAL - 0.03, 5);
  });

  it('raises it for one they came through on', async () => {
    const state = await fixture([
      owing({ resolution: 'fulfilled' }),
    ]).service.settledState('u', 'c');

    expect(state.trustScore).toBeGreaterThan(CONVERSATIONAL);
    expect(state.trustScore).toBeLessThan(CONVERSATIONAL + 0.03);
  });

  it('adds them up', async () => {
    const one = await fixture([owing()]).service.settledState('u', 'c');
    const three = await fixture([
      owing(),
      owing(),
      owing({ resolution: 'fulfilled' }),
    ]).service.settledState('u', 'c');

    expect(three.trustScore).toBeLessThan(one.trustScore);

    const two = await fixture([owing(), owing()]).service.settledState(
      'u',
      'c',
    );
    expect(three.trustScore).toBeGreaterThan(two.trustScore);
  });

  it('leaves it alone when there is nothing on the record', async () => {
    const state = await fixture([]).service.settledState('u', 'c');

    expect(state.trustScore).toBe(CONVERSATIONAL);
  });

  it('exposes the conversational value again once the row is gone', async () => {
    const before = await fixture([owing()]).service.settledState('u', 'c');
    const after = await fixture([]).service.settledState('u', 'c');

    expect(before.trustScore).toBeCloseTo(CONVERSATIONAL - 0.03, 5);
    expect(after.trustScore).toBe(CONVERSATIONAL);
  });

  it.each([
    ['the floor', 0.01, 'missed', 0],
    ['the ceiling', 0.995, 'fulfilled', 1],
  ])('clamps at %s', async (_what, stored, resolution, expected) => {
    const f = fixture([owing({ resolution: resolution })], stored);

    const state = await f.service.settledState('u', 'c');

    expect(state.trustScore).toBe(expected);
  });
});

describe('the row keeps only conversational trust', () => {
  it('persists trust without the derived part', async () => {
    const f = fixture([owing()]);
    const draft = await turn(f);
    await draft.commit();

    expect(f.internals.persist).toHaveBeenCalledTimes(1);
    const persisted = f.internals.persist.mock.calls[0][2];
    expect(persisted.trustScore).toBeCloseTo(CONVERSATIONAL, 5);
  });

  it('still shows the derived part to the caller of that same turn', async () => {
    const f = fixture([owing()]);
    const draft = await turn(f);

    expect(draft.value.state.trustScore).toBeCloseTo(CONVERSATIONAL - 0.03, 5);
    expect(draft.value.prev.trustScore).toBeCloseTo(CONVERSATIONAL - 0.03, 5);
  });

  it('keeps the turn-over-turn delta away from the clamps', async () => {
    const plain = await turn(fixture([]));
    const owed = await turn(fixture([owing()]));

    const was = plain.value.state.trustScore - plain.value.prev.trustScore;
    const now = owed.value.state.trustScore - owed.value.prev.trustScore;
    expect(now).toBeCloseTo(was, 10);
  });

  it('compresses it at the ceiling, which is the documented limit', async () => {
    const draft = await turn(fixture([owing({ resolution: 'fulfilled' })], 1));

    expect(draft.value.state.trustScore).toBe(1);
    expect(draft.value.prev.trustScore).toBe(1);
  });
});

describe('when the record cannot be read', () => {
  it('falls back to conversational trust and says so once', async () => {
    const f = fixture(new Error('no database'));

    const state = await f.service.settledState('u', 'c');

    expect(state.trustScore).toBe(CONVERSATIONAL);
    expect(f.warn).toHaveBeenCalledWith(expect.stringContaining('no database'));
  });

  it('survives the method not being there at all', async () => {
    const f = fixture('absent');

    await expect(f.service.settledState('u', 'c')).resolves.toMatchObject({
      trustScore: CONVERSATIONAL,
    });
  });

  it('reads the record once per turn, not once per consumer', async () => {
    const f = fixture([owing()]);
    await turn(f);

    expect(f.read).toHaveBeenCalledTimes(1);
  });
});

describe('their record reaches how she behaves, not only what she sees', () => {
  it('holds inhibition higher when they have let her down', async () => {
    const plain = await turn(fixture([], 0.6, 50));
    const owed = await turn(fixture([owing(), owing(), owing()], 0.6, 50));

    expect(owed.value.state.inhibition).toBeGreaterThan(
      plain.value.state.inhibition,
    );
  });

  it('lets it fall further when they have come through', async () => {
    const kept = owing({ resolution: 'fulfilled' });
    const plain = await turn(fixture([], CONVERSATIONAL, 50));
    const owed = await turn(fixture([kept, kept, kept], CONVERSATIONAL, 50));

    expect(owed.value.state.inhibition).toBeLessThan(
      plain.value.state.inhibition,
    );
  });

  it('still persists trust without the derived part', async () => {
    const f = fixture([owing(), owing(), owing()]);
    const draft = await turn(f);
    await draft.commit();

    expect(f.internals.persist.mock.calls[0][2].trustScore).toBeCloseTo(
      CONVERSATIONAL,
      5,
    );
  });
});
