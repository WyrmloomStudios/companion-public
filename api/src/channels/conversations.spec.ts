jest.mock('../cdb', () => ({ __esModule: true, default: {} }));

import { ChannelConversations, Conversation } from './conversations';

function fixture() {
  const chat = {
    handleMessage: jest.fn(
      async (
        _userId: string,
        _companionId: string,
        content: string,
        client: { emit: (event: string, payload?: unknown) => void },
      ) => {
        client.emit('message:receipt', { seq: 1, state: 'sent' });
        client.emit('response:chunk', { content: `re: ${content}`, seq: 2 });
        client.emit('response:end', {});
      },
    ),
    handleDisconnect: jest.fn(async () => undefined),
  };
  const gateway = { sendToPair: jest.fn() };
  const logger = { log: jest.fn(), warn: jest.fn() };
  const held = new ChannelConversations(
    chat as never,
    gateway as never,
    logger as never,
  );
  const outbound = {
    text: jest.fn(async () => undefined),
    photo: jest.fn(async () => undefined),
    typing: jest.fn(async () => undefined),
  };
  const say = (key: string, userId: string, companionId: string) =>
    held.converse({
      key,
      userId,
      companionId,
      timezone: 'UTC',
      text: 'hi',
      attachments: [],
      outbound,
    } as Conversation);
  return { held, chat, say };
}

describe('letting a pair go', () => {
  it('releases every chat of that pair and no other', async () => {
    const f = fixture();
    await f.say('telegram:1', 'u1', 'c1');
    await f.say('discord:bot:u1', 'u1', 'c1');
    await f.say('telegram:2', 'u2', 'c1');

    await f.held.forgetPair('u1', 'c1');
    expect(f.chat.handleDisconnect).toHaveBeenCalledTimes(2);
    for (const call of f.chat.handleDisconnect.mock.calls) {
      expect(call.slice(0, 2)).toEqual(['u1', 'c1']);
    }

    await f.held.forgetAll();
    expect(f.chat.handleDisconnect).toHaveBeenCalledTimes(3);
    expect(f.chat.handleDisconnect.mock.calls[2].slice(0, 2)).toEqual([
      'u2',
      'c1',
    ]);
  });

  it('is nothing to do for a pair nobody is chatting with', async () => {
    const f = fixture();
    await f.say('telegram:1', 'u1', 'c1');
    await f.held.forgetPair('u9', 'c1');
    expect(f.chat.handleDisconnect).not.toHaveBeenCalled();
    await f.held.forgetAll();
  });
});
