jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { CompanionResetService, describeRemoved } from './reset.service';

function fixture() {
  const order: string[] = [];
  const chat = {
    deleteConversationData: jest.fn(
      async (
        userId: string,
        companionId: string,
        step: () => Promise<void>,
      ) => {
        order.push(`barrier ${userId}:${companionId}`);
        await step();
        order.push('barrier lifted');
      },
    ),
  };
  const gateway = { sendToPair: jest.fn(() => order.push('told tabs')) };
  const memory = {
    forgetPair: jest.fn(async () => {
      order.push('memory');
    }),
  };
  const rows = {
    uploadUrls: jest.fn(async () => {
      order.push('urls');
      return [
        'https://cdn.example/uploads/2026/10/a.jpg',
        'https://cdn.example/uploads/2026/10/b.jpg',
      ];
    }),
    wipe: jest.fn(async () => {
      order.push('wipe');
      return [
        { table: 'conversations', rows: 1 },
        { table: 'emotional_state', rows: 1 },
        { table: 'companion_outfit', rows: 0 },
      ];
    }),
  };
  const uploads = {
    remove: jest.fn(async (url: string) => {
      order.push(`remove ${url.slice(-5)}`);
      return true;
    }),
  };
  const mute = {
    unmute: jest.fn(async () => {
      order.push('unmute');
    }),
  };
  const schedule = {
    forget: jest.fn(async () => {
      order.push('schedule');
    }),
  };
  const messages = {
    clearMessages: jest.fn(async () => {
      order.push('clear messages');
    }),
  };
  const images = {
    forgetAllFor: jest.fn(async () => {
      order.push('forget image rows');
    }),
  };
  const channels = {
    release: jest.fn(async () => {
      order.push('release chats');
    }),
  };

  const groupChat = {
    quiesce: jest.fn(async () => undefined),
    release: jest.fn(),
  };
  const service = new CompanionResetService(
    chat as never,
    gateway as never,
    memory as never,
    rows as never,
    uploads as never,
    mute as never,
    schedule as never,
    messages as never,
    images as never,
    channels as never,
    groupChat as never,
  );
  return {
    service,
    order,
    groupChat,
    chat,
    gateway,
    memory,
    rows,
    uploads,
    mute,
    schedule,
    messages,
    images,
    channels,
  };
}

describe('resetting a companion', () => {
  it('runs inside the chat barrier: memory, the rows, the uploads, keys and chats, then the tabs', async () => {
    const f = fixture();
    await f.service.reset('u1', 'c1');
    expect(f.order).toEqual([
      'barrier u1:c1',
      'memory',
      'urls',
      'wipe',
      'remove a.jpg',
      'remove b.jpg',
      'unmute',
      'schedule',
      'release chats',
      'barrier lifted',
      'told tabs',
    ]);
    expect(f.memory.forgetPair).toHaveBeenCalledWith('u1', 'c1');
    expect(f.rows.wipe).toHaveBeenCalledWith('u1', 'c1');
    expect(f.channels.release).toHaveBeenCalledWith('u1', 'c1');
    expect(f.gateway.sendToPair).toHaveBeenCalledWith(
      'u1',
      'c1',
      'conversation:reset',
      {},
      true,
    );
  });

  it('fences her group turns first and lets them go after, even when it fails', async () => {
    const f = fixture();
    await f.service.reset('u1', 'c1');
    expect(f.groupChat.quiesce).toHaveBeenCalledWith('u1', 'c1');
    expect(f.groupChat.quiesce.mock.invocationCallOrder[0]).toBeLessThan(
      f.rows.wipe.mock.invocationCallOrder[0],
    );
    expect(f.groupChat.release).toHaveBeenCalledWith('u1', 'c1');

    const g = fixture();
    g.rows.wipe.mockRejectedValueOnce(new Error('deadlock'));
    await expect(g.service.reset('u1', 'c1')).rejects.toThrow('deadlock');
    expect(g.groupChat.release).toHaveBeenCalledWith('u1', 'c1');
  });

  it('stops before the rows when memory cannot be forgotten, and tells nobody', async () => {
    const f = fixture();
    f.memory.forgetPair.mockRejectedValueOnce(new Error('chroma down'));
    await expect(f.service.reset('u1', 'c1')).rejects.toThrow('chroma down');
    expect(f.rows.wipe).not.toHaveBeenCalled();
    expect(f.uploads.remove).not.toHaveBeenCalled();
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
  });

  it('fails when the rows cannot go, before touching uploads or keys', async () => {
    const f = fixture();
    f.rows.wipe.mockRejectedValueOnce(new Error('deadlock'));
    await expect(f.service.reset('u1', 'c1')).rejects.toThrow('deadlock');
    expect(f.uploads.remove).not.toHaveBeenCalled();
    expect(f.mute.unmute).not.toHaveBeenCalled();
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
  });

  it('counts an upload that would not go rather than failing a reset already done', async () => {
    const f = fixture();
    f.uploads.remove.mockRejectedValueOnce(new Error('storage 503'));
    await expect(f.service.reset('u1', 'c1')).resolves.toBeUndefined();
    expect(f.uploads.remove).toHaveBeenCalledTimes(2);
    expect(f.gateway.sendToPair).toHaveBeenCalled();
  });

  it('survives Redis being away, and a platform that will not let go', async () => {
    const f = fixture();
    f.mute.unmute.mockRejectedValueOnce(new Error('redis away'));
    f.schedule.forget.mockRejectedValueOnce(new Error('redis away'));
    f.channels.release.mockRejectedValueOnce(new Error('telegram hung'));
    await expect(f.service.reset('u1', 'c1')).resolves.toBeUndefined();
    expect(f.gateway.sendToPair).toHaveBeenCalled();
  });

  it('describes what went, skipping tables that had nothing', () => {
    expect(
      describeRemoved([
        { table: 'conversations', rows: 1 },
        { table: 'companion_outfit', rows: 0 },
        { table: 'companion_drives', rows: 36 },
      ]),
    ).toBe('37 rows across 2 tables (conversations 1, companion_drives 36)');
    expect(describeRemoved([{ table: 'x', rows: 1 }])).toBe(
      '1 row across 1 table (x 1)',
    );
    expect(describeRemoved([{ table: 'x', rows: 0 }])).toBe(
      'nothing to remove',
    );
  });
});

describe('clearing the messages', () => {
  it('removes the messages, the image rows and the uploads inside the barrier, and nothing else', async () => {
    const f = fixture();
    await f.service.clear('u1', 'c1');
    expect(f.order).toEqual([
      'barrier u1:c1',
      'urls',
      'clear messages',
      'forget image rows',
      'remove a.jpg',
      'remove b.jpg',
      'barrier lifted',
    ]);
    expect(f.messages.clearMessages).toHaveBeenCalledWith('u1', 'c1');
    expect(f.images.forgetAllFor).toHaveBeenCalledWith('u1', 'c1');

    expect(f.rows.wipe).not.toHaveBeenCalled();
    expect(f.memory.forgetPair).not.toHaveBeenCalled();
    expect(f.mute.unmute).not.toHaveBeenCalled();
    expect(f.channels.release).not.toHaveBeenCalled();
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
  });

  it('reads the upload URLs before the messages that name them are gone', async () => {
    const f = fixture();
    await f.service.clear('u1', 'c1');
    expect(f.order.indexOf('urls')).toBeLessThan(
      f.order.indexOf('clear messages'),
    );
  });

  it('fails when the messages cannot go, before touching the uploads', async () => {
    const f = fixture();
    f.messages.clearMessages.mockRejectedValueOnce(new Error('deadlock'));
    await expect(f.service.clear('u1', 'c1')).rejects.toThrow('deadlock');
    expect(f.images.forgetAllFor).not.toHaveBeenCalled();
    expect(f.uploads.remove).not.toHaveBeenCalled();
  });
});
