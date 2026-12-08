import { GroupsGateway } from './groups.gateway';

describe('the clock a group runs on', () => {
  function setUp(said: unknown) {
    const groupChat = { attach: jest.fn(), handleMessage: jest.fn() };
    const auth = {
      validateToken: jest.fn(() =>
        Promise.resolve({ userId: 'u', timezone: 'UTC' }),
      ),
      isLive: jest.fn(() => Promise.resolve(true)),
      keepTimezone: jest.fn(() => Promise.resolve()),
    };
    const groups = { ownerOf: jest.fn(() => Promise.resolve('u')) };
    const g = new GroupsGateway(
      groupChat as never,
      groups as never,
      auth as never,
      { connectedToGroup: jest.fn(), disconnected: jest.fn() } as never,
    );
    const client = {
      id: 's1',
      connected: true,
      handshake: {
        auth: { token: 't', groupId: 'g', timezone: said },
        query: {},
      },
      emit: jest.fn(),
      join: jest.fn(() => Promise.resolve()),
      disconnect: jest.fn(),
    };
    return { g, client, groupChat, auth };
  }

  async function zoneUsed(said: unknown) {
    const { g, client, groupChat, auth } = setUp(said);
    await g.handleConnection(client as never);
    await g.handleMessage(client as never, {
      content: 'hi',
      clientMessageId: 'c',
    });
    const args = groupChat.handleMessage.mock.calls[0] as unknown[];
    return { zone: args[5], kept: auth.keepTimezone.mock.calls };
  }

  it('answers a message sent while its connection is still being set up', async () => {
    const { g, client, groupChat, auth } = setUp('America/Chicago');
    let letIn!: () => void;
    const held = new Promise<void>((resolve) => (letIn = resolve));
    auth.validateToken.mockImplementationOnce(async () => {
      await held;
      return { userId: 'u', timezone: 'UTC' };
    });

    const connecting = g.handleConnection(client as never);
    const sending = g.handleMessage(client as never, {
      content: 'hi',
      clientMessageId: 'c',
    });
    letIn();
    await connecting;
    await sending;
    expect(groupChat.handleMessage).toHaveBeenCalledTimes(1);
  });

  it('is where the browser is, and the account is kept to it', async () => {
    const { zone, kept } = await zoneUsed('America/Chicago');
    expect(zone).toBe('America/Chicago');
    expect(kept).toEqual([['u', 'America/Chicago']]);
  });

  it('stays the account’s when the browser names nothing real', async () => {
    expect((await zoneUsed('Nowhere/Real')).zone).toBe('UTC');
  });
});
