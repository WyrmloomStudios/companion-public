jest.mock('../../cdb', () => ({ __esModule: true, default: {} }));

import { TELEGRAM_PROFILES } from '../../companions/telegram-bios';
import { TelegramApiError } from './telegram.api';
import {
  describeToken,
  IDLE_RELEASE_MS,
  TelegramService,
} from './telegram.service';

type Sent = { bot: string; chatId: number; text?: string; photo?: string };

function fakeBot(username: string, id: number, sent: Sent[]) {
  return {
    configured: true,
    configure: jest.fn(),
    getMe: jest.fn(async () => ({ id, username })),

    getUpdates: jest.fn(() => new Promise<never>(() => undefined)),
    profile: jest.fn(async () => ({ name: '', about: '' })),
    setName: jest.fn(async () => undefined),
    setAbout: jest.fn(async () => undefined),
    sendMessage: jest.fn(async (chatId: number, text: string) => {
      sent.push({ bot: username, chatId, text });
    }),
    sendPhoto: jest.fn(async (chatId: number, photo: string) => {
      sent.push({ bot: username, chatId, photo });
    }),
    sendChatAction: jest.fn(async () => undefined),
    download: jest.fn(async () => Buffer.from([0xff, 0xd8, 0xff, 0x00])),
  };
}

async function fixture(
  tokens = 'Andrea=tok-andrea, Blue=tok-blue, Nobody=tok-x',
) {
  const sent: Sent[] = [];
  const bots = {
    'tok-andrea': fakeBot('andrea_bot', 101, sent),
    'tok-blue': fakeBot('blue_bot', 102, sent),
    'tok-x': fakeBot('x_bot', 103, sent),
  };
  const rows = new Map<string, { userId: string }>();
  const link = (id: string, userId: string) => ({
    userId,
    platform: 'telegram' as const,
    platformId: id,
    companionId: null,
    timezone: 'America/Chicago',
    createdAt: null,
  });
  const links = {
    linkFor: jest.fn(async (_p: string, id: string) => {
      const row = rows.get(id);
      return row ? link(id, row.userId) : null;
    }),
    linksOf: jest.fn(async (userId: string) =>
      [...rows.entries()]
        .filter(([, r]) => r.userId === userId)
        .map(([id]) => link(id, userId)),
    ),
    link: jest.fn(async (userId: string, _p: string, id: string) => {
      const row = rows.get(id);
      if (row && row.userId !== userId) return 'taken' as const;
      rows.set(id, { userId });
      return 'linked' as const;
    }),
    unlink: jest.fn(async (_p: string, id: string) => rows.delete(id)),
  };
  const codes = {
    consume: jest.fn(async (_p: string, code: unknown) =>
      code === 'GOODCODE' ? 'user-1' : null,
    ),
  };
  const turns: {
    userId: string;
    companionId: string;
    content: string;
    client: { id: string; emit: (e: string, p?: unknown) => void };
    attachments?: unknown;
    options?: unknown;
  }[] = [];
  const chat = {
    handleMessage: jest.fn(
      async (
        userId: string,
        companionId: string,
        content: string,
        client: { id: string; emit: (e: string, p?: unknown) => void },
        attachments?: unknown,
        _tz?: string,
        _cmid?: string,
        options?: unknown,
      ) => {
        turns.push({
          userId,
          companionId,
          content,
          client,
          attachments,
          options,
        });
        client.emit('message:receipt', { seq: turns.length, state: 'sent' });
        client.emit('response:chunk', { content: `re: ${content}`, seq: 99 });
        client.emit('response:end', {});
      },
    ),
    handleDisconnect: jest.fn(async () => undefined),
  };
  const gateway = { sendToPair: jest.fn(), onPair: jest.fn() };
  const companions = {
    findAllPublic: jest.fn(async () => [
      {
        id: 'c-andrea',
        name: 'Andrea',
        description: 'A nurse who reads too much.',
      },
      { id: 'c-blue', name: 'Blue', description: 'Paints at night.' },
      { id: 'c-zed', name: 'Zed', description: 'Not on Telegram yet.' },
    ]),
  };
  const uploads = {
    saveBuffer: jest.fn(async () => ({
      url: 'https://cdn/uploads/2026/10/x.jpg',
      name: 'photo.jpg',
      size: 4,
      isImage: true,
      isVideo: false,
    })),
  };
  const channels = { register: jest.fn(), available: () => ['telegram'] };

  const service = new TelegramService(
    {
      get: (key: string) => (key === 'TELEGRAM_BOT_TOKENS' ? tokens : ''),
    } as never,
    links as never,
    codes as never,
    chat as never,
    gateway as never,
    companions as never,
    uploads as never,
    channels as never,
  );
  service.apiFor = (token) => bots[token as keyof typeof bots] as never;
  await service.onModuleInit();

  await new Promise((resolve) => setImmediate(resolve));
  return { service, bots, sent, rows, links, codes, chat, turns, channels };
}

describe('her own bot', () => {
  it('starts one bot per named companion, skipping a name that is nobody', async () => {
    const f = await fixture();
    expect(f.service.companionBots()).toEqual([
      {
        companionId: 'c-andrea',
        name: 'Andrea',
        username: 'andrea_bot',
        url: 'https://t.me/andrea_bot',
      },
      {
        companionId: 'c-blue',
        name: 'Blue',
        username: 'blue_bot',
        url: 'https://t.me/blue_bot',
      },
    ]);
    expect(f.bots['tok-x'].getMe).not.toHaveBeenCalled();
    expect(f.channels.register).toHaveBeenCalledTimes(1);
  });

  it('writes her Telegram name and bio to her profile', async () => {
    const f = await fixture();
    expect(f.bots['tok-blue'].setName).toHaveBeenCalledWith(
      TELEGRAM_PROFILES.Blue.name,
    );
    expect(f.bots['tok-blue'].setAbout).toHaveBeenCalledWith(
      TELEGRAM_PROFILES.Blue.bio,
    );
  });

  it('falls back to her app name and card for a companion with no profile', async () => {
    const f = await fixture('Zed=tok-andrea');
    expect(f.bots['tok-andrea'].setName).toHaveBeenCalledWith('Zed');
    expect(f.bots['tok-andrea'].setAbout).toHaveBeenCalledWith(
      'Not on Telegram yet.',
    );
  });

  it('leaves a profile alone that already says it', async () => {
    const sent: Sent[] = [];
    const set = fakeBot('blue_bot', 102, sent);
    set.profile.mockResolvedValue({
      name: TELEGRAM_PROFILES.Blue.name!,
      about: TELEGRAM_PROFILES.Blue.bio!,
    });
    const f = await fixture('Blue=tok-blue');
    f.service.apiFor = () => set as never;

    await f.service.onModuleInit();
    await new Promise((resolve) => setImmediate(resolve));
    expect(set.setName).not.toHaveBeenCalled();
    expect(set.setAbout).not.toHaveBeenCalled();
  });

  it('is off without TELEGRAM_BOT_TOKENS', async () => {
    const f = await fixture('');
    expect(f.service.companionBots()).toEqual([]);
    expect(f.channels.register).not.toHaveBeenCalled();
  });
});

describe('connecting', () => {
  it('links the person on a good code to any of her bots, and names the others', async () => {
    const f = await fixture();
    await f.service.handle('c-blue', {
      kind: 'start',
      chatId: 42,
      code: 'GOODCODE',
    });
    expect(f.rows.get('42')).toEqual({ userId: 'user-1' });
    expect(f.sent[0]).toMatchObject({ bot: 'blue_bot', chatId: 42 });
    expect(f.sent[0].text).toMatch(/^Connected\. This is Blue\./);
    expect(f.sent[0].text).toContain('@andrea_bot');
  });

  it('refuses a bad code, and stops answering a chat that keeps trying', async () => {
    const f = await fixture();
    for (let i = 0; i < 7; i++)
      await f.service.handle('c-andrea', {
        kind: 'start',
        chatId: 9,
        code: 'BADCODE1',
      });
    expect(f.rows.has('9')).toBe(false);
    expect(f.sent).toHaveLength(5);
    expect(f.sent[0].text).toMatch(/not connected to an account/);
  });

  it("refuses to move somebody else's Telegram account, and says so", async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-2' });
    await f.service.handle('c-andrea', {
      kind: 'start',
      chatId: 42,
      code: 'GOODCODE',
    });
    expect(f.rows.get('42')?.userId).toBe('user-2');
    expect(f.sent[0].text).toMatch(/already connected to a different account/);
  });

  it('says nothing when somebody connected opens her chat from her bio', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    await f.service.handle('c-andrea', {
      kind: 'start',
      chatId: 42,
      code: null,
    });
    expect(f.sent).toEqual([]);
  });

  it('tells a stranger once per bot, not on every message', async () => {
    const f = await fixture();
    await f.service.handle('c-andrea', {
      kind: 'start',
      chatId: 7,
      code: null,
    });
    await f.service.handle('c-andrea', {
      kind: 'text',
      chatId: 7,
      text: 'hello?',
    });
    await f.service.handle('c-andrea', { kind: 'unlink', chatId: 7 });
    expect(f.sent).toHaveLength(1);
    expect(f.chat.handleMessage).not.toHaveBeenCalled();
  });
});

describe('talking', () => {
  it('sends the words to the companion whose bot it is, through the real turn, one client per chat', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    await f.service.handle('c-andrea', {
      kind: 'text',
      chatId: 42,
      text: 'hi there',
    });
    await f.service.handle('c-andrea', {
      kind: 'text',
      chatId: 42,
      text: 'and again',
    });
    await f.service.handle('c-blue', {
      kind: 'text',
      chatId: 42,
      text: 'hello blue',
    });
    expect(f.turns.map((t) => t.companionId)).toEqual([
      'c-andrea',
      'c-andrea',
      'c-blue',
    ]);
    expect(f.turns[0]).toMatchObject({
      userId: 'user-1',
      content: 'hi there',
      options: { fromChannel: true },
    });

    expect(f.turns[0].client).toBe(f.turns[1].client);
    expect(f.turns[0].client.id).toBe('telegram:101:42');
    expect(f.turns[2].client.id).toBe('telegram:102:42');

    expect(f.sent).toEqual(
      expect.arrayContaining([
        { bot: 'andrea_bot', chatId: 42, text: 're: hi there' },
        { bot: 'blue_bot', chatId: 42, text: 're: hello blue' },
      ]),
    );
  });

  it('lets every chat go on unlink, whichever bot it was sent to', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    await f.service.handle('c-andrea', { kind: 'text', chatId: 42, text: 'a' });
    await f.service.handle('c-blue', { kind: 'text', chatId: 42, text: 'b' });
    await f.service.handle('c-blue', { kind: 'unlink', chatId: 42 });
    const released = f.chat.handleDisconnect.mock.calls.map(
      (c: unknown[]) => c[2],
    );
    expect(released).toEqual(
      expect.arrayContaining(['telegram:101:42', 'telegram:102:42']),
    );
    expect(f.rows.has('42')).toBe(false);
  });

  it('takes a picture in through the upload store and sends it with the caption', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    await f.service.handle('c-andrea', {
      kind: 'photo',
      chatId: 42,
      fileId: 'file-1',
      caption: 'my desk',
    });
    expect(f.bots['tok-andrea'].download).toHaveBeenCalledWith('file-1');
    expect(f.turns[0]).toMatchObject({
      companionId: 'c-andrea',
      content: 'my desk',
      attachments: [expect.objectContaining({ isImage: true })],
    });
  });

  it('tells them when a picture did not come through, and sends nothing on', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    f.bots['tok-andrea'].download.mockRejectedValueOnce(
      new Error('download: not a JPEG'),
    );
    await f.service.handle('c-andrea', {
      kind: 'photo',
      chatId: 42,
      fileId: 'file-1',
      caption: '',
    });
    expect(f.chat.handleMessage).not.toHaveBeenCalled();
    expect(f.sent[0].text).toMatch(/did not come through/);
  });
});

describe('her texting first', () => {
  it('goes through her own bot to their chat, and no other bot', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    await f.service.deliver('user-1', 'c-andrea', 'companion:activity', {
      state: 'composing',
    });
    await f.service.deliver('user-1', 'c-andrea', 'response:chunk', {
      content: 'thinking of you',
      seq: 5,
      attachments: [
        {
          url: 'https://cdn/generated/x.png',
          name: 'x.png',
          size: 1,
          isImage: true,
          isVideo: false,
        },
      ],
    });
    expect(f.bots['tok-andrea'].sendChatAction).toHaveBeenCalledWith(42);
    expect(f.bots['tok-andrea'].sendPhoto).toHaveBeenCalledWith(
      42,
      'https://cdn/generated/x.png',
      'thinking of you',
    );
    expect(f.bots['tok-blue'].sendPhoto).not.toHaveBeenCalled();
  });

  it('is dropped quietly when they have not opened her chat yet', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    f.bots['tok-blue'].sendMessage.mockRejectedValueOnce(
      new TelegramApiError(
        'sendMessage',
        403,
        "Forbidden: bot can't initiate conversation with a user",
      ),
    );
    await expect(
      f.service.deliver('user-1', 'c-blue', 'response:chunk', {
        content: 'hey you',
      }),
    ).resolves.toBeUndefined();
  });

  it('still throws anything else', async () => {
    const f = await fixture();
    f.rows.set('42', { userId: 'user-1' });
    f.bots['tok-blue'].sendMessage.mockRejectedValueOnce(
      new TelegramApiError('sendMessage', 500, 'Internal Server Error'),
    );
    await expect(
      f.service.deliver('user-1', 'c-blue', 'response:chunk', {
        content: 'hey you',
      }),
    ).rejects.toThrow(/500/);
  });

  it('goes nowhere for a companion with no bot, or a person not connected', async () => {
    const f = await fixture();
    await f.service.deliver('user-1', 'c-andrea', 'response:chunk', {
      content: 'hi',
    });
    f.rows.set('42', { userId: 'user-1' });
    await f.service.deliver('user-1', 'c-nobody', 'response:chunk', {
      content: 'hi',
    });
    expect(f.sent).toEqual([]);
  });
});

describe('the idle release', () => {
  it('is minutes, not seconds, so a conversation is one session', () => {
    expect(IDLE_RELEASE_MS).toBeGreaterThanOrEqual(2 * 60 * 1000);
  });
});

describe('a refused token, described', () => {
  it('names the bot it claims to be, never the secret', () => {
    const said = describeToken(
      '1234567890:AAHabcdefghijklmnopqrstuvwxyz012345',
    );
    expect(said).toContain('bot id 1234567890');
    expect(said).not.toContain('AAH');
  });

  it('says when it is not a token at all', () => {
    expect(describeToken('1234567890:AAH abc.')).toMatch(
      /does not look like a token/,
    );
  });
});
