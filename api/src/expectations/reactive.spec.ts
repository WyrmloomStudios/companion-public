import {
  ExpectationsService,
  REACTIVE_BUDGET_MS,
} from './expectations.service';

function service(
  drain: () => Promise<unknown>,
  open = true,
): ExpectationsService {
  const built = new (ExpectationsService as unknown as new (
    ...args: unknown[]
  ) => ExpectationsService)(undefined, undefined, undefined);
  Object.assign(built, { drain, hasOpen: async () => open });
  return built;
}

describe('waiting for a read, within a budget', () => {
  it('says it read when the drain finishes in time', async () => {
    const got = await service(async () => ({})).readNow('c', 50);
    expect(got).toBe('read');
  });

  it('gives up on a slow read rather than holding the turn', async () => {
    const started = Date.now();
    const got = await service(
      () => new Promise((resolve) => setTimeout(resolve, 5_000)),
    ).readNow('c', 30);

    expect(got).toBe('still reading');

    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('does not cancel a read it stopped waiting for', async () => {
    let finished = false;
    const slow = service(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            finished = true;
            resolve(undefined);
          }, 60),
        ),
    );

    expect(await slow.readNow('c', 10)).toBe('still reading');
    expect(finished).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(finished).toBe(true);
  });

  it('swallows a failing read instead of failing the turn', async () => {
    const got = await service(() =>
      Promise.reject(new Error('provider is down')),
    ).readNow('c', 50);

    expect(got).toBe('read');
  });

  it('never rejects, whatever the drain does', async () => {
    await expect(
      service(() => {
        throw new Error('synchronous');
      }).readNow('c', 50),
    ).resolves.toBe('read');
  });

  it('has a default budget in the range the overlap assumes', () => {
    expect(REACTIVE_BUDGET_MS).toBeGreaterThanOrEqual(1_000);
    expect(REACTIVE_BUDGET_MS).toBeLessThanOrEqual(10_000);
  });
});

describe('whether it is worth waiting at all', () => {
  it('does not wait when the pair has nothing open', async () => {
    const started = Date.now();
    const got = await service(
      () => new Promise((resolve) => setTimeout(resolve, 300)),
      false,
    ).readNow('c', 5_000);

    expect(got).toBe('still reading');
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('but still starts the read', async () => {
    let started = false;
    await service(async () => {
      started = true;
      return {};
    }, false).readNow('c', 5_000);

    expect(started).toBe(true);
  });

  it('waits when something is open', async () => {
    const got = await service(
      () => new Promise((resolve) => setTimeout(() => resolve({}), 30)),
      true,
    ).readNow('c', 5_000);

    expect(got).toBe('read');
  });
});
