import { HfRefused, SentimentService } from './sentiment.service';
import { neutralResult } from './sentiment.math';

const config = (key: string | null, url?: string) =>
  ({
    get: (name: string) => (name === 'HF_API_KEY' ? key : url),
  }) as unknown as ConstructorParameters<typeof SentimentService>[0];

function serving(answer: () => Promise<unknown>) {
  const service = new SentimentService(config('a-key'));
  built.push(service);
  const calls = jest.fn(answer);

  (service as unknown as { callApi: unknown }).callApi = calls;

  for (const level of ['warn', 'error', 'log', 'debug'] as const) {
    jest.spyOn(service['logger'], level).mockImplementation(() => undefined);
  }

  return { service, calls };
}

const scores = async () => [{ label: 'joy', score: 0.9 }];
const refusedWith = (status: number) => async () => {
  throw new HfRefused(status, 'nope');
};

const built: SentimentService[] = [];

describe('inference endpoint configuration', () => {
  it.each([
    [
      ' https://router.huggingface.co/hf-inference/models/cirimus/modernbert-base-go-emotions ',
      'https://router.huggingface.co/hf-inference/models/cirimus/modernbert-base-go-emotions',
    ],
    [
      undefined,
      'https://router.huggingface.co/hf-inference/models/SamLowe/roberta-base-go_emotions',
    ],
    [
      '  ',
      'https://router.huggingface.co/hf-inference/models/SamLowe/roberta-base-go_emotions',
    ],
  ])(
    'uses the configured endpoint or legacy default (%s)',
    async (url, expected) => {
      const service = new SentimentService(config('a-key', url));
      built.push(service);
      jest.spyOn(service['logger'], 'log').mockImplementation(() => undefined);

      jest
        .spyOn(AbortSignal, 'timeout')
        .mockReturnValue(new AbortController().signal);
      const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => [[{ label: 'joy', score: 0.9 }]],
      } as Response);
      await service.onModuleInit();
      await service.analyze('I am happy.', 'test');
      expect(service.isReady()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [endpoint, request] of fetchMock.mock.calls) {
        expect(endpoint).toBe(expected);
        expect(request?.headers).toEqual(
          expect.objectContaining({ Authorization: 'Bearer a-key' }),
        );
        expect(JSON.parse(request?.body as string).parameters).toEqual({
          top_k: null,
          function_to_apply: 'sigmoid',
        });
      }
    },
  );
});

afterEach(() => {
  for (const service of built.splice(0)) service.onModuleDestroy();
  jest.restoreAllMocks();
});

describe('when the account is the problem', () => {
  it.each([401, 402, 403, 404])(
    'stops asking after a %i at warm-up',
    async (status) => {
      const { service, calls } = serving(refusedWith(status));

      await service.onModuleInit();
      expect(calls).toHaveBeenCalledTimes(1);

      const result = await service.analyze('hello there', 'conversation');

      expect(result.axes).toBeDefined();
      expect(calls).toHaveBeenCalledTimes(1);
    },
  );

  it('stops asking once a live call is refused for credits', async () => {
    const { service, calls } = serving(scores);

    await service.onModuleInit();
    calls.mockImplementation(refusedWith(402));

    await service.analyze('first', 'conversation');
    const spent = calls.mock.calls.length;

    await service.analyze('second', 'conversation');
    await service.analyze('third', 'conversation');

    expect(calls.mock.calls.length).toBe(spent);
  });
});

describe('when it might just be a bad moment', () => {
  it.each([429, 500, 503])(
    'keeps asking after a %i at warm-up',
    async (status) => {
      const { service, calls } = serving(refusedWith(status));

      await service.onModuleInit();
      await service.analyze('hello there', 'conversation');

      expect(calls.mock.calls.length).toBeGreaterThan(1);
    },
  );

  it('keeps asking when a call simply throws', async () => {
    const { service, calls } = serving(async () => {
      throw new Error('socket hang up');
    });

    await service.onModuleInit();
    await service.analyze('first', 'conversation');
    await service.analyze('second', 'conversation');

    expect(calls.mock.calls.length).toBeGreaterThan(2);
  });

  it('keeps asking after a 418', async () => {
    const { service, calls } = serving(refusedWith(418));

    await service.onModuleInit();
    await service.analyze('hello there', 'conversation');

    expect(calls.mock.calls.length).toBeGreaterThan(1);
  });
});

describe('with no key at all', () => {
  it('does not put an unobserved fallback into sentiment history', () => {
    const service = new SentimentService(config(null));
    built.push(service);
    const getWindow = jest.spyOn(
      service as unknown as { getWindow: (id: string) => unknown },
      'getWindow',
    );
    service.remember('conversation', neutralResult());
    expect(getWindow).not.toHaveBeenCalled();
  });
  it('never asks', async () => {
    const service = new SentimentService(config(null));
    built.push(service);
    const calls = jest.fn(scores);
    (service as unknown as { callApi: unknown }).callApi = calls;
    jest.spyOn(service['logger'], 'warn').mockImplementation(() => undefined);

    await service.onModuleInit();
    await service.analyze('hello there', 'conversation');

    expect(calls).not.toHaveBeenCalled();
  });
});

describe('keeping the model warm for whoever arrives', () => {
  type Internals = { lastAnsweredAt: number };
  const longAgo = (service: SentimentService) => {
    (service as unknown as Internals).lastAnsweredAt = 0;
  };

  it('warms a model that has been idle, once, however often it is asked', async () => {
    const { service, calls } = serving(scores);
    await service.onModuleInit();
    longAgo(service);
    calls.mockClear();
    service.warm();
    service.warm();
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it('does not warm a model that answered recently', async () => {
    const { service, calls } = serving(scores);
    await service.onModuleInit();
    calls.mockClear();
    service.warm();
    expect(calls).not.toHaveBeenCalled();
  });

  it('makes a message wait for a warm-up in flight, not race it', async () => {
    let finishWarming!: () => void;
    const { service, calls } = serving(scores);
    await service.onModuleInit();
    longAgo(service);
    calls.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWarming = () => resolve([{ label: 'joy', score: 0.9 }]);
        }),
    );
    calls.mockClear();
    service.warm();
    const reading = service.analyze('hi', 'c1');
    await Promise.resolve();

    expect(calls).toHaveBeenCalledTimes(1);
    finishWarming();
    await reading;
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('gives a probably-cold call longer, and a warm one the usual deadline', async () => {
    const { service, calls } = serving(scores);
    await service.onModuleInit();
    calls.mockClear();
    await service.analyze('hi', 'c1');
    expect((calls.mock.calls[0] as unknown[])[2]).toBe(8000);
    longAgo(service);
    await service.analyze('hi again', 'c1');
    expect((calls.mock.calls[1] as unknown[])[2]).toBe(15000);
  });

  it('shrugs off a failed warm-up and still reads the message', async () => {
    const { service, calls } = serving(scores);
    await service.onModuleInit();
    longAgo(service);
    calls.mockImplementationOnce(() => Promise.reject(new Error('cold')));
    service.warm();
    const result = await service.analyze('hi', 'c1');
    expect(result.confidence).toBeGreaterThan(0);
  });
});
