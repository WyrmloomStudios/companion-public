jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { HeldPhotoDelivery } from './held-photo.delivery';
import { PendingPhoto } from '../images/pending-photo.repository';

const NOW = new Date('2026-10-09T12:00:00Z');

function photo(over: Partial<PendingPhoto> = {}): PendingPhoto {
  return {
    id: 'p1',
    userId: 'u',
    companionId: 'c',
    conversationId: 'conv',
    what: 'my desk',
    plan: {},
    status: 'ready',
    sendAt: null,
    announcedAt: NOW,
    nextAttemptAt: NOW,
    attempts: 1,
    lastError: null,
    path: 'companions/a.png',
    bytes: 9,
    sentInSeq: null,
    createdAt: NOW,
    readyAt: NOW,
    settledAt: null,
    ...over,
  } as PendingPhoto;
}

function fixture(
  opts: {
    yields?: boolean;
    room?: boolean;
    plan?: Record<string, unknown>;
  } = {},
) {
  const recorded: unknown[] = [];
  const rows = {
    claimForDelivery: jest.fn(async (id: string) =>
      photo({
        id,
        status: 'sending',

        ...(opts.room
          ? { groupId: 'g', conversationId: null, createdAt: NOW }
          : {}),
        ...(opts.plan ? { plan: opts.plan } : {}),
      }),
    ),
    deliver: jest.fn(async () => ({ seq: 41, conversationId: 'conv' })),
    releaseDelivery: jest.fn(async () => undefined),
    dueForDelivery: jest.fn(async () => [photo()]),
    claimSending: jest.fn(async (_tx: unknown, id: string) =>
      photo({ id, status: 'sending', groupId: 'g', conversationId: null }),
    ),
    sentInGroup: jest.fn(async () => undefined),
    abandon: jest.fn(async () => true),
  };
  const groupChat = {
    deliver: jest.fn<Promise<string>, [unknown]>(async () => 'sent'),
  };
  const chat = {
    runUnsolicited: jest.fn(
      async (
        _u: string,
        _c: string,
        work: (ctx: { record: (m: unknown[]) => void }) => Promise<unknown>,
      ) =>
        opts.yields
          ? null
          : work({ record: (messages) => recorded.push(...messages) }),
    ),
  };
  const gateway = { sendToPair: jest.fn() };
  const push = { notifyAway: jest.fn(async () => undefined) };
  const expectations = { drain: jest.fn(async () => undefined) };
  const pending = { whenReady: jest.fn() };

  const delivery = new HeldPhotoDelivery(
    pending as never,
    rows as never,
    chat as never,
    gateway as never,
    push as never,
    expectations as never,
    groupChat as never,
  );
  return {
    delivery,
    rows,
    chat,
    gateway,
    push,
    expectations,
    pending,
    recorded,
    groupChat,
  };
}

describe('a photograph taken for a room', () => {
  const inRoom = () =>
    photo({ groupId: 'g', conversationId: null, createdAt: NOW });

  it('lands through the group, not the pair', async () => {
    const f = fixture({ room: true });

    const sent = await f.delivery.tryDeliver(inRoom(), NOW);

    expect(sent).toBe(true);
    expect(f.groupChat.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u',
        groupId: 'g',
        companionId: 'c',
        decidedAt: NOW,
        said: '(sent a photo: my desk)',
        line: {
          content: '',
          attachments: [
            expect.objectContaining({ isImage: true, description: 'my desk' }),
          ],
        },
      }),
    );
    expect(f.chat.runUnsolicited).not.toHaveBeenCalled();
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
    expect(f.expectations.drain).not.toHaveBeenCalled();
  });

  it("claims and settles the row inside the line's transaction", async () => {
    const f = fixture({ room: true });
    await f.delivery.tryDeliver(inRoom(), NOW);
    const input = f.groupChat.deliver.mock.calls[0][0] as {
      claim: (tx: unknown) => Promise<boolean>;
      mark: (tx: unknown, line: { id: string; seq: number }) => Promise<void>;
    };

    expect(await input.claim('tx')).toBe(true);
    expect(f.rows.claimSending).toHaveBeenCalledWith('tx', 'p1');
    await input.mark('tx', { id: 'line-1', seq: 9 });
    expect(f.rows.sentInGroup).toHaveBeenCalledWith('tx', 'p1', 'line-1', NOW);

    f.rows.claimSending.mockResolvedValueOnce(null as never);
    expect(await input.claim('tx')).toBe(false);
  });

  it('gives the claim back when the room is busy', async () => {
    const f = fixture({ room: true });
    f.groupChat.deliver.mockResolvedValueOnce('busy');

    const sent = await f.delivery.tryDeliver(inRoom(), NOW);

    expect(sent).toBe(false);
    expect(f.rows.releaseDelivery).toHaveBeenCalledWith('p1');
    expect(f.rows.abandon).not.toHaveBeenCalled();
  });

  it('abandons one for a room she is no longer in', async () => {
    const f = fixture({ room: true });
    f.groupChat.deliver.mockResolvedValueOnce('gone');

    const sent = await f.delivery.tryDeliver(inRoom(), NOW);

    expect(sent).toBe(false);
    expect(f.rows.abandon).toHaveBeenCalledWith('p1', NOW);
    expect(f.rows.releaseDelivery).not.toHaveBeenCalled();
  });

  it('writes nothing when it was no longer hers to send', async () => {
    const f = fixture({ room: true });
    f.groupChat.deliver.mockResolvedValueOnce('lost');

    const sent = await f.delivery.tryDeliver(inRoom(), NOW);

    expect(sent).toBe(false);
    expect(f.rows.abandon).not.toHaveBeenCalled();
  });
});

describe('sending a held photograph', () => {
  it('writes it, shows it, and puts it in the live conversation', async () => {
    const f = fixture();

    const sent = await f.delivery.tryDeliver(photo(), NOW);

    expect(sent).toBe(true);
    expect(f.gateway.sendToPair).toHaveBeenCalledWith(
      'u',
      'c',
      'response:chunk',
      expect.objectContaining({
        content: '',
        seq: 41,
        attachments: [
          expect.objectContaining({
            isImage: true,
            size: 9,
            description: 'my desk',
          }),
        ],
      }),
    );
    expect(f.gateway.sendToPair).toHaveBeenCalledWith(
      'u',
      'c',
      'response:end',
      expect.any(Object),
    );
  });

  it('records it in the live conversation buffer', async () => {
    const f = fixture();

    await f.delivery.tryDeliver(photo(), NOW);

    expect(f.recorded).toEqual([
      expect.objectContaining({
        role: 'assistant',
        seq: 41,

        attachments: [
          expect.objectContaining({ isImage: true, description: 'my desk' }),
        ],
      }),
    ]);
  });

  it('says when, for a photograph from her camera roll', async () => {
    const f = fixture({ plan: { when: 'yesterday evening' } });

    await f.delivery.tryDeliver(photo(), NOW);

    expect(f.recorded).toEqual([
      expect.objectContaining({
        attachments: [
          expect.objectContaining({
            description: 'my desk, taken yesterday evening',
          }),
        ],
      }),
    ]);
  });

  it('notifies somebody who is away that a photo arrived', async () => {
    const f = fixture();

    await f.delivery.tryDeliver(photo(), NOW);

    expect(f.push.notifyAway).toHaveBeenCalledWith('u', 'c', {
      messages: [],
      photo: true,
    });
  });

  it('lets the expectations reader see it', async () => {
    const f = fixture();

    await f.delivery.tryDeliver(photo(), NOW);

    expect(f.expectations.drain).toHaveBeenCalledWith('conv');
  });
});

describe('when it must wait', () => {
  it('does not send before the reply announcing it went out', async () => {
    const f = fixture();

    const sent = await f.delivery.tryDeliver(photo({ announcedAt: null }), NOW);

    expect(sent).toBe(false);
    expect(f.rows.claimForDelivery).not.toHaveBeenCalled();
  });

  it('does not send before the time she chose', async () => {
    const f = fixture();
    const later = new Date(NOW.getTime() + 5 * 60_000);

    const sent = await f.delivery.tryDeliver(photo({ sendAt: later }), NOW);

    expect(sent).toBe(false);
    expect(f.rows.claimForDelivery).not.toHaveBeenCalled();
  });

  it('gives the claim back when the conversation is busy', async () => {
    const f = fixture({ yields: true });

    const sent = await f.delivery.tryDeliver(photo(), NOW);

    expect(sent).toBe(false);
    expect(f.rows.releaseDelivery).toHaveBeenCalledWith('p1');
    expect(f.rows.deliver).not.toHaveBeenCalled();
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
  });

  it('shows nothing when it was no longer hers to send', async () => {
    const f = fixture();
    f.rows.deliver.mockResolvedValueOnce(null as never);

    const sent = await f.delivery.tryDeliver(photo(), NOW);

    expect(sent).toBe(false);
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
    expect(f.recorded).toEqual([]);
  });

  it('does nothing when another sweep already claimed it', async () => {
    const f = fixture();
    f.rows.claimForDelivery.mockResolvedValueOnce(null as never);

    const sent = await f.delivery.tryDeliver(photo(), NOW);

    expect(sent).toBe(false);
    expect(f.chat.runUnsolicited).not.toHaveBeenCalled();
  });
});

describe('hearing that a photograph is ready', () => {
  it('registers for readiness on start', () => {
    const f = fixture();

    f.delivery.onModuleInit();

    expect(f.pending.whenReady).toHaveBeenCalledTimes(1);
  });
});

describe('the order things happen in', () => {
  function released(opts: { finalisationFails?: boolean } = {}) {
    const order: string[] = [];
    const f = fixture();
    f.chat.runUnsolicited.mockImplementation(
      async (
        _u: string,
        _c: string,
        work: (ctx: { record: (m: unknown[]) => void }) => Promise<unknown>,
      ) => {
        try {
          return await work({ record: () => order.push('recorded') });
        } finally {
          order.push('turn released');
          if (opts.finalisationFails) {
            // eslint-disable-next-line no-unsafe-finally
            throw new Error('compression failed');
          }
        }
      },
    );
    f.gateway.sendToPair.mockImplementation((...args: unknown[]) => {
      order.push(`emitted ${String(args[2])}`);
    });
    return { ...f, order };
  }

  it('shows the photograph before the turn is released', async () => {
    const f = released();

    await f.delivery.tryDeliver(photo(), NOW);

    expect(f.order).toEqual([
      'recorded',
      'emitted response:chunk',
      'emitted response:end',
      'turn released',
    ]);
  });

  it('counts it as sent when tidying up the turn fails', async () => {
    const f = released({ finalisationFails: true });

    const sent = await f.delivery.tryDeliver(photo(), NOW);

    expect(sent).toBe(true);
    expect(f.order).toContain('emitted response:chunk');
    expect(f.push.notifyAway).toHaveBeenCalled();
    expect(f.rows.releaseDelivery).not.toHaveBeenCalled();
  });

  it('gives the claim back when the turn fails before sending', async () => {
    const f = fixture();
    f.chat.runUnsolicited.mockRejectedValueOnce(new Error('shutting down'));

    await expect(f.delivery.tryDeliver(photo(), NOW)).rejects.toThrow(
      'shutting down',
    );
    expect(f.rows.releaseDelivery).toHaveBeenCalledWith('p1');
    expect(f.gateway.sendToPair).not.toHaveBeenCalled();
  });
});
