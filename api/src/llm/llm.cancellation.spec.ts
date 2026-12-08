import { LlmService } from './llm.service';
import { RequestGate } from './llm.gate';

function fixture() {
  const service: any = Object.create(LlmService.prototype);
  const create = jest.fn(async () => ({
    choices: [{ message: { content: 'done' } }],
  }));
  service.endpoints = {
    chat: { model: 'test', client: { chat: { completions: { create } } } },
  };
  service.gate = new RequestGate(1);

  service.gates = new Map();
  service.logger = {
    log: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
  return { service: service as LlmService, create };
}
const tools: any[] = [{ type: 'function', function: { name: 'test' } }];
const toolReply: any = {
  choices: [
    {
      message: {
        content: '',
        tool_calls: [
          {
            id: '1',
            type: 'function',
            function: { name: 'test', arguments: '{}' },
          },
        ],
      },
    },
  ],
};

describe('model cancellation propagation', () => {
  it('passes cancellation through ordinary and tool-free chat', async () => {
    const f = fixture();
    const signal = new AbortController().signal;
    await f.service.chat('system', [], { signal });
    await f.service.chatWithTools('system', [], [], async () => '', { signal });
    for (const call of f.create.mock.calls as any[])
      expect(call[1].signal).toBe(signal);
  });

  it('passes the same signal into the post-tool model request', async () => {
    const f = fixture();
    f.create.mockResolvedValueOnce(toolReply);
    const signal = new AbortController().signal;
    await f.service.chatWithTools('system', [], tools, async () => 'result', {
      signal,
    });
    expect(f.create).toHaveBeenCalledTimes(2);
    expect((f.create.mock.calls as any[])[1][1].signal).toBe(signal);
  });

  it('does not swallow cancellation as a failed tool or start a second request', async () => {
    const f = fixture();
    f.create.mockResolvedValueOnce(toolReply);
    const controller = new AbortController();
    await expect(
      f.service.chatWithTools(
        'system',
        [],
        tools,
        async () => {
          controller.abort();
          controller.signal.throwIfAborted();
          return '';
        },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.create).toHaveBeenCalledTimes(1);
  });

  it('does not execute a tool when the caller canceled as the response arrived', async () => {
    const f = fixture();
    const controller = new AbortController();
    f.create.mockImplementationOnce(async () => {
      controller.abort();
      return toolReply;
    });
    const execute = jest.fn(async () => 'result');
    await expect(
      f.service.chatWithTools('system', [], tools, execute, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('a stream can be interrupted, and keeps its slot while it runs', () => {
  const chunks = (...deltas: object[]): any =>
    (async function* () {
      for (const delta of deltas) yield { choices: [{ delta }] };
    })();

  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('passes the signal to the request', async () => {
    const f = fixture();
    f.create.mockResolvedValueOnce(chunks({ content: 'hi' }));
    const signal = new AbortController().signal;

    for await (const piece of f.service.chatStream('system', [], { signal })) {
      void piece;
    }

    expect((f.create.mock.calls as any[])[0][1].signal).toBe(signal);
  });

  it('stops between chunks when the caller cancels mid-stream', async () => {
    const f = fixture();
    const controller = new AbortController();
    f.create.mockResolvedValueOnce(
      chunks({ content: 'first ' }, { content: 'second' }),
    );

    const pieces: string[] = [];
    await expect(
      (async () => {
        for await (const piece of f.service.chatStream('system', [], {
          signal: controller.signal,
        })) {
          pieces.push(piece);
          controller.abort();
        }
      })(),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(pieces).toEqual(['first ']);
  });

  it('holds the slot until the stream is read, not until it opens', async () => {
    const f = fixture();
    let openStream!: (value: AsyncGenerator<unknown>) => void;
    f.create.mockReturnValueOnce(
      new Promise((resolve) => (openStream = resolve as never)),
    );

    const reading = (async () => {
      const out: string[] = [];
      for await (const piece of f.service.chatStream('system', [])) {
        out.push(piece);
      }
      return out;
    })();

    const other = jest.fn(async () => 'other');
    const queued = (f.service as any).gate.run(other) as Promise<string>;
    await settle();
    expect(other).not.toHaveBeenCalled();

    openStream(chunks({ content: 'hey' }));
    await expect(reading).resolves.toEqual(['hey']);

    await expect(queued).resolves.toBe('other');
  });

  it('frees the slot when the consumer abandons the stream early', async () => {
    const f = fixture();
    f.create.mockResolvedValueOnce(
      chunks({ content: 'one' }, { content: 'two' }, { content: 'three' }),
    );

    for await (const piece of f.service.chatStream('system', [])) {
      void piece;

      break;
    }

    await expect(
      (f.service as any).gate.run(() => Promise.resolve('after')),
    ).resolves.toBe('after');
  });

  const slotIsFree = async (service: LlmService) =>
    Promise.race([
      (service as any).gate.run(() => Promise.resolve('free')),
      new Promise((resolve) => setTimeout(() => resolve('still held'), 50)),
    ]);

  it('frees the slot when the caller aborts and never reads again', async () => {
    const f = fixture();
    const controller = new AbortController();
    f.create.mockResolvedValueOnce(
      chunks({ content: 'first ' }, { content: 'second' }),
    );

    const stream = f.service.chatStream('system', [], {
      signal: controller.signal,
    });
    await stream.next();
    controller.abort();

    await expect(slotIsFree(f.service)).resolves.toBe('free');
  });

  it('does not let a cancelled stream look like a finished one', async () => {
    const f = fixture();
    const controller = new AbortController();

    f.create.mockResolvedValueOnce(
      (async function* () {
        yield { choices: [{ delta: { content: 'half ' } }] };
        controller.abort();
      })() as any,
    );

    const pieces: string[] = [];
    await expect(
      (async () => {
        for await (const piece of f.service.chatStream('system', [], {
          signal: controller.signal,
        })) {
          pieces.push(piece);
        }
      })(),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(pieces).toEqual(['half ']);
  });

  it('does not yield content from the chunk whose reasoning cancelled it', async () => {
    const f = fixture();
    const controller = new AbortController();
    f.create.mockResolvedValueOnce(
      chunks({ reasoning_content: 'thinking', content: 'should not arrive' }),
    );

    const pieces: string[] = [];
    await expect(
      (async () => {
        for await (const piece of f.service.chatStream('system', [], {
          signal: controller.signal,
          onThinking: () => controller.abort(),
        })) {
          pieces.push(piece);
        }
      })(),
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(pieces).toEqual([]);
  });

  it('frees the slot when the stream throws', async () => {
    const f = fixture();
    f.create.mockRejectedValueOnce(new Error('upstream died'));

    await expect(
      (async () => {
        for await (const piece of f.service.chatStream('system', [])) {
          void piece;
        }
      })(),
    ).rejects.toThrow('upstream died');

    await expect(
      (f.service as any).gate.run(() => Promise.resolve('after')),
    ).resolves.toBe('after');
  });
});
