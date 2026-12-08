jest.mock('./cdb', () => ({ __esModule: true, default: {} }));

import { ChatGateway } from './chat.gateway';

describe('warming the emotion classifier', () => {
  function gateway() {
    const sentiment = { warm: jest.fn() };
    const presence = { report: jest.fn() };
    const g = new ChatGateway(
      {} as never,
      {} as never,
      presence as never,
      sentiment as never,
    );
    return { g, sentiment };
  }
  const socket = { id: 's1' } as never;

  it('warms when the page comes back on screen', () => {
    const { g, sentiment } = gateway();
    g.handlePresence(socket, { visible: true });
    expect(sentiment.warm).toHaveBeenCalledTimes(1);
  });

  it('does not when it goes away', () => {
    const { g, sentiment } = gateway();
    g.handlePresence(socket, { visible: false });
    expect(sentiment.warm).not.toHaveBeenCalled();
  });

  it('warms on typing, for a client that sends it', () => {
    const { g, sentiment } = gateway();
    g.handleTyping();
    expect(sentiment.warm).toHaveBeenCalledTimes(1);
  });
});

describe('the clock a conversation runs on', () => {
  function connect(said: unknown) {
    const chatHandler = {
      afterDeletes: jest.fn(() => Promise.resolve()),
      registerSocket: jest.fn(),
      getEmotionState: jest.fn(() => Promise.resolve({})),
      handleMessage: jest.fn(() => Promise.resolve()),
    };
    const auth = {
      validateToken: jest.fn(() =>
        Promise.resolve({ userId: 'u', timezone: 'UTC' }),
      ),
      isLive: jest.fn(() => Promise.resolve(true)),
      keepTimezone: jest.fn(() => Promise.resolve()),
    };
    const g = new ChatGateway(
      chatHandler as never,
      auth as never,
      { connected: jest.fn() } as never,
      { warm: jest.fn() } as never,
    );
    const client = {
      id: 's1',
      connected: true,
      handshake: {
        auth: { token: 't', companionId: 'c', timezone: said },
        query: {},
      },
      emit: jest.fn(),
      on: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    return { g, client, chatHandler, auth };
  }

  async function zoneUsed(said: unknown) {
    const { g, client, chatHandler, auth } = connect(said);
    await g.handleConnection(client as never);
    await g.handleMessage(client as never, { content: 'hi' });
    const args = chatHandler.handleMessage.mock.calls[0] as unknown[];
    return { zone: args[5], kept: auth.keepTimezone.mock.calls };
  }

  it('is where the browser is, and the account is kept to it', async () => {
    const { zone, kept } = await zoneUsed('America/Chicago');
    expect(zone).toBe('America/Chicago');
    expect(kept).toEqual([['u', 'America/Chicago']]);
  });

  it('stays the account’s when the browser names nothing real', async () => {
    expect((await zoneUsed('Nowhere/Real')).zone).toBe('UTC');
    expect((await zoneUsed(undefined)).zone).toBe('UTC');
  });

  it('answers a message sent while its connection is still being set up', async () => {
    const { g, client, chatHandler, auth } = connect('America/Chicago');
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => (letIn = resolve));
    auth.validateToken.mockImplementationOnce(async () => {
      await held;
      return { userId: 'u', timezone: 'UTC' };
    });

    const connecting = g.handleConnection(client as never);
    const sending = g.handleMessage(client as never, { content: 'hi' });
    letIn();
    await connecting;
    await sending;
    expect(chatHandler.handleMessage).toHaveBeenCalledTimes(1);
  });
});

describe('what a reconnect is told', () => {
  function connect() {
    const chatHandler = {
      afterDeletes: jest.fn(() => Promise.resolve()),
      registerSocket: jest.fn(),
      getEmotionState: jest.fn(() => Promise.resolve({})),
      messagesSince: jest.fn(() => Promise.resolve([])),
      readAmong: jest.fn(() => Promise.resolve([3])),
    };
    const auth = {
      validateToken: jest.fn(() =>
        Promise.resolve({ userId: 'u', timezone: 'UTC' }),
      ),
      isLive: jest.fn(() => Promise.resolve(true)),
      keepTimezone: jest.fn(() => Promise.resolve()),
    };
    const g = new ChatGateway(
      chatHandler as never,
      auth as never,
      { connected: jest.fn() } as never,
      { warm: jest.fn() } as never,
    );
    const client = {
      id: 's1',
      connected: true,
      handshake: { auth: { token: 't', companionId: 'c' }, query: {} },
      emit: jest.fn(),
      on: jest.fn(),
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    return { g, client, chatHandler };
  }

  const told = (client: { emit: jest.Mock }) =>
    client.emit.mock.calls.find(([event]) => event === 'history:missed')?.[1];

  it('answers which of the bubbles it still shows on sent are read', async () => {
    const { g, client, chatHandler } = connect();
    await g.handleConnection(client as never);

    await g.handleHistorySince(client as never, {
      afterSeq: 5,
      unread: [3, 4],
    });

    expect(chatHandler.readAmong).toHaveBeenCalledWith('u', 'c', [3, 4]);
    expect(told(client)).toEqual({ messages: [], read: [3] });
  });

  it('asks nothing when the page shows nothing on sent, and drops what is not a seq', async () => {
    const { g, client, chatHandler } = connect();
    await g.handleConnection(client as never);

    await g.handleHistorySince(client as never, { afterSeq: 5 });
    await g.handleHistorySince(client as never, {
      afterSeq: 5,
      unread: ['x', -1, 2.5, 7],
    });

    expect(chatHandler.readAmong).toHaveBeenCalledTimes(1);
    expect(chatHandler.readAmong).toHaveBeenCalledWith('u', 'c', [7]);
  });
});
