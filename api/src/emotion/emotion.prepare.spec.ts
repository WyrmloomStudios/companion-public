import { EmotionService } from './emotion.service';
import { DEFAULT_EMOTION_CONFIG } from './emotion.engine';
import {
  analyzeScores,
  EMOTION_KEYS,
  neutralResult,
} from '../sentiment/sentiment.math';
import { unappraised } from '../appraisal/appraisal.types';

function fixture() {
  const sentiment = {
    analyze: jest.fn(async () => neutralResult()),
    remember: jest.fn(),
  };
  const appraisal = { appraise: jest.fn(async () => unappraised('skipped')) };
  const service = new EmotionService(
    undefined as any,
    sentiment as any,
    appraisal as any,
    {
      getScheduleState: async () => {
        throw new Error('no schedule');
      },
    } as any,
    { unfelt: async () => [] } as any,

    { unfelt: async () => [], markFelt: async () => undefined } as any,

    undefined as any,
  );
  const internals = service as any;
  const row = {
    ...DEFAULT_EMOTION_CONFIG.baseline,
    closeness: 20,
    trustScore: 0.5,
    familiarity: 0,
    interactionCount: 0,
    userEmotionProfile: {},
    recentBids: [],
    updatedAt: new Date(),
  };
  internals.loadOrInitRow = jest.fn(async () => row);
  internals.companionName = jest.fn(async () => 'Blue');
  internals.persist = jest.fn(async () => undefined);
  return { service, internals, sentiment, appraisal };
}

describe('provisional emotional updates', () => {
  it('applies contextual affect before mood, profile, and committed sentiment history', async () => {
    const f = fixture();
    const text = 'Wonderful. You forgot my birthday again.';
    const literal = analyzeScores(
      EMOTION_KEYS.map((label) => ({
        label,
        score: label === 'admiration' ? 0.9 : 0,
      })),
      text,
      [],
    );
    literal.drift = { direction: 'warming', magnitude: 50 };
    f.sentiment.analyze.mockResolvedValueOnce(literal);
    f.appraisal.appraise.mockResolvedValueOnce({
      ...unappraised('llm'),
      affect: {
        positive: 'sarcastic',
        confidence: 0.95,
        evidence: 'Wonderful',
      },
    });
    const draft = await f.service.prepareMessage(
      'u',
      'c',
      text,
      [],
      new AbortController().signal,
    );
    expect(draft.value.signals.affection).toBe(0);
    expect(draft.value.sentiment.rawScores.admiration).toBe(0.9);
    expect(draft.value.sentiment.effectiveScores?.admiration).toBe(0);
    expect(draft.value.state.userEmotionProfile.admiration).toBe(0);
    expect(draft.value.state.warmth).toBeCloseTo(draft.value.prev.warmth);
    expect(f.sentiment.remember).not.toHaveBeenCalled();
    await draft.commit();
    expect(f.sentiment.remember).toHaveBeenCalledWith(
      expect.any(String),
      draft.value.sentiment,
    );
    expect(f.sentiment.remember).toHaveBeenCalledTimes(1);
  });

  it('remembers ordinary non-provisional reads once, after persistence', async () => {
    const f = fixture();
    f.internals.persist.mockImplementationOnce(async () => {
      expect(f.sentiment.remember).not.toHaveBeenCalled();
    });
    await f.service.processMessage('u', 'c', 'hello');
    expect(f.sentiment.analyze).toHaveBeenCalledWith(
      'hello',
      expect.any(String),
      expect.objectContaining({ remember: false }),
    );
    expect(f.sentiment.remember).toHaveBeenCalledTimes(1);
  });

  it('does not persist mood or drift until commit, and commits only once', async () => {
    const f = fixture();
    const draft = await f.service.prepareMessage(
      'u',
      'c',
      'hello',
      [],
      new AbortController().signal,
    );
    expect(f.internals.persist).not.toHaveBeenCalled();
    expect(f.sentiment.remember).not.toHaveBeenCalled();
    await Promise.all([draft.commit(), draft.commit()]);
    await draft.discard();
    expect(f.internals.persist).toHaveBeenCalledTimes(1);
    expect(f.sentiment.remember).toHaveBeenCalledTimes(1);
    expect(f.sentiment.analyze).toHaveBeenCalledWith(
      'hello',
      expect.any(String),
      expect.objectContaining({ remember: false }),
    );
  });

  it('discards a canceled draft and releases the pair for a new combined intake', async () => {
    const f = fixture();
    const controller = new AbortController();
    const draft = await f.service.prepareMessage(
      'u',
      'c',
      'hello',
      [],
      controller.signal,
    );
    let nextReady = false;
    const next = f.service
      .prepareMessage('u', 'c', 'hello again', [], new AbortController().signal)
      .then((result) => {
        nextReady = true;
        return result;
      });
    await Promise.resolve();
    expect(nextReady).toBe(false);
    controller.abort();
    await draft.discard();
    const replacement = await next;
    expect(f.internals.persist).not.toHaveBeenCalled();
    await replacement.commit();
    expect(f.internals.persist).toHaveBeenCalledTimes(1);
    expect(f.sentiment.remember).toHaveBeenCalledTimes(1);
  });

  it('propagates appraisal cancellation without committing a neutral fallback', async () => {
    const f = fixture();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    f.appraisal.appraise.mockImplementationOnce(async (...args: any[]) => {
      const signal: AbortSignal = args[5];
      entered();
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        }),
      );
    });
    const controller = new AbortController();
    const pending = f.service.prepareMessage(
      'u',
      'c',
      'hello',
      [],
      controller.signal,
    );
    const rejected = expect(pending).rejects.toMatchObject({
      name: 'AbortError',
    });
    await started;
    controller.abort();
    await rejected;
    expect(f.internals.persist).not.toHaveBeenCalled();
    const next = await f.service.prepareMessage(
      'u',
      'c',
      'hello again',
      [],
      new AbortController().signal,
    );
    await next.discard();
  });

  it('reports where reading the message spent its time', async () => {
    const f = fixture();
    const draft = await f.service.prepareMessage(
      'u',
      'c',
      'hello',
      [],
      new AbortController().signal,
    );
    expect(draft.value.timing).toEqual(
      expect.objectContaining({
        lock: expect.any(Number),
        sentiment: expect.any(Number),
        appraiser: expect.any(Number),

        read: 'skipped',
      }),
    );
    await draft.discard();
  });

  it('surfaces a commit failure and still releases the lock', async () => {
    const f = fixture();
    f.internals.persist.mockRejectedValueOnce(new Error('write failed'));
    const draft = await f.service.prepareMessage(
      'u',
      'c',
      'hello',
      [],
      new AbortController().signal,
    );
    await expect(draft.commit()).rejects.toThrow('write failed');
    await draft.discard();
    const next = await f.service.prepareMessage(
      'u',
      'c',
      'again',
      [],
      new AbortController().signal,
    );
    await next.commit();
    expect(f.sentiment.remember).toHaveBeenCalledTimes(1);
  });
});

describe('a hurt she caused, through the service', () => {
  const HOUR = 60 * 60 * 1000;
  const prepare = (f: ReturnType<typeof fixture>, text: string) =>
    f.service.prepareMessage('u', 'c', text, [], new AbortController().signal);

  it('has the next turn read while a hurt is fresh, however flat it is', async () => {
    const f = fixture();
    const loaded = await f.internals.loadOrInitRow();
    f.internals.loadOrInitRow.mockResolvedValue({ ...loaded, hurtAge: HOUR });
    await prepare(f, 'okay. thank you.');
    expect((f.appraisal.appraise.mock.calls[0] as unknown[])[4]).toBe(true);
  });

  it('ages the hurt to now before deciding, so an old one does not force a read', async () => {
    const f = fixture();
    const loaded = await f.internals.loadOrInitRow();
    f.internals.loadOrInitRow.mockResolvedValue({
      ...loaded,
      hurtAge: HOUR,
      updatedAt: new Date(Date.now() - 48 * HOUR),
    });

    await prepare(f, 'what are you up to');
    expect((f.appraisal.appraise.mock.calls[0] as unknown[])[4]).toBe(false);
  });

  it('reads them letting it go after the first day, and nothing else', async () => {
    for (const [text, read] of [
      ["it's okay, thank you", true],
      ['what are you up to', false],
    ] as const) {
      const f = fixture();
      const loaded = await f.internals.loadOrInitRow();
      f.internals.loadOrInitRow.mockResolvedValue({
        ...loaded,
        hurtAge: 30 * HOUR,
      });
      await prepare(f, text);
      expect((f.appraisal.appraise.mock.calls[0] as unknown[])[4]).toBe(read);
    }
  });

  it('leaves the gate alone with nothing open', async () => {
    const f = fixture();
    await prepare(f, 'okay. thank you.');
    expect((f.appraisal.appraise.mock.calls[0] as unknown[])[4]).toBe(false);
  });

  it('opens one when the appraiser hears it', async () => {
    const f = fixture();
    f.appraisal.appraise.mockResolvedValueOnce({
      ...unappraised('llm'),
      target: 'companion',
      confidence: 0.9,
      repair: 'hurt',
    });
    f.sentiment.analyze.mockResolvedValueOnce(
      analyzeScores(
        EMOTION_KEYS.map((label) => ({
          label,
          score: label === 'sadness' ? 0.6 : 0.01,
        })),
        'That really hurt, what you said earlier.',
        [],
      ),
    );
    const draft = await prepare(f, 'That really hurt, what you said earlier.');
    expect(draft.value.state.hurtAge).toBe(0);
  });
});

describe('what the drives are fed, through the service', () => {
  it('reads the gap by the real timestamps the caller gives', async () => {
    const f = fixture();
    const draft = await f.service.prepareMessage(
      'u',
      'c',
      'ok, heading to bed now',
      [],
      new AbortController().signal,
      { sinceTheySpokeMs: 5_000 },
    );
    await draft.commit();
    expect(f.internals.persist).toHaveBeenCalledWith(
      'u',
      'c',
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        turn: expect.objectContaining({ sinceTheySpokeMs: 5_000 }),
      }),

      expect.any(Date),
    );
  });
});
