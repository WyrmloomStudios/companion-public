import OpenAI from 'openai';
import { LlmService } from './llm.service';
import { RequestGate } from './llm.gate';
import { visionRetryDelay } from './vision.retry';

const overloaded = { status: 429, error: { code: '1305' } };
const picture = [{ url: 'https://example.test/photo.jpg' }];
function fixture() {
  const service: any = Object.create(LlmService.prototype);
  const create = jest
    .fn()
    .mockResolvedValue({ choices: [{ message: { content: 'a picture' } }] });
  const endpoint = {
    model: 'test',
    client: { chat: { completions: { create } } },
  };
  service.endpoints = { vision: endpoint, chat: endpoint };
  service.gate = new RequestGate(1);
  service.gates = new Map();
  service.logger = { debug: jest.fn(), warn: jest.fn() };
  return {
    service: service as LlmService,
    create,
    gate: service.gate as RequestGate,
  };
}

describe('vision retry policy', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each([
    overloaded,
    { status: 429 },
    { status: 403 },
    { status: 408 },
    { status: 409 },
    { status: 503 },
    new OpenAI.APIConnectionError({ message: 'offline' }),
  ])('retries transient failure %p', (error) => {
    expect(visionRetryDelay(error, 0)).toBeGreaterThanOrEqual(1500);
  });
  it.each([
    { status: 429, error: { code: 1113 } },
    { status: 429, code: 'insufficient_quota' },
    { status: 401 },
    { status: 400 },
    new Error('invalid picture'),
  ])('does not retry permanent failure %p', (error) => {
    expect(visionRetryDelay(error, 0)).toBeNull();
  });
  it('backs off exponentially with bounded jitter', () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    expect(
      [0, 1, 2, 6].map((attempt) => visionRetryDelay(overloaded, attempt)),
    ).toEqual([1500, 3000, 6000, 6000]);
  });
  it('honors Retry-After seconds, milliseconds and dates', () => {
    jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-09T12:00:00Z'));
    for (const [headers, delay] of [
      [new Headers({ 'retry-after': '12' }), 12000],
      [new Headers({ 'retry-after-ms': '2500' }), 2500],
      [new Headers({ 'retry-after': 'Fri, 09 Oct 2026 12:00:10 GMT' }), 10000],
    ] as const)
      expect(visionRetryDelay({ ...overloaded, headers }, 0)).toBe(delay);
    expect(
      visionRetryDelay(
        { ...overloaded, headers: new Headers({ 'retry-after': '120' }) },
        0,
      ),
    ).toBeNull();
    expect(
      visionRetryDelay(
        { ...overloaded, headers: new Headers({ 'x-should-retry': 'false' }) },
        0,
      ),
    ).toBeNull();
  });
});

describe('vision retries through the shared gate', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('succeeds after more than the old three retries without SDK retry multiplication', async () => {
    const f = fixture();
    for (let i = 0; i < 4; i++) f.create.mockRejectedValueOnce(overloaded);
    const result = f.service.see('describe', picture);
    await jest.runAllTimersAsync();
    await expect(result).resolves.toBe('a picture');
    expect(f.create).toHaveBeenCalledTimes(5);
    for (const call of f.create.mock.calls) expect(call[1].maxRetries).toBe(0);
  });

  it('stops after seven total attempts', async () => {
    const f = fixture();
    f.create.mockRejectedValue(overloaded);
    const result = expect(f.service.see('describe', picture)).rejects.toBe(
      overloaded,
    );
    await jest.runAllTimersAsync();
    await result;
    expect(f.create).toHaveBeenCalledTimes(7);
  });

  it('honors an explicit zero retry budget even for 403', async () => {
    const f = fixture();
    f.create.mockRejectedValue({ status: 403 });
    await expect(
      f.service.see('describe', picture, { maxRetries: 0 }),
    ).rejects.toMatchObject({ status: 403 });
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it('lets chat run during vision backoff and yields if the slot is occupied on retry', async () => {
    const f = fixture();
    f.create.mockRejectedValueOnce(overloaded);
    const result = expect(
      f.service.see('describe', picture, { background: true }),
    ).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(0);
    await expect(f.service.chat('system', [])).resolves.toBe('a picture');
    const release = f.gate.tryHold();
    expect(release).not.toBeNull();
    await jest.advanceTimersByTimeAsync(1500);
    await result;
    expect(f.create).toHaveBeenCalledTimes(2);
    expect(f.gate.queued).toBe(0);
    release!();
  });

  it('aborts backoff promptly without sending another request', async () => {
    const f = fixture();
    f.create.mockRejectedValue(overloaded);
    const controller = new AbortController();
    const result = expect(
      f.service.see('describe', picture, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await jest.advanceTimersByTimeAsync(0);
    controller.abort();
    await result;
    await jest.runAllTimersAsync();
    expect(f.create).toHaveBeenCalledTimes(1);
    const release = f.gate.tryHold();
    expect(release).not.toBeNull();
    release!();
  });

  it('keeps one 90-second deadline across all background retries', async () => {
    const controller = new AbortController();
    const deadline = jest
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation((ms) => {
        setTimeout(
          () => controller.abort(new DOMException('deadline', 'TimeoutError')),
          ms,
        );
        return controller.signal;
      });
    const f = fixture();
    f.create.mockRejectedValue({
      ...overloaded,
      headers: new Headers({ 'retry-after': '20' }),
    });
    const result = expect(
      f.service.see('describe', picture, { background: true }),
    ).rejects.toMatchObject({ name: 'TimeoutError' });
    await jest.advanceTimersByTimeAsync(90000);
    await result;
    expect(deadline).toHaveBeenCalledTimes(1);
    expect(deadline).toHaveBeenCalledWith(90000);

    expect(f.create).toHaveBeenCalledTimes(5);
  });
});
