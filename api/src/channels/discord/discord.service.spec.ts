jest.mock('../../cdb', () => ({ __esModule: true, default: {} }));

import { DiscordService, parseBotTokens } from './discord.service';

describe('the bot tokens setting', () => {
  it('is name=token pairs, by comma or line, names lowered', () => {
    expect(
      parseBotTokens('Andrea=tok1, Blue = tok2\nSap=tok3\n\n=x,bad'),
    ).toEqual(
      new Map([
        ['andrea', 'tok1'],
        ['blue', 'tok2'],
        ['sap', 'tok3'],
      ]),
    );
    expect(parseBotTokens(undefined).size).toBe(0);
  });

  it('drops quotes pasted with the value, around a pair or either half', () => {
    expect(
      parseBotTokens('"Brielle=123:abc", Dani="456:def"\n\'Sap\'=789:ghi'),
    ).toEqual(
      new Map([
        ['brielle', '123:abc'],
        ['dani', '456:def'],
        ['sap', '789:ghi'],
      ]),
    );
  });
});

function fixture() {
  const sent: { channelId: string; text?: string; photo?: string }[] = [];
  const api = {
    me: jest.fn(async () => ({ id: 'bot-andrea', username: 'andrea' })),
    dmChannel: jest.fn(async (userId: string) => `dm-${userId}`),
    sendText: jest.fn(async (channelId: string, text: string) => {
      sent.push({ channelId, text });
    }),
    sendPhoto: jest.fn(async (channelId: string, photo: string) => {
      sent.push({ channelId, photo });
    }),
    typing: jest.fn(async () => undefined),
    download: jest.fn(async () => Buffer.from([1, 2, 3])),
  };
  const rows = new Map<string, { userId: string }>();
  const links = {
    linkFor: jest.fn(async (_p: string, id: string) => {
      const row = rows.get(id);
      return row
        ? {
            userId: row.userId,
            platform: 'discord' as const,
            platformId: id,
            companionId: null,
            timezone: 'America/Chicago',
            createdAt: null,
          }
        : null;
    }),
    linksOf: jest.fn(async (userId: string) =>
      [...rows.entries()]
        .filter(([, r]) => r.userId === userId)
        .map(([id]) => ({
          userId,
          platform: 'discord' as const,
          platformId: id,
          companionId: null,
          timezone: 'UTC',
          createdAt: null,
        })),
    ),
    link: jest.fn(async (userId: string, _p: string, id: string) => {
      const row = rows.get(id);
      if (row && row.userId !== userId) return 'taken' as const;
      rows.set(id, { userId });
      return 'linked' as const;
    }),
    unlink: jest.fn(async (_p: string, id: string) => rows.delete(id)),
    usersOn: jest.fn(async () => [
      ...new Set([...rows.values()].map((r) => r.userId)),
    ]),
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
  }[] = [];
  const chat = {
    handleMessage: jest.fn(
      async (
        userId: string,
        companionId: string,
        content: string,
        client: { id: string; emit: (e: string, p?: unknown) => void },
        attachments?: unknown,
      ) => {
        turns.push({ userId, companionId, content, client, attachments });
        client.emit('message:receipt', { seq: turns.length, state: 'sent' });
        client.emit('response:chunk', { content: `re: ${content}`, seq: 99 });
        client.emit('response:end', {});
      },
    ),
    handleDisconnect: jest.fn(async () => undefined),
  };
  const gateway = { sendToPair: jest.fn(), onPair: jest.fn() };
  const uploads = {
    saveBuffer: jest.fn(async () => ({
      url: 'https://cdn/uploads/2026/10/x.png',
      name: 'photo.png',
      size: 3,
      isImage: true,
      isVideo: false,
    })),
  };
  const day = { resting: false, activity: null as string | null, known: true };
  const schedule = {
    restingNow: jest.fn(async () => ({
      localHour: 9,
      resting: day.resting,
      unknown: !day.known,
    })),
    getScheduleState: jest.fn(async () => ({
      current: day.activity ? { activity: day.activity } : null,
      next: null,
      minutesUntilNext: null,
      isFreeTime: !day.activity,
    })),
  };
  const service = new DiscordService(
    { get: () => 'Andrea=tok' } as never,
    links as never,
    codes as never,
    chat as never,
    gateway as never,
    { findAllPublic: async () => [] } as never,
    uploads as never,
    { register: jest.fn(), available: () => ['discord'] } as never,
    schedule as never,
  );

  const bot = {
    companionId: 'c-andrea',
    name: 'Andrea',
    id: 'bot-andrea',
    username: 'andrea',
    inviteUrl:
      'https://discord.com/oauth2/authorize?client_id=bot-andrea&scope=bot&permissions=0',
    api,
    dms: new Map<string, string>(),
    gateway: { start: jest.fn(), stop: jest.fn(), setPresence: jest.fn() },
  };
  (service as unknown as { bots: Map<string, unknown> }).bots.set(
    'c-andrea',
    bot,
  );
  return { service, bot, api, sent, rows, chat, turns, gateway, uploads, day };
}

describe('a companion as her own Discord bot', () => {
  it('connects an account on a good code and refuses a bad one', async () => {
    const f = fixture();
    await f.service.handle(f.bot as never, {
      kind: 'code',
      authorId: 'u1',
      channelId: 'dm1',
      code: 'GOODCODE',
    });
    expect(f.rows.get('u1')).toEqual({ userId: 'user-1' });
    expect(f.sent[0].text).toMatch(/^Connected\. This is Andrea/);
    await f.service.handle(f.bot as never, {
      kind: 'code',
      authorId: 'u2',
      channelId: 'dm2',
      code: 'BADCODE1',
    });
    expect(f.rows.has('u2')).toBe(false);
    expect(f.sent[1].text).toMatch(/not connected yet/);
  });

  it('is her: words go to her through the real turn, with one client per DM', async () => {
    const f = fixture();
    f.rows.set('u1', { userId: 'user-1' });
    const message = {
      kind: 'message' as const,
      authorId: 'u1',
      channelId: 'dm1',
      text: 'hi',
      pictures: [],
    };
    await f.service.handle(f.bot as never, message);
    await f.service.handle(f.bot as never, { ...message, text: 'again' });
    expect(f.turns).toHaveLength(2);
    expect(f.turns[0]).toMatchObject({
      userId: 'user-1',
      companionId: 'c-andrea',
      content: 'hi',
    });
    expect(f.turns[0].client).toBe(f.turns[1].client);
    expect(f.turns[0].client.id).toBe('discord:bot-andrea:u1');
    expect(f.sent.map((s) => s.text)).toEqual(['re: hi', 're: again']);
    expect(f.gateway.sendToPair.mock.calls.map((c) => c[2])).toContain(
      'message:elsewhere',
    );
  });

  it('tells a stranger once, and nothing goes to her', async () => {
    const f = fixture();
    const message = {
      kind: 'message' as const,
      authorId: 'u9',
      channelId: 'dm9',
      text: 'hello?',
      pictures: [],
    };
    await f.service.handle(f.bot as never, message);
    await f.service.handle(f.bot as never, message);
    expect(f.sent).toHaveLength(1);
    expect(f.chat.handleMessage).not.toHaveBeenCalled();
  });

  it('copies a picture they sent into the store before the link expires, and sends it on', async () => {
    const f = fixture();
    f.rows.set('u1', { userId: 'user-1' });
    await f.service.handle(f.bot as never, {
      kind: 'message',
      authorId: 'u1',
      channelId: 'dm1',
      text: 'look',
      pictures: [
        {
          url: 'https://cdn.discordapp.com/x.png',
          contentType: 'image/png',
          size: 3,
        },
      ],
    });
    expect(f.api.download).toHaveBeenCalledWith(
      'https://cdn.discordapp.com/x.png',
      expect.any(Number),
    );
    expect(f.uploads.saveBuffer).toHaveBeenCalledWith(
      expect.any(Buffer),
      'image/png',
      'photo.png',
    );
    expect(f.turns[0]).toMatchObject({
      content: 'look',
      attachments: [expect.objectContaining({ isImage: true })],
    });
  });

  it('texts them first in her own DM, opening it if need be', async () => {
    const f = fixture();
    f.rows.set('u1', { userId: 'user-1' });
    await f.service.deliver('user-1', 'c-andrea', 'companion:activity', {
      state: 'composing',
    });
    await f.service.deliver('user-1', 'c-andrea', 'response:chunk', {
      content: 'thinking of you',
      seq: 5,
    });
    expect(f.api.dmChannel).toHaveBeenCalledWith('u1');
    expect(f.api.typing).toHaveBeenCalledWith('dm-u1');
    expect(f.sent).toEqual([{ channelId: 'dm-u1', text: 'thinking of you' }]);

    await f.service.deliver('user-1', 'c-blue', 'response:chunk', {
      content: 'x',
    });
    expect(f.sent).toHaveLength(1);
  });

  it('appears the way her day is: away asleep, saying the block in one, online otherwise', async () => {
    const f = fixture();

    await f.service.refreshPresence();
    expect(f.bot.gateway.setPresence).toHaveBeenLastCalledWith({
      status: 'online',
    });
    f.rows.set('u1', { userId: 'user-1' });
    f.day.resting = true;
    await f.service.refreshPresence();
    expect(f.bot.gateway.setPresence).toHaveBeenLastCalledWith({
      status: 'idle',
    });
    f.day.resting = false;
    f.day.activity = 'at the gym';
    await f.service.refreshPresence();
    expect(f.bot.gateway.setPresence).toHaveBeenLastCalledWith({
      status: 'online',
      activity: 'at the gym',
    });

    f.day.known = false;
    f.day.activity = null;
    await f.service.refreshPresence();
    expect(f.bot.gateway.setPresence).toHaveBeenLastCalledWith({
      status: 'online',
    });
  });

  it('lists her for the settings page with an invite to a server', () => {
    const f = fixture();
    expect(f.service.companionBots()).toEqual([
      expect.objectContaining({
        companionId: 'c-andrea',
        name: 'Andrea',
        inviteUrl: expect.stringContaining('client_id=bot-andrea'),
      }),
    ]);
  });
});
