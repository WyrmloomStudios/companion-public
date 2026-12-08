import {
  GENERATION_BUDGET_MS,
  MOST_ATTEMPTS,
  MOST_SEND_IN_MINUTES,
  PendingPhotoService,
  RUNNING_LATE_MS,
  WORK_LEASE_MS,
  describePending,
} from './pending-photo.service';
import { GpuPermit, GpuQueue } from './gpu-queue';
import { PendingPhoto } from './pending-photo.repository';
import { JOB_TTL_MS } from './runpod-serverless';

const NOW = new Date('2026-10-09T12:00:00Z');

function row(over: Partial<PendingPhoto> = {}): PendingPhoto {
  return {
    id: 'p1',
    userId: 'u',
    companionId: 'c',
    conversationId: 'conv',
    what: 'my desk',
    plan: { what: 'my desk' },
    status: 'developing',
    sendAt: null,
    announcedAt: NOW,
    nextAttemptAt: NOW,
    attempts: 1,
    lastError: null,
    path: null,
    bytes: null,
    sentInSeq: null,
    createdAt: NOW,
    readyAt: null,
    settledAt: null,
    ...over,
  } as PendingPhoto;
}

function fixture(claimed: PendingPhoto | null = row(), slots = 1) {
  const gpu = new GpuQueue({ atOnce: slots, backgroundWaitsMs: 50 });
  const rows = {
    start: jest.fn(async () => 'p1'),
    claimForWork: jest.fn(async () => claimed),
    ready: jest.fn(async () => true),
    get: jest.fn(async () => row({ status: 'ready', path: 'a.png', bytes: 9 })),
    retryLater: jest.fn(async () => undefined),
    interrupted: jest.fn(async () => undefined),
    fail: jest.fn(async () => undefined),
    announce: jest.fn(async () => undefined),
    withhold: jest.fn(async () => 'my desk'),
    nextForWork: jest.fn(
      async (): Promise<{ id: string; userId: string } | null> => null,
    ),
    recoverSending: jest.fn(async () => 0),
    failExhausted: jest.fn(async () => 0),
    abandonFor: jest.fn(async () => 2),
    abandonUnannounced: jest.fn(async () => 0),
    forPrompt: jest.fn(async () => [] as PendingPhoto[]),
  };
  const photos = {
    tryReserveSlot: jest.fn(() => gpu.tryAcquire()),
    hasFreeSlot: jest.fn(() => gpu.free > 0),
    discard: jest.fn(async () => undefined),
    produce: jest.fn(async () => ({
      path: 'a.png',
      bytes: 9,
      description: 'my desk',
      seed: 1,
      prompt: 'p',
    })),
  };
  const service = new PendingPhotoService(rows as never, photos as never);
  return { service, rows, photos, gpu };
}

async function develop(f: ReturnType<typeof fixture>) {
  f.rows.nextForWork.mockResolvedValueOnce({ id: 'p1', userId: 'u' });
  f.service.pull();
  await f.service.idle();
}

describe('making a photograph she decided to take', () => {
  it('marks it ready and tells whoever is listening', async () => {
    const f = fixture();
    const heard: string[] = [];
    f.service.whenReady((photo) => heard.push(photo.id));

    await develop(f);

    expect(f.rows.ready).toHaveBeenCalledWith(
      'p1',
      1,
      { path: 'a.png', bytes: 9 },
      expect.any(Date),
    );
    expect(heard).toEqual(['p1']);
  });

  it('gives the generation a deadline of its own', async () => {
    const f = fixture();

    await develop(f);

    const [, signal] = f.photos.produce.mock.calls[0] as unknown as [
      unknown,
      AbortSignal,
    ];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
  });

  it('does nothing when somebody else already has the row', async () => {
    const f = fixture(null);

    await develop(f);

    expect(f.photos.produce).not.toHaveBeenCalled();
  });

  it('stays quiet when it was withheld while developing', async () => {
    const f = fixture();
    f.rows.ready.mockResolvedValueOnce(false);
    const heard: string[] = [];
    f.service.whenReady((photo) => heard.push(photo.id));

    await develop(f);

    expect(heard).toEqual([]);
  });

  it('discards a picture it can no longer send', async () => {
    const f = fixture();
    f.rows.ready.mockResolvedValueOnce(false);

    await develop(f);

    expect(f.photos.discard).toHaveBeenCalledWith('a.png');
  });

  it('keeps a picture it is about to send', async () => {
    const f = fixture();

    await develop(f);

    expect(f.photos.discard).not.toHaveBeenCalled();
  });

  it('names the attempt it claimed with on every write', async () => {
    const f = fixture(row({ attempts: 3 }));

    await develop(f);

    expect(f.rows.ready).toHaveBeenCalledWith(
      'p1',
      3,
      expect.anything(),
      expect.any(Date),
    );
  });

  it('asks for a claim within the attempts', async () => {
    const f = fixture();

    await develop(f);

    expect(f.rows.claimForWork).toHaveBeenCalledWith(
      'p1',
      expect.any(Date),
      WORK_LEASE_MS,
      MOST_ATTEMPTS,
    );
  });
});

describe('an error is never a decision', () => {
  it('retries rather than giving up', async () => {
    const f = fixture(row({ attempts: 1 }));
    f.photos.produce.mockRejectedValueOnce(new Error('GPU cold'));

    await develop(f);

    expect(f.rows.retryLater).toHaveBeenCalledWith(
      'p1',
      1,
      'GPU cold',
      expect.any(Date),
    );
    expect(f.rows.fail).not.toHaveBeenCalled();
  });

  it.each([1, 2, MOST_ATTEMPTS - 1, MOST_ATTEMPTS])(
    'never withholds it, on attempt %i',
    async (attempts) => {
      const f = fixture(row({ attempts }));
      f.photos.produce.mockRejectedValueOnce(new Error('provider timeout'));

      await develop(f);

      expect(f.rows.withhold).not.toHaveBeenCalled();
    },
  );

  it('fails only once its attempts are spent', async () => {
    const f = fixture(row({ attempts: MOST_ATTEMPTS }));
    f.photos.produce.mockRejectedValueOnce(new Error('still broken'));

    await develop(f);

    expect(f.rows.fail).toHaveBeenCalledWith(
      'p1',
      MOST_ATTEMPTS,
      'still broken',
      expect.any(Date),
    );
    expect(f.rows.retryLater).not.toHaveBeenCalled();
  });

  it('waits longer each time', async () => {
    const waits: number[] = [];
    for (const attempts of [1, 2, 3]) {
      const f = fixture(row({ attempts }));
      f.photos.produce.mockRejectedValueOnce(new Error('busy'));
      const before = Date.now();
      await develop(f);
      const [, , , at] = f.rows.retryLater.mock.calls[0] as unknown as [
        string,
        number,
        string,
        Date,
      ];
      waits.push(at.getTime() - before);
    }

    expect(waits[1]).toBeGreaterThan(waits[0]);
    expect(waits[2]).toBeGreaterThan(waits[1]);
  });
});

describe('when she chose to send it', () => {
  it.each([
    [0, null],
    [5, 5],
    [MOST_SEND_IN_MINUTES, MOST_SEND_IN_MINUTES],
  ])('sends %p minutes as a hold of %p', async (asked, expected) => {
    const f = fixture();

    await f.service.start({
      userId: 'u',
      companionId: 'c',
      conversationId: 'conv',
      plan: { what: 'my desk' } as never,
      sendInMinutes: asked,
      now: NOW,
    });

    const [{ sendAt }] = f.rows.start.mock.calls[0] as unknown as [
      { sendAt: Date | null },
    ];
    expect(sendAt ? (sendAt.getTime() - NOW.getTime()) / 60_000 : null).toBe(
      expected,
    );
  });

  it('clamps a hold longer than she may keep one', async () => {
    const f = fixture();

    await f.service.start({
      userId: 'u',
      companionId: 'c',
      conversationId: 'conv',
      plan: { what: 'my desk' } as never,
      sendInMinutes: 90,
      now: NOW,
    });

    const [{ sendAt }] = f.rows.start.mock.calls[0] as unknown as [
      { sendAt: Date },
    ];
    expect((sendAt.getTime() - NOW.getTime()) / 60_000).toBe(30);
  });

  it.each([-5, Number.NaN])('treats %p as straight away', async (asked) => {
    const f = fixture();

    await f.service.start({
      userId: 'u',
      companionId: 'c',
      conversationId: 'conv',
      plan: { what: 'my desk' } as never,
      sendInMinutes: asked,
      now: NOW,
    });

    const [{ sendAt }] = f.rows.start.mock.calls[0] as unknown as [
      { sendAt: Date | null },
    ];
    expect(sendAt).toBeNull();
  });
});

describe('the budgets', () => {
  it('gives a generation eight minutes', () => {
    expect(GENERATION_BUDGET_MS).toBe(8 * 60 * 1000);
  });

  it('holds a row for longer than a generation may take', () => {
    expect(WORK_LEASE_MS).toBeGreaterThan(GENERATION_BUDGET_MS);
  });

  it('lets a RunPod job live longer than a generation may take', () => {
    expect(JOB_TTL_MS).toBeGreaterThan(GENERATION_BUDGET_MS);
  });

  it('tries four times before failing', () => {
    expect(MOST_ATTEMPTS).toBe(4);
  });
});

describe('what she is told about it', () => {
  it('says it is developing and will go when ready', () => {
    expect(describePending(row(), NOW)).toBe(
      'You are taking a photo of my desk. It is not sent yet; it will be sent for you as soon as it is ready, as a message of its own.',
    );
  });

  it('says when she chose to send it', () => {
    const later = new Date(NOW.getTime() + 5 * 60_000);
    expect(describePending(row({ sendAt: later }), NOW)).toContain(
      'in about 5 minutes',
    );
  });

  it('does not count down past the time she chose', () => {
    const earlier = new Date(NOW.getTime() - 3 * 60_000);
    expect(describePending(row({ sendAt: earlier }), NOW)).toContain(
      'as soon as it is ready',
    );
  });

  it('says it is ready and being held', () => {
    const later = new Date(NOW.getTime() + 60_000);
    expect(describePending(row({ status: 'ready', sendAt: later }), NOW)).toBe(
      'Your photo of my desk is ready, and it will be sent for you in about a minute, as a message of its own.',
    );
  });

  describe('when it is running late', () => {
    const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

    it('counts as late from five minutes past when she meant it', () => {
      expect(RUNNING_LATE_MS).toBe(5 * 60 * 1000);
      const justInside = new Date(NOW.getTime() - (5 * 60_000 - 1000));
      const justPast = new Date(NOW.getTime() - (5 * 60_000 + 1000));

      expect(describePending(row({ createdAt: justInside }), NOW)).toContain(
        'as soon as it is ready',
      );
      expect(describePending(row({ createdAt: justPast }), NOW)).toContain(
        'taking longer than you meant',
      );
    });

    it('says how late', () => {
      expect(
        describePending(row({ createdAt: minutesAgo(12) }), NOW),
      ).toContain('about 12 minutes past when you meant it to arrive');
      expect(
        describePending(row({ createdAt: minutesAgo(90) }), NOW),
      ).toContain('over an hour past');
    });

    it('is not late before the time she chose to send it', () => {
      const said = describePending(
        row({
          createdAt: minutesAgo(10),
          sendAt: new Date(NOW.getTime() + 10 * 60_000),
        }),
        NOW,
      );

      expect(said).not.toContain('longer than you meant');
      expect(said).toContain('in about 10 minutes');
    });

    it('is late once it runs past the time she chose', () => {
      expect(
        describePending(
          row({ createdAt: minutesAgo(30), sendAt: minutesAgo(8) }),
          NOW,
        ),
      ).toContain('about 8 minutes past when you meant it to arrive');
    });

    it('leaves what to do to her, and keeps the machinery out of it', () => {
      const said = describePending(row({ createdAt: minutesAgo(20) }), NOW);

      expect(said).toContain('not sent yet');
      expect(said).toContain('whichever you would actually do');
      expect(said).not.toMatch(/queue|server|gpu|error|retr|apolog/i);
    });

    it('does not call a photograph that is ready and held late', () => {
      expect(
        describePending(
          row({
            status: 'ready',
            createdAt: minutesAgo(30),
            sendAt: new Date(NOW.getTime() + 60_000),
          }),
          NOW,
        ),
      ).toBe(
        'Your photo of my desk is ready, and it will be sent for you in about a minute, as a message of its own.',
      );
    });
  });

  it('tells her when it did not come out, and leaves the rest to her', () => {
    const said = describePending(row({ status: 'failed' }), NOW);

    expect(said).toContain('did not come out');
    expect(said).toContain('nothing was sent');
    expect(said).toContain('whichever you would actually do');
  });
});

describe('the sweep', () => {
  it('fails rows that crashed out of their attempts', async () => {
    const f = fixture();
    f.rows.failExhausted.mockResolvedValueOnce(1);

    const swept = await f.service.sweep(NOW);

    expect(f.rows.failExhausted).toHaveBeenCalledWith(NOW, MOST_ATTEMPTS);
    expect(swept.exhausted).toBe(1);
  });

  it('looks for the most needed row with attempts left', async () => {
    const f = fixture();

    await f.service.sweep(NOW);
    await settle();

    expect(f.rows.nextForWork).toHaveBeenCalledWith(
      expect.any(Date),
      MOST_ATTEMPTS,
      [],
      [],
    );
  });

  it('abandons stale rows before it starts anything', async () => {
    const f = fixture();
    const order: string[] = [];
    f.rows.abandonUnannounced.mockImplementation(async () => {
      order.push('abandon');
      return 0;
    });
    f.rows.nextForWork.mockImplementation(async () => {
      order.push('look');
      return null;
    });

    await f.service.sweep(NOW);
    await settle();

    expect(order).toEqual(['abandon', 'look']);
  });
});

describe('a conversation going away', () => {
  it('stops every photograph it still has on its way', async () => {
    const f = fixture();

    expect(await f.service.abandonFor('u', 'c', NOW)).toBe(2);
    expect(f.rows.abandonFor).toHaveBeenCalledWith('u', 'c', NOW);
  });
});

describe('when the process stops mid-generation', () => {
  function stalled(f: ReturnType<typeof fixture>) {
    (f.photos.produce as jest.Mock).mockImplementation(
      (_plan: unknown, signal: AbortSignal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {
            once: true,
          });
        }) as never,
    );
  }

  const settle = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  it('hands the attempt back instead of failing, even on the last one', async () => {
    const f = fixture(row({ attempts: 4 }));
    stalled(f);

    const developing = develop(f);
    await settle();
    await f.service.beforeApplicationShutdown();
    await developing;

    expect(f.rows.interrupted).toHaveBeenCalledWith('p1', 4, expect.any(Date));
    expect(f.rows.fail).not.toHaveBeenCalled();
    expect(f.rows.retryLater).not.toHaveBeenCalled();
  });

  it('has written the row by the time shutdown returns', async () => {
    const f = fixture();
    stalled(f);
    let written = false;
    f.rows.interrupted.mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      written = true;
    });

    void develop(f);
    await settle();
    await f.service.beforeApplicationShutdown();

    expect(written).toBe(true);
  });

  it('starts nothing once it is stopping', async () => {
    const f = fixture();

    await f.service.beforeApplicationShutdown();
    await develop(f);

    expect(f.rows.claimForWork).not.toHaveBeenCalled();
  });

  it('still treats an ordinary error as an error', async () => {
    const f = fixture(row({ attempts: 4 }));
    f.photos.produce.mockRejectedValue(new Error('CUDA out of memory'));

    await develop(f);

    expect(f.rows.fail).toHaveBeenCalled();
    expect(f.rows.interrupted).not.toHaveBeenCalled();
  });
});

async function settle() {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function queueOf(
  f: ReturnType<typeof fixture>,
  entries: { id: string; userId: string }[],
  lose: string[] = [],
) {
  const claimed = new Set<string>();
  (f.rows.nextForWork as jest.Mock).mockImplementation(
    async (
      _now: Date,
      _most: number,
      busy: readonly string[] = [],
      passed: readonly string[] = [],
    ) =>
      entries.find(
        (e) =>
          !claimed.has(e.id) &&
          !busy.includes(e.userId) &&
          !passed.includes(e.id),
      ) ?? null,
  );
  (f.rows.claimForWork as jest.Mock).mockImplementation(async (id: string) => {
    const entry = entries.find((e) => e.id === id);
    if (!entry || claimed.has(id)) return null;
    claimed.add(id);
    if (lose.includes(id)) return null;
    return row({ id, userId: entry.userId });
  });
  return claimed;
}

function heldGenerations(f: ReturnType<typeof fixture>) {
  const running: {
    plan: unknown;
    permit: GpuPermit;
    finish: () => void;
  }[] = [];
  f.photos.produce.mockImplementation(
    ((plan: unknown, _signal: AbortSignal, permit: GpuPermit) =>
      new Promise((resolve) => {
        running.push({
          plan,
          permit,
          finish: () =>
            resolve({
              path: 'a.png',
              bytes: 9,
              description: 'x',
              seed: 1,
              prompt: 'p',
            }),
        });
      })) as never,
  );
  return running;
}

describe('waiting for a slot', () => {
  it('claims nothing while there is no slot, so waiting costs no attempt', async () => {
    const f = fixture(row(), 0);
    queueOf(f, [{ id: 'p1', userId: 'u1' }]);

    f.service.pull();
    await settle();

    expect(f.rows.claimForWork).not.toHaveBeenCalled();
    expect(f.photos.produce).not.toHaveBeenCalled();

    expect(f.rows.nextForWork).not.toHaveBeenCalled();
  });

  it('starts as many as there are slots, and the next when one frees', async () => {
    const f = fixture(row(), 1);
    queueOf(f, [
      { id: 'p1', userId: 'u1' },
      { id: 'p2', userId: 'u2' },
    ]);
    const running = heldGenerations(f);

    f.service.pull();
    await settle();
    expect(f.rows.claimForWork).toHaveBeenCalledTimes(1);
    expect(running).toHaveLength(1);
    expect(f.gpu.busy.running).toBe(1);

    running[0].finish();
    await settle();

    expect(f.rows.claimForWork).toHaveBeenCalledTimes(2);
    expect(running).toHaveLength(2);
    expect(f.gpu.busy.running).toBe(1);
  });

  it('gives a finished slot back through the queue, so whoever waits there goes first', async () => {
    const f = fixture(row(), 1);
    queueOf(f, [
      { id: 'p1', userId: 'u1' },
      { id: 'p2', userId: 'u2' },
    ]);
    const running = heldGenerations(f);
    const order: string[] = [];

    f.service.pull();
    await settle();
    const interactive = f.gpu.run('waiting', async () => {
      order.push('interactive');
      await settle();
    });
    await settle();
    running[0].finish();
    await interactive;

    f.service.pull();
    await settle();

    expect(order).toEqual(['interactive']);
    expect(running).toHaveLength(2);
    expect(f.gpu.busy.running).toBe(1);
  });

  it('holds no slot while it chooses a row', async () => {
    const f = fixture(row(), 1);
    const look = deferred<{ id: string; userId: string } | null>();
    f.rows.nextForWork.mockImplementationOnce(() => look.promise);
    heldGenerations(f);

    f.service.pull();
    await settle();
    expect(f.gpu.busy.running).toBe(0);

    look.resolve({ id: 'p1', userId: 'u1' });
    await settle();
    expect(f.gpu.busy.running).toBe(1);
  });

  it('makes one photograph per user at a time', async () => {
    const f = fixture(row(), 3);
    queueOf(f, [
      { id: 'p1', userId: 'u1' },
      { id: 'p2', userId: 'u1' },
      { id: 'p3', userId: 'u2' },
    ]);
    const running = heldGenerations(f);

    f.service.pull();
    await settle();

    expect(running).toHaveLength(2);
    expect(
      (f.rows.claimForWork as jest.Mock).mock.calls.map((c) => c[0]),
    ).toEqual(['p1', 'p3']);

    expect((f.rows.nextForWork as jest.Mock).mock.calls[1][2]).toEqual(['u1']);

    expect(f.gpu.busy.running).toBe(2);
  });

  it('claims nothing if the slot was taken while it looked', async () => {
    const f = fixture(row(), 1);
    const look = deferred<{ id: string; userId: string } | null>();
    f.rows.nextForWork.mockImplementationOnce(() => look.promise);

    f.service.pull();
    await settle();
    const taken = f.gpu.tryAcquire();
    look.resolve({ id: 'p1', userId: 'u1' });
    await settle();

    expect(taken).not.toBeNull();
    expect(f.rows.claimForWork).not.toHaveBeenCalled();
    expect(f.gpu.busy.running).toBe(1);
  });

  it('moves to the next row when somebody else claimed this one', async () => {
    const f = fixture(row(), 1);
    queueOf(
      f,
      [
        { id: 'p1', userId: 'u1' },
        { id: 'p2', userId: 'u2' },
      ],
      ['p1'],
    );
    const running = heldGenerations(f);

    f.service.pull();
    await settle();

    expect(running).toHaveLength(1);
    expect(
      (f.rows.claimForWork as jest.Mock).mock.calls.map((c) => c[0]),
    ).toEqual(['p1', 'p2']);
    expect(f.gpu.busy.running).toBe(1);
  });

  it('gives the slot back when there is nothing to make', async () => {
    const f = fixture(row(), 1);

    f.service.pull();
    await settle();

    expect(f.rows.nextForWork).toHaveBeenCalled();
    expect(f.gpu.busy.running).toBe(0);
  });

  it('gives back the slot and the user when a claim throws', async () => {
    const f = fixture(row(), 1);
    f.rows.nextForWork.mockResolvedValueOnce({ id: 'p1', userId: 'u1' });
    f.rows.claimForWork.mockRejectedValueOnce(new Error('db down'));

    f.service.pull();
    await settle();
    expect(f.gpu.busy.running).toBe(0);

    f.service.pull();
    await settle();
    expect(f.rows.nextForWork).toHaveBeenLastCalledWith(
      expect.any(Date),
      MOST_ATTEMPTS,
      [],
      [],
    );
  });

  it('does not lose a request that arrives during a read', async () => {
    const f = fixture(row(), 1);
    const firstLook = deferred<{ id: string; userId: string } | null>();
    f.rows.nextForWork
      .mockImplementationOnce(() => firstLook.promise)
      .mockResolvedValue(null);

    f.service.pull();
    await settle();
    f.service.pull();
    firstLook.resolve(null);
    await settle();

    expect(f.rows.nextForWork).toHaveBeenCalledTimes(2);
  });

  it('starts work without the caller waiting for it', async () => {
    const f = fixture(row(), 1);
    queueOf(f, [{ id: 'p1', userId: 'u' }]);
    const running = heldGenerations(f);

    await expect(
      f.service.start({
        userId: 'u',
        companionId: 'c',
        conversationId: 'conv',
        plan: { what: 'my desk' } as never,
        sendInMinutes: 0,
      }),
    ).resolves.toBe('p1');
    await settle();

    expect(running).toHaveLength(1);
  });

  it('claims nothing it chose after the process began to stop', async () => {
    const f = fixture(row(), 1);
    const look = deferred<{ id: string; userId: string } | null>();
    f.rows.nextForWork.mockImplementationOnce(() => look.promise);

    f.service.pull();
    await settle();
    const shutdown = f.service.beforeApplicationShutdown();
    look.resolve({ id: 'p1', userId: 'u1' });
    await shutdown;

    expect(f.rows.claimForWork).not.toHaveBeenCalled();
    expect(f.photos.tryReserveSlot).not.toHaveBeenCalled();
    expect(f.gpu.busy.running).toBe(0);
  });

  it('gives back an attempt claimed just as the process stopped', async () => {
    const f = fixture(row(), 1);
    const claim = deferred<PendingPhoto | null>();
    f.rows.nextForWork.mockResolvedValueOnce({ id: 'p1', userId: 'u1' });
    f.rows.claimForWork.mockImplementationOnce(() => claim.promise);

    f.service.pull();
    await settle();
    let down = false;
    const shutdown = f.service.beforeApplicationShutdown().then(() => {
      down = true;
    });
    await settle();
    expect(down).toBe(false);

    claim.resolve(row({ id: 'p1', userId: 'u1', attempts: 2 }));
    await shutdown;

    expect(f.rows.interrupted).toHaveBeenCalledWith('p1', 2, expect.any(Date));
    expect(f.photos.produce).not.toHaveBeenCalled();
    expect(f.gpu.busy.running).toBe(0);
  });
});
