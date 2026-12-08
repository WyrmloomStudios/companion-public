import { readDiscordMessage } from './discord.message';

const dm = (over: Record<string, unknown> = {}) => ({
  id: '1',
  channel_id: 'c1',
  author: { id: 'u1', bot: false },
  content: '',
  attachments: [],
  ...over,
});

describe('reading a message from Discord', () => {
  it('reads a code on its own or after link, forgiving case', () => {
    expect(readDiscordMessage(dm({ content: 'abcd-efgh' }))).toEqual({
      kind: 'code',
      authorId: 'u1',
      channelId: 'c1',
      code: 'ABCDEFGH',
    });
    expect(readDiscordMessage(dm({ content: 'link ABCDEFGH' }))?.kind).toBe(
      'code',
    );
    expect(readDiscordMessage(dm({ content: '/start abcdefgh' }))?.kind).toBe(
      'code',
    );
  });

  it('reads unlink and help, and everything else as words for the companion', () => {
    expect(readDiscordMessage(dm({ content: 'unlink' }))?.kind).toBe('unlink');
    expect(readDiscordMessage(dm({ content: '/help' }))?.kind).toBe('help');
    expect(readDiscordMessage(dm({ content: '  hey you ' }))).toEqual({
      kind: 'message',
      authorId: 'u1',
      channelId: 'c1',
      text: 'hey you',
      pictures: [],
    });
  });

  it('keeps the pictures it can store, with the caption, and drops the rest', () => {
    const read = readDiscordMessage(
      dm({
        content: 'my desk',
        attachments: [
          { url: 'https://cdn/a.png', content_type: 'image/png', size: 10 },
          { url: 'https://cdn/b.svg', content_type: 'image/svg+xml', size: 5 },
          {
            url: 'https://cdn/c.pdf',
            content_type: 'application/pdf',
            size: 5,
          },
          { url: 'https://cdn/d.mp4', content_type: 'video/mp4', size: 5 },
        ],
      }),
    );
    expect(read).toEqual({
      kind: 'message',
      authorId: 'u1',
      channelId: 'c1',
      text: 'my desk',
      pictures: [
        { url: 'https://cdn/a.png', contentType: 'image/png', size: 10 },
      ],
    });

    expect(
      readDiscordMessage(
        dm({
          content: 'ABCDEFGH',
          attachments: [
            { url: 'https://cdn/a.jpg', content_type: 'image/jpeg' },
          ],
        }),
      )?.kind,
    ).toBe('message');
  });

  it('ignores servers, bots, empty messages and nonsense', () => {
    expect(
      readDiscordMessage(dm({ content: 'hi', guild_id: 'g1' })),
    ).toBeNull();
    expect(
      readDiscordMessage(dm({ content: 'hi', author: { id: 'b', bot: true } })),
    ).toBeNull();
    expect(readDiscordMessage(dm({ content: '   ' }))).toBeNull();
    expect(
      readDiscordMessage(dm({ author: undefined, content: 'x' })),
    ).toBeNull();
    expect(readDiscordMessage(null)).toBeNull();
  });
});
