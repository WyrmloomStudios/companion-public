import { ConfigService } from '@nestjs/config';

import { ComfyClient } from './comfy.client';
import { ComfyError } from './generated-image';
import {
  RunpodServerless,
  ShuttingDown,
  failureOf,
  imageIn,
  imageTypeOf,
  readJob,
  serverlessFrom,
} from './runpod-serverless';
import { ComfyWorkflow } from './workflow';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = Buffer.concat([
  Buffer.from('RIFF', 'latin1'),
  Buffer.from([0, 0, 0, 0]),
  Buffer.from('WEBP', 'latin1'),
]);

const WORKFLOW = {
  '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a selfie' } },
} as unknown as ComfyWorkflow;

const ENDPOINT = { endpointId: 'abc123', apiKey: 'test-key', maxWorkers: 1 };

const completed = (images: unknown[]) => ({
  id: 'job-1',
  status: 'COMPLETED',
  delayTime: 34_200,
  executionTime: 18_100,
  output: { images },
});

const asBase64 = (bytes: Buffer, filename = 'ComfyUI_00001_.png') => ({
  filename,
  type: 'base64',
  data: bytes.toString('base64'),
});

interface Call {
  url: string;
  method: string;
  auth: string | null;
  body: unknown;
}

function fakeRunpod(
  statuses: (Record<string, unknown> | Error)[],
  opts: {
    submit?: Response;
    bucket?: Response;
    cancel?: Response | Error;
    onPoll?: (n: number) => void;
    onSubmit?: () => void;

    stall?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  let polls = 0;

  const fetch = jest.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input as string);
      const method = init?.method ?? 'GET';
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url,
        method,
        auth: headers.authorization ?? null,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });

      if (url.endsWith('/run')) {
        opts.onSubmit?.();
        init?.signal?.throwIfAborted();
        return (
          opts.submit ??
          new Response(JSON.stringify({ id: 'job-1', status: 'IN_QUEUE' }))
        );
      }
      if (url.includes('/status/')) {
        const n = polls++;
        opts.onPoll?.(n);
        if (opts.stall) {
          const signal = init?.signal;
          return new Promise<Response>((_, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
          });
        }
        const answer = statuses[Math.min(n, statuses.length - 1)];
        if (answer instanceof Error) throw answer;
        return new Response(JSON.stringify(answer));
      }
      if (url.includes('/cancel/')) {
        if (opts.cancel instanceof Error) throw opts.cancel;
        return (
          opts.cancel ??
          new Response(JSON.stringify({ id: 'job-1', status: 'CANCELLED' }))
        );
      }
      if (opts.bucket) return opts.bucket;
      throw new Error(`unexpected fetch ${method} ${url}`);
    },
  );

  const pauses: number[] = [];
  const pause = jest.fn(async (ms: number, signal?: AbortSignal) => {
    pauses.push(ms);
    if (pauses.length > 300) throw new Error('fake RunPod: polled without end');
    await new Promise((resolve) => setImmediate(resolve));
    signal?.throwIfAborted();
  });

  return {
    fetch,
    pause,
    pauses,
    calls,
    cancels: () => calls.filter((c) => c.url.includes('/cancel/')),
    polls: () => calls.filter((c) => c.url.includes('/status/')),
  };
}

function transport(
  fake: ReturnType<typeof fakeRunpod>,
  now?: () => number,
  requestTimeoutMs?: number,
): RunpodServerless {
  return new RunpodServerless(ENDPOINT, {
    fetch: fake.fetch as unknown as typeof fetch,
    pause: fake.pause,
    now,
    requestTimeoutMs,
  });
}

describe('serverlessFrom', () => {
  const from = (env: Record<string, string>) =>
    serverlessFrom((key) => env[key]);

  it('is off when neither is set', () => {
    expect(from({})).toBeNull();
  });

  it('reads the endpoint, with one worker unless told otherwise', () => {
    expect(
      from({ RUNPOD_ENDPOINT_ID: ' abc123 ', RUNPOD_API_KEY: ' k ' }),
    ).toEqual({ endpointId: 'abc123', apiKey: 'k', maxWorkers: 1 });
  });

  it('reads max workers', () => {
    expect(
      from({
        RUNPOD_ENDPOINT_ID: 'abc123',
        RUNPOD_API_KEY: 'k',
        RUNPOD_MAX_WORKERS: '3',
      })?.maxWorkers,
    ).toBe(3);
  });

  it('refuses an id without a key, and a key without an id', () => {
    expect(() => from({ RUNPOD_ENDPOINT_ID: 'abc123' })).toThrow(
      'RUNPOD_API_KEY',
    );
    expect(() => from({ RUNPOD_API_KEY: 'k' })).toThrow('RUNPOD_ENDPOINT_ID');
  });

  it('refuses a URL where the bare id belongs', () => {
    expect(() =>
      from({
        RUNPOD_ENDPOINT_ID: 'https://api.runpod.ai/v2/abc123',
        RUNPOD_API_KEY: 'k',
      }),
    ).toThrow('bare id');
  });

  it.each(['0', '-1', '1.5', 'two'])('refuses %s workers', (n) => {
    expect(() =>
      from({
        RUNPOD_ENDPOINT_ID: 'abc123',
        RUNPOD_API_KEY: 'k',
        RUNPOD_MAX_WORKERS: n,
      }),
    ).toThrow('RUNPOD_MAX_WORKERS');
  });
});

describe('readJob', () => {
  it.each(['IN_QUEUE', 'IN_PROGRESS', 'SOMETHING_NEW', undefined])(
    'reads %s as still going',
    (status) => {
      expect(readJob({ status })).toEqual({ kind: 'waiting' });
    },
  );

  it('reads nothing at all as still going', () => {
    expect(readJob(null)).toEqual({ kind: 'waiting' });
  });

  it('reads a finished job with its timings', () => {
    expect(readJob(completed([]))).toEqual({
      kind: 'done',
      output: { images: [] },
      delayMs: 34_200,
      executionMs: 18_100,
    });
  });

  it.each([
    ['CANCELLED', 'cancelled'],
    ['TIMED_OUT', 'timeout'],
  ])('reads %s as over', (status, said) => {
    const state = readJob({ status });
    expect(state.kind).toBe('ended');
    expect((state as { reason: string }).reason).toContain(said);
  });

  it('reads a failure in the worker’s own words', () => {
    expect(
      readJob({
        status: 'FAILED',
        error: 'Job processing failed',
        output: { details: ['Node 470 SkinDetailer: CUDA out of memory'] },
      }),
    ).toEqual({
      kind: 'ended',
      reason:
        'the worker failed: Job processing failed; Node 470 SkinDetailer: CUDA out of memory',
    });
  });
});

describe('failureOf', () => {
  it('unwraps an uncaught exception RunPod serialised as JSON', () => {
    expect(
      failureOf(
        JSON.stringify({
          error_type: 'KeyError',
          error_message: "'workflow'",
          error_traceback: 'Traceback...',
        }),
        undefined,
      ),
    ).toBe("the worker failed: KeyError: 'workflow'");
  });

  it('keeps a string that only looks like JSON', () => {
    expect(failureOf('{not json', undefined)).toBe(
      'the worker failed: {not json',
    );
  });

  it('says something even when the worker said nothing', () => {
    expect(failureOf(undefined, undefined)).toBe('the job failed');
  });
});

describe('imageIn', () => {
  it('finds a base64 image', () => {
    expect(imageIn({ images: [asBase64(PNG, 'a.png')] })).toEqual({
      kind: 'base64',
      filename: 'a.png',
      data: PNG.toString('base64'),
    });
  });

  it('finds a bucket address', () => {
    expect(
      imageIn({
        images: [
          { filename: 'a.png', type: 's3_url', data: 'https://b/x.png' },
        ],
      }),
    ).toEqual({ kind: 'url', filename: 'a.png', url: 'https://b/x.png' });
  });

  it('strips a data URI prefix', () => {
    const found = imageIn({
      images: [
        {
          filename: 'a.png',
          type: 'base64',
          data: `data:image/png;base64,${PNG.toString('base64')}`,
        },
      ],
    });
    expect(found).toMatchObject({ data: PNG.toString('base64') });
  });

  it('skips entries with nothing in them', () => {
    expect(
      imageIn({
        images: [
          { filename: 'empty.png', type: 'base64', data: '' },
          { filename: 'odd.png', type: 'mystery', data: 'x' },
          asBase64(PNG, 'real.png'),
        ],
      }),
    ).toMatchObject({ filename: 'real.png' });
  });

  it.each([{ images: [] }, {}, null, 'text'])('finds none in %p', (output) => {
    expect(imageIn(output)).toBeNull();
  });
});

describe('imageTypeOf', () => {
  it('knows the three formats by their bytes', () => {
    expect(imageTypeOf(PNG)).toBe('image/png');
    expect(imageTypeOf(JPEG)).toBe('image/jpeg');
    expect(imageTypeOf(WEBP)).toBe('image/webp');
  });

  it('knows garbage is not an image', () => {
    expect(imageTypeOf(Buffer.from('not an image at all'))).toBeNull();
    expect(imageTypeOf(Buffer.alloc(0))).toBeNull();
  });
});

describe('RunpodServerless.run', () => {
  it('submits the graph with its limits and the key, then collects the image', async () => {
    const fake = fakeRunpod([
      { id: 'job-1', status: 'IN_QUEUE' },
      { id: 'job-1', status: 'IN_PROGRESS' },
      completed([asBase64(PNG)]),
    ]);

    const image = await transport(fake).run(WORKFLOW);

    expect(image).toEqual({
      bytes: PNG,
      filename: 'ComfyUI_00001_.png',
      contentType: 'image/png',
    });

    const [submit] = fake.calls;
    expect(submit).toEqual({
      url: 'https://api.runpod.ai/v2/abc123/run',
      method: 'POST',
      auth: 'Bearer test-key',
      body: {
        input: { workflow: WORKFLOW },

        policy: { executionTimeout: 240_000, ttl: 600_000 },
      },
    });
    expect(fake.polls()).toHaveLength(3);
    expect(fake.polls()[0]).toMatchObject({
      url: 'https://api.runpod.ai/v2/abc123/status/job-1',
      auth: 'Bearer test-key',
    });
    expect(fake.cancels()).toHaveLength(0);
  });

  it('polls quickly at first and then steadily', async () => {
    const fake = fakeRunpod([
      ...Array.from({ length: 6 }, () => ({ status: 'IN_PROGRESS' })),
      completed([asBase64(PNG)]),
    ]);

    await transport(fake).run(WORKFLOW);

    expect(fake.pauses).toEqual([1000, 1500, 2250, 3000, 3000, 3000]);
  });

  it('fetches an image the worker put in a bucket', async () => {
    const fake = fakeRunpod(
      [
        completed([
          { filename: 'a.jpg', type: 's3_url', data: 'https://bucket/a.jpg' },
        ]),
      ],
      {
        bucket: new Response(JPEG, {
          headers: { 'content-type': 'image/jpeg' },
        }),
      },
    );

    const image = await transport(fake).run(WORKFLOW);

    expect(fake.calls.at(-1)?.url).toBe('https://bucket/a.jpg');
    expect(image).toEqual({
      bytes: JPEG,
      filename: 'a.jpg',
      contentType: 'image/jpeg',
    });
  });

  it('reports a failed job in the worker’s words, and leaves it alone', async () => {
    const fake = fakeRunpod([
      { status: 'IN_PROGRESS' },
      {
        status: 'FAILED',
        error: 'Workflow validation failed',
        output: {
          details: ['lora missing: akiko.safetensors at /runpod-volume'],
        },
      },
    ]);

    const run = transport(fake).run(WORKFLOW);

    await expect(run).rejects.toBeInstanceOf(ComfyError);
    await expect(run).rejects.toThrow('akiko.safetensors');
    expect(fake.cancels()).toHaveLength(0);
  });

  it.each(['TIMED_OUT', 'CANCELLED'])(
    'gives up on a %s job without cancelling it again',
    async (status) => {
      const fake = fakeRunpod([{ status }]);

      await expect(transport(fake).run(WORKFLOW)).rejects.toBeInstanceOf(
        ComfyError,
      );
      expect(fake.cancels()).toHaveLength(0);
    },
  );

  it('says so when a finished job saved nothing', async () => {
    const fake = fakeRunpod([
      { ...completed([]), output: { images: [], status: 'success_no_images' } },
    ]);

    await expect(transport(fake).run(WORKFLOW)).rejects.toThrow(
      'without an image',
    );
    expect(fake.cancels()).toHaveLength(0);
  });

  it('refuses bytes that are not an image', async () => {
    const fake = fakeRunpod([
      completed([asBase64(Buffer.from('<html>oops</html>'))]),
    ]);

    await expect(transport(fake).run(WORKFLOW)).rejects.toThrow('not an image');
  });

  it.each([
    ['an error page', Buffer.from('<html>AccessDenied</html>')],
    ['nothing', Buffer.alloc(0)],
  ])('refuses %s from a bucket, whatever its header says', async (_, body) => {
    const fake = fakeRunpod(
      [
        completed([
          { filename: 'a.png', type: 's3_url', data: 'https://bucket/a.png' },
        ]),
      ],
      {
        bucket: new Response(body, {
          headers: { 'content-type': 'image/png' },
        }),
      },
    );

    await expect(transport(fake).run(WORKFLOW)).rejects.toThrow('not an image');
  });

  it('cancels the job when the caller gives up', async () => {
    const controller = new AbortController();
    const fake = fakeRunpod([{ status: 'IN_PROGRESS' }], {
      onPoll: (n) => {
        if (n === 1) controller.abort(new Error('budget spent'));
      },
    });

    await expect(
      transport(fake).run(WORKFLOW, controller.signal),
    ).rejects.toThrow('budget spent');
    expect(fake.cancels()).toEqual([
      {
        url: 'https://api.runpod.ai/v2/abc123/cancel/job-1',
        method: 'POST',
        auth: 'Bearer test-key',
        body: null,
      },
    ]);
  });

  it('cancels a job whose caller gave up while it was being submitted', async () => {
    const controller = new AbortController();
    const fake = fakeRunpod([{ status: 'IN_QUEUE' }], {
      onSubmit: () => controller.abort(new Error('budget spent')),
    });

    await expect(
      transport(fake).run(WORKFLOW, controller.signal),
    ).rejects.toThrow('budget spent');
    expect(fake.polls()).toHaveLength(0);
    expect(fake.cancels()).toHaveLength(1);
    expect(fake.cancels()[0].url).toBe(
      'https://api.runpod.ai/v2/abc123/cancel/job-1',
    );
  });

  it('submits nothing for a caller that has already given up', async () => {
    const controller = new AbortController();
    controller.abort(new Error('gone'));
    const fake = fakeRunpod([completed([asBase64(PNG)])]);

    await expect(
      transport(fake).run(WORKFLOW, controller.signal),
    ).rejects.toThrow('gone');
    expect(fake.calls).toHaveLength(0);
  });

  it('rides out a failed poll', async () => {
    const fake = fakeRunpod([
      { status: 'IN_PROGRESS' },
      new Error('socket hang up'),
      completed([asBase64(PNG)]),
    ]);

    await expect(transport(fake).run(WORKFLOW)).resolves.toMatchObject({
      contentType: 'image/png',
    });
    expect(fake.cancels()).toHaveLength(0);
  });

  it('rides out a long run of failed polls without cancelling the work', async () => {
    const fake = fakeRunpod([
      ...Array.from({ length: 12 }, () => new Error('502 Bad Gateway')),
      completed([asBase64(PNG)]),
    ]);

    await expect(transport(fake).run(WORKFLOW)).resolves.toMatchObject({
      contentType: 'image/png',
    });
    expect(fake.polls()).toHaveLength(13);
    expect(fake.cancels()).toHaveLength(0);
  });

  it('at the deadline, says the polls were failing, and cancels', async () => {
    let clock = 0;
    const fake = fakeRunpod([new Error('502 Bad Gateway')], {
      onPoll: () => {
        clock += 60_000;
      },
    });

    await expect(transport(fake, () => clock).run(WORKFLOW)).rejects.toThrow(
      'RunPod job job-1 outlived its ttl; the last poll failed: 502 Bad Gateway',
    );
    expect(fake.cancels()).toHaveLength(1);
  });

  it('does not blame a poll that failed and then recovered', async () => {
    let clock = 0;
    const fake = fakeRunpod([new Error('blip'), { status: 'IN_QUEUE' }], {
      onPoll: () => {
        clock += 60_000;
      },
    });

    await expect(transport(fake, () => clock).run(WORKFLOW)).rejects.toThrow(
      /^RunPod job job-1 outlived its ttl$/,
    );
  });

  it('does not let a status request that never answers hold the loop', async () => {
    let clock = 0;
    const fake = fakeRunpod([], {
      stall: true,
      onPoll: () => {
        clock += 60_000;
      },
    });

    await expect(
      transport(fake, () => clock, 20).run(WORKFLOW),
    ).rejects.toThrow(/outlived its ttl; the last poll failed: .*timeout/i);
    expect(fake.polls()).toHaveLength(12);
    expect(fake.cancels()).toHaveLength(1);
  });

  it('stops waiting once the job has outlived its ttl, and cancels it', async () => {
    let clock = 0;
    const fake = fakeRunpod([{ status: 'IN_QUEUE' }], {
      onPoll: () => {
        clock += 60_000;
      },
    });

    await expect(transport(fake, () => clock).run(WORKFLOW)).rejects.toThrow(
      /^RunPod job job-1 outlived its ttl$/,
    );

    expect(fake.polls()).toHaveLength(12);
    expect(fake.cancels()).toHaveLength(1);
  });

  it('never lets a failed cancel replace the reason', async () => {
    const controller = new AbortController();
    const fake = fakeRunpod([{ status: 'IN_PROGRESS' }], {
      cancel: new Error('cancel exploded'),
      onPoll: () => controller.abort(new Error('budget spent')),
    });

    await expect(
      transport(fake).run(WORKFLOW, controller.signal),
    ).rejects.toThrow('budget spent');
    expect(fake.cancels()).toHaveLength(1);
  });

  it('reports a refused submission with RunPod’s reason', async () => {
    const fake = fakeRunpod([], {
      submit: new Response('{"error":"Unauthorized"}', {
        status: 401,
        statusText: 'Unauthorized',
      }),
    });

    await expect(transport(fake).run(WORKFLOW)).rejects.toThrow(
      'RunPod would not take the job: 401 Unauthorized {"error":"Unauthorized"}',
    );
    expect(fake.polls()).toHaveLength(0);
  });

  it('refuses a submission answered without an id', async () => {
    const fake = fakeRunpod([], {
      submit: new Response(JSON.stringify({ status: 'IN_QUEUE' })),
    });

    await expect(transport(fake).run(WORKFLOW)).rejects.toThrow(
      'without an id',
    );
  });
});

describe('RunpodServerless.shutdown', () => {
  const settle = async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  it('cancels every job in flight, and has sent the cancels when it returns', async () => {
    const fake = fakeRunpod([{ status: 'IN_PROGRESS' }]);
    const serverless = transport(fake);

    const runs = [serverless.run(WORKFLOW), serverless.run(WORKFLOW)].map(
      (run) => run.catch((err: unknown) => err),
    );
    await settle();
    expect(fake.calls.filter((c) => c.url.endsWith('/run'))).toHaveLength(2);

    await serverless.shutdown();

    expect(fake.cancels()).toHaveLength(2);
    for (const outcome of await Promise.all(runs)) {
      expect(outcome).toBeInstanceOf(ShuttingDown);
    }
  });

  it('starts nothing once it is shutting down', async () => {
    const fake = fakeRunpod([completed([asBase64(PNG)])]);
    const serverless = transport(fake);

    await serverless.shutdown();

    await expect(serverless.run(WORKFLOW)).rejects.toBeInstanceOf(ShuttingDown);
    expect(fake.calls).toHaveLength(0);
  });

  it('has nothing to do when nothing is running', async () => {
    const fake = fakeRunpod([]);
    await expect(transport(fake).shutdown()).resolves.toBeUndefined();
    expect(fake.calls).toHaveLength(0);
  });
});

describe('ComfyClient on serverless', () => {
  const config = (env: Record<string, string>) =>
    ({ get: (key: string) => env[key] }) as unknown as ConfigService;

  afterEach(() => jest.restoreAllMocks());

  it('sends runs to the endpoint rather than the pod', async () => {
    const fake = fakeRunpod([completed([asBase64(PNG)])]);
    jest
      .spyOn(global, 'fetch')
      .mockImplementation(fake.fetch as unknown as typeof fetch);

    const client = new ComfyClient(
      config({
        RUNPOD_ENDPOINT_ID: 'abc123',
        RUNPOD_API_KEY: 'test-key',
        COMFY_BASE_URL: 'http://pod:8188',
      }),
    );

    await expect(client.run(WORKFLOW)).resolves.toMatchObject({
      contentType: 'image/png',
    });
    expect(fake.calls[0].url).toBe('https://api.runpod.ai/v2/abc123/run');
    expect(fake.calls.some((c) => c.url.startsWith('http://pod'))).toBe(false);
  });

  it('lets as many through as the endpoint has workers', () => {
    const client = new ComfyClient(
      config({
        RUNPOD_ENDPOINT_ID: 'abc123',
        RUNPOD_API_KEY: 'k',
        RUNPOD_MAX_WORKERS: '3',
      }),
    );
    expect(client.isServerless).toBe(true);
    expect(client.concurrency).toBe(3);
  });

  it('is a pod, one at a time, when no endpoint is configured', () => {
    const client = new ComfyClient(config({ COMFY_BASE_URL: 'http://pod' }));
    expect(client.isServerless).toBe(false);
    expect(client.concurrency).toBe(1);
  });

  it('cancels its serverless jobs before the app shuts down', async () => {
    const shutdown = jest
      .spyOn(RunpodServerless.prototype, 'shutdown')
      .mockResolvedValue(undefined);
    const client = new ComfyClient(
      config({ RUNPOD_ENDPOINT_ID: 'abc123', RUNPOD_API_KEY: 'k' }),
    );

    await client.beforeApplicationShutdown();

    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it('has nothing to cancel on a pod', async () => {
    const client = new ComfyClient(config({ COMFY_BASE_URL: 'http://pod' }));
    await expect(client.beforeApplicationShutdown()).resolves.toBeUndefined();
  });

  it('will not start half configured', () => {
    expect(
      () => new ComfyClient(config({ RUNPOD_ENDPOINT_ID: 'abc123' })),
    ).toThrow('RUNPOD_API_KEY');
  });
});
