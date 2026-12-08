import { LIVE_FOR_MS, LiveUsers } from './live-users';

function fixture() {
  let clock = 1_000_000;
  const rows = new Set(['u1']);
  const exists = jest.fn(async (userId: string) => rows.has(userId));
  const live = new LiveUsers(exists, () => clock);
  return {
    live,
    exists,
    rows,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe('whether a session still has somebody behind it', () => {
  it('asks once a minute for somebody who exists', async () => {
    const f = fixture();
    expect(await f.live.isLive('u1')).toBe(true);
    expect(await f.live.isLive('u1')).toBe(true);
    expect(f.exists).toHaveBeenCalledTimes(1);
    f.tick(LIVE_FOR_MS);
    expect(await f.live.isLive('u1')).toBe(true);
    expect(f.exists).toHaveBeenCalledTimes(2);
  });

  it('says no for somebody who does not, and does not remember the no', async () => {
    const f = fixture();
    expect(await f.live.isLive('gone')).toBe(false);
    expect(await f.live.isLive('gone')).toBe(false);
    expect(f.exists).toHaveBeenCalledTimes(2);
  });

  it('stops trusting the cache the moment the account is forgotten', async () => {
    const f = fixture();
    expect(await f.live.isLive('u1')).toBe(true);
    f.rows.delete('u1');
    f.live.forget('u1');
    expect(await f.live.isLive('u1')).toBe(false);
  });

  it('fails open when it cannot ask, and does not cache that', async () => {
    const f = fixture();
    f.exists.mockRejectedValueOnce(new Error('database away'));
    expect(await f.live.isLive('u1')).toBe(true);
    expect(await f.live.isLive('u1')).toBe(true);
    expect(f.exists).toHaveBeenCalledTimes(2);
  });
});
