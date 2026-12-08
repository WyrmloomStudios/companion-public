import { GpuBusy, GpuQueue } from './gpu-queue';

const FAST = { atOnce: 1, backgroundWaitsMs: 300 };

function held() {
  let release!: () => void;
  const done = new Promise<void>((r) => (release = r));
  return { done, release };
}

describe('one GPU at a time', () => {
  it('runs the work and hands back its answer', async () => {
    const queue = new GpuQueue(FAST);

    await expect(
      queue.run('waiting', () => Promise.resolve('a picture')),
    ).resolves.toBe('a picture');
  });

  it('does not run two at once', async () => {
    const queue = new GpuQueue(FAST);
    const first = held();
    let secondStarted = false;

    const a = queue.run('waiting', async () => {
      await first.done;
    });
    const b = queue.run('waiting', () => {
      secondStarted = true;
      return Promise.resolve();
    });

    await new Promise((r) => setTimeout(r, 50));
    expect(secondStarted).toBe(false);
    expect(queue.busy.running).toBe(1);

    first.release();
    await Promise.all([a, b]);
    expect(secondStarted).toBe(true);
  });

  it('frees the slot even when the work throws', async () => {
    const queue = new GpuQueue(FAST);

    await expect(
      queue.run('waiting', () => Promise.reject(new Error('comfy fell over'))),
    ).rejects.toThrow('comfy fell over');

    expect(queue.busy.running).toBe(0);
    await expect(
      queue.run('waiting', () => Promise.resolve('ok')),
    ).resolves.toBe('ok');
  });
});

describe('who waits for whom', () => {
  it('makes somebody waiting take the next slot', async () => {
    const queue = new GpuQueue(FAST);
    const first = held();

    const a = queue.run('waiting', async () => {
      await first.done;
    });
    const b = queue.run('waiting', () => Promise.resolve('served'));

    first.release();
    await a;
    await expect(b).resolves.toBe('served');
  });

  it('gives up on background work rather than queueing it', async () => {
    const queue = new GpuQueue(FAST);
    const first = held();

    const a = queue.run('waiting', async () => {
      await first.done;
    });

    await expect(
      queue.run('whenever', () => Promise.resolve('late')),
    ).rejects.toThrow(GpuBusy);

    first.release();
    await a;
  });

  it('lets background work through when the gap comes soon enough', async () => {
    const queue = new GpuQueue(FAST);
    const first = held();

    const a = queue.run('waiting', async () => {
      await first.done;
    });
    const b = queue.run('whenever', () => Promise.resolve('got there'));

    setTimeout(() => first.release(), 40);

    await a;
    await expect(b).resolves.toBe('got there');
  });

  it('runs background work immediately when nothing else wants the GPU', async () => {
    const queue = new GpuQueue(FAST);

    await expect(
      queue.run('whenever', () => Promise.resolve('straight in')),
    ).resolves.toBe('straight in');
  });
});

describe('a slot now or not at all', () => {
  it('gives one when there is room, and none when there is not', () => {
    const queue = new GpuQueue(FAST);

    const permit = queue.tryAcquire();
    expect(permit).not.toBeNull();
    expect(queue.busy.running).toBe(1);
    expect(queue.tryAcquire()).toBeNull();

    permit?.release();
    expect(queue.busy.running).toBe(0);
  });

  it('counts a release once, however often it is called', () => {
    const queue = new GpuQueue({ ...FAST, atOnce: 2 });
    const a = queue.tryAcquire();
    const b = queue.tryAcquire();

    a?.release();
    a?.release();

    expect(queue.busy.running).toBe(1);
    b?.release();
    expect(queue.busy.running).toBe(0);
  });

  it('never jumps somebody already waiting', async () => {
    const queue = new GpuQueue(FAST);
    const first = held();
    const a = queue.run('waiting', () => first.done);
    const b = queue.run('waiting', () => Promise.resolve('served'));
    await new Promise((r) => setImmediate(r));

    expect(queue.busy.waiting).toBe(1);
    expect(queue.tryAcquire()).toBeNull();

    first.release();
    await Promise.all([a, b]);
  });

  it('hands a freed slot to the next in line before anybody else can take it', async () => {
    const queue = new GpuQueue(FAST);
    const permit = queue.tryAcquire();
    let ran = 0;
    let most = 0;
    const waiter = queue.run('waiting', async () => {
      ran += 1;
      most = Math.max(most, queue.busy.running);
      await new Promise((r) => setTimeout(r, 10));
    });
    await new Promise((r) => setImmediate(r));

    permit?.release();
    const sneaked = queue.tryAcquire();

    expect(sneaked).toBeNull();
    await waiter;
    expect(ran).toBe(1);
    expect(most).toBe(1);
    expect(queue.busy.running).toBe(0);
  });

  it('runs work only in a live slot that belongs to it', async () => {
    const queue = new GpuQueue(FAST);
    const other = new GpuQueue(FAST);
    const permit = queue.tryAcquire()!;
    const foreign = other.tryAcquire()!;

    await expect(
      queue.within(permit, () => Promise.resolve('drawn')),
    ).resolves.toBe('drawn');
    await expect(
      queue.within(foreign, () => Promise.resolve('drawn')),
    ).rejects.toThrow('Not a live permit');

    permit.release();
    await expect(
      queue.within(permit, () => Promise.resolve('drawn')),
    ).rejects.toThrow('Not a live permit');
  });

  it('lets background work take a slot that comes free, without overfilling', async () => {
    const queue = new GpuQueue(FAST);
    const permit = queue.tryAcquire()!;
    let most = 0;

    const background = queue.run('whenever', () => {
      most = Math.max(most, queue.busy.running);
      return Promise.resolve('sent');
    });
    setTimeout(() => permit.release(), 20);

    await expect(background).resolves.toBe('sent');
    expect(most).toBe(1);
    expect(queue.busy.running).toBe(0);
  });
});
