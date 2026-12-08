jest.mock('../cdb', () => ({ __esModule: true, default: {} }));
jest.mock('../auth/session', () => ({
  verifySessionToken: () => ({ userId: 'u', timezone: 'UTC' }),
}));

import { NotFoundException } from '@nestjs/common';

import { GroupsController } from './groups.controller';

const GROUP = '0b9a8c7d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';

describe('deleting a group', () => {
  function controller(
    opts: {
      removed?: boolean;
      forgetFails?: boolean;
      pictures?: string[];
      storeFails?: boolean;
    } = {},
  ) {
    const groups = {
      remove: jest.fn(() => Promise.resolve(opts.removed ?? true)),
    };
    const gateway = { changed: jest.fn() };
    const memory = {
      forgetConversation: jest.fn(() =>
        opts.forgetFails
          ? Promise.reject(new Error('Chroma is down'))
          : Promise.resolve(),
      ),
    };
    const images = {
      pathsInGroup: jest.fn(() => Promise.resolve(opts.pictures ?? [])),
    };
    const store = {
      remove: jest.fn<Promise<void>, [string]>(() =>
        opts.storeFails
          ? Promise.reject(new Error('storage is down'))
          : Promise.resolve(),
      ),
    };
    const c = new GroupsController(
      groups as never,
      gateway as never,
      memory as never,
      images as never,
      store as never,
    );
    return { c, groups, gateway, memory, images, store };
  }

  it('removes the pictures sent into it from storage', async () => {
    const { c, images, store } = controller({ pictures: ['a.png', 'b.png'] });
    await c.remove('Bearer t', GROUP);
    expect(images.pathsInGroup).toHaveBeenCalledWith(GROUP);
    expect(store.remove.mock.calls.map((call) => call[0])).toEqual([
      'a.png',
      'b.png',
    ]);
  });

  it('still deletes the group when storage refuses its pictures', async () => {
    const { c, groups } = controller({ pictures: ['a.png'], storeFails: true });
    await expect(c.remove('Bearer t', GROUP)).resolves.toBeUndefined();
    expect(groups.remove).toHaveBeenCalledTimes(1);
  });

  it('removes no pictures for a group that was not theirs to delete', async () => {
    const { c, store } = controller({ removed: false, pictures: ['a.png'] });
    await expect(c.remove('Bearer t', GROUP)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('forgets what every member remembered of it', async () => {
    const { c, memory, gateway } = controller();
    await c.remove('Bearer t', GROUP);
    expect(memory.forgetConversation).toHaveBeenCalledWith('u', GROUP);
    expect(gateway.changed).toHaveBeenCalledWith(GROUP);
  });

  it('still deletes the group when the memory store is down', async () => {
    const { c, groups } = controller({ forgetFails: true });
    await expect(c.remove('Bearer t', GROUP)).resolves.toBeUndefined();
    expect(groups.remove).toHaveBeenCalledTimes(1);
  });

  it('forgets nothing for a group that was not theirs to delete', async () => {
    const { c, memory } = controller({ removed: false });
    await expect(c.remove('Bearer t', GROUP)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(memory.forgetConversation).not.toHaveBeenCalled();
  });
});
