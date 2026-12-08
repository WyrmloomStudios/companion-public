import { RequestGate } from './llm.gate';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};

describe('one at a time', () => {
  it('removes an aborted waiter without consuming or releasing another slot', async () => {
    const gate = new RequestGate(1);
    const first = deferred();
    const active = gate.run(() => first.promise);
    const controller = new AbortController();
    const work = jest.fn(async () => undefined);
    const canceled = gate.run(work, controller.signal);
    const rejected = expect(canceled).rejects.toMatchObject({
      name: 'AbortError',
    });
    controller.abort();
    await rejected;
    expect(gate.queued).toBe(0);
    expect(work).not.toHaveBeenCalled();
    const next = gate.run(work);
    expect(gate.queued).toBe(1);
    first.resolve();
    await Promise.all([active, next]);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('releases a granted slot if cancellation wins before work starts', async () => {
    const gate = new RequestGate(1);
    const controller = new AbortController();
    const work = jest.fn(async () => undefined);
    const canceled = gate.run(work, controller.signal);
    controller.abort();
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' });
    await gate.run(work);
    expect(work).toHaveBeenCalledTimes(1);
  });
  it('admits the first and holds the second', async () => {
    const gate = new RequestGate(1);
    const first = deferred();

    let secondStarted = false;
    const a = gate.run(() => first.promise);
    const b = gate.run(() => {
      secondStarted = true;
      return Promise.resolve();
    });

    await Promise.resolve();
    expect(secondStarted).toBe(false);

    first.resolve();
    await a;
    await b;
    expect(secondStarted).toBe(true);
  });

  it('never runs more than the limit at once', async () => {
    const gate = new RequestGate(2);
    let active = 0;
    let peak = 0;

    await Promise.all(
      Array.from({ length: 12 }, () =>
        gate.run(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 5));
          active -= 1;
        }),
      ),
    );

    expect(peak).toBe(2);
    expect(active).toBe(0);
  });

  it('releases the slot when the work throws', async () => {
    const gate = new RequestGate(1);

    await expect(
      gate.run(() => Promise.reject(new Error('provider said no'))),
    ).rejects.toThrow('provider said no');

    await expect(gate.run(() => Promise.resolve('after'))).resolves.toBe(
      'after',
    );
  });

  it('hands the slot straight to the next waiter', async () => {
    const gate = new RequestGate(1);
    let active = 0;
    let peak = 0;

    const work = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
    };

    await Promise.all([gate.run(work), gate.run(work), gate.run(work)]);
    expect(peak).toBe(1);
  });

  it('keeps order, so a queued turn is not starved', async () => {
    const gate = new RequestGate(1);
    const order: number[] = [];

    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        gate.run(async () => {
          order.push(n);
          await new Promise((r) => setTimeout(r, 1));
        }),
      ),
    );

    expect(order).toEqual([1, 2, 3, 4]);
  });

  it('reports a backlog', () => {
    const gate = new RequestGate(1);
    const held = deferred();

    void gate.run(() => held.promise);
    void gate.run(() => Promise.resolve(undefined));
    void gate.run(() => Promise.resolve(undefined));

    expect(gate.queued).toBe(2);
    held.resolve();
  });
});

describe('switched off', () => {
  it('a limit below one means unlimited, not blocked', async () => {
    const gate = new RequestGate(0);
    await expect(gate.run(() => Promise.resolve('ran'))).resolves.toBe('ran');
  });

  it('hands out a release that does nothing', async () => {
    const gate = new RequestGate(0);
    const release = await gate.hold();
    release();
    release();

    await expect(gate.run(() => Promise.resolve('ran'))).resolves.toBe('ran');
  });
});

describe('holding a slot across work the gate cannot see', () => {
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  it('keeps the slot until the release is called', async () => {
    const gate = new RequestGate(1);
    const release = await gate.hold();

    const after = jest.fn(async () => 'second');
    const queued = gate.run(after);
    await settle();
    expect(after).not.toHaveBeenCalled();

    release();
    await expect(queued).resolves.toBe('second');
  });

  it('releasing twice does not hand the same slot out twice', async () => {
    const gate = new RequestGate(1);
    const release = await gate.hold();

    const running: string[] = [];
    const first = deferred();
    const second = deferred();
    const a = gate.run(async () => {
      running.push('a');
      await first.promise;
    });
    const b = gate.run(async () => {
      running.push('b');
      await second.promise;
    });

    release();
    release();
    await Promise.resolve();
    await Promise.resolve();

    expect(running).toEqual(['a']);
    first.resolve();
    await a;
    second.resolve();
    await b;
  });

  it('refuses a slot to an already-cancelled caller', async () => {
    const gate = new RequestGate(1);
    const controller = new AbortController();
    controller.abort();

    await expect(gate.hold(controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });

    await expect(gate.run(() => Promise.resolve('ran'))).resolves.toBe('ran');
  });
});

describe('asking for a slot without queueing for one', () => {
  it('hands one over while the gate is quiet', () => {
    const gate = new RequestGate(1);

    expect(gate.tryHold()).not.toBeNull();
  });

  it('refuses once every slot is taken', async () => {
    const gate = new RequestGate(1);
    const held = await gate.hold();

    expect(gate.tryHold()).toBeNull();

    held();
    expect(gate.tryHold()).not.toBeNull();
  });

  it('fills the limit and then refuses', () => {
    const gate = new RequestGate(3);

    expect(gate.tryHold()).not.toBeNull();
    expect(gate.tryHold()).not.toBeNull();
    expect(gate.tryHold()).not.toBeNull();
    expect(gate.tryHold()).toBeNull();
  });

  it('does not take a place in the queue when it is refused', async () => {
    const gate = new RequestGate(1);
    const held = await gate.hold();

    expect(gate.tryHold()).toBeNull();
    expect(gate.queued).toBe(0);

    held();
  });

  it('leaves a queued caller ahead of it', async () => {
    const gate = new RequestGate(1);
    const held = await gate.hold();

    const order: string[] = [];
    const waiting = gate.hold().then((release) => {
      order.push('foreground');
      return release;
    });

    held();
    const release = await waiting;

    expect(order).toEqual(['foreground']);
    expect(gate.tryHold()).toBeNull();
    release();
  });

  it('releases only once, like hold', () => {
    const gate = new RequestGate(1);
    const release = gate.tryHold();

    release?.();
    release?.();

    expect(gate.tryHold()).not.toBeNull();
    expect(gate.tryHold()).toBeNull();
  });

  it('always hands one over when the gate is switched off', () => {
    const gate = new RequestGate(0);

    expect(gate.tryHold()).not.toBeNull();
    expect(gate.tryHold()).not.toBeNull();
  });
});
