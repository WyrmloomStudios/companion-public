jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { ChatHandlerService } from './chat.service';

function fixture(store: { remove: jest.Mock }, paths: string[]) {
  const order: string[] = [];

  const service = Object.create(ChatHandlerService.prototype) as {
    removeStoredImages: (paths: readonly string[]) => Promise<number>;
  };

  Object.assign(service, {
    logger: { log: () => undefined, warn: () => undefined },
    store,
    images: {
      pathsFor: () => {
        order.push('listed');
        return Promise.resolve(paths);
      },
    },
  });

  return { service, order };
}

describe('deleting a conversation takes its images with it', () => {
  it('removes every stored object', async () => {
    const remove = jest.fn().mockResolvedValue(undefined);
    const { service } = fixture({ remove }, ['a/1.png', 'a/2.png']);

    const failures = await service.removeStoredImages(['a/1.png', 'a/2.png']);

    expect(remove).toHaveBeenCalledTimes(2);
    expect(failures).toBe(0);
  });

  it('counts what it could not remove instead of throwing', async () => {
    const remove = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('R2 is unhappy'))
      .mockResolvedValueOnce(undefined);

    const { service } = fixture({ remove }, []);

    const failures = await service.removeStoredImages(['1', '2', '3']);

    expect(failures).toBe(1);
    expect(remove).toHaveBeenCalledTimes(3);
  });

  it('removes them one at a time', async () => {
    let concurrent = 0;
    let worst = 0;

    const remove = jest.fn().mockImplementation(async () => {
      concurrent += 1;
      worst = Math.max(worst, concurrent);
      await Promise.resolve();
      concurrent -= 1;
    });

    const { service } = fixture({ remove }, []);
    await service.removeStoredImages(['1', '2', '3', '4']);

    expect(worst).toBe(1);
  });
});
