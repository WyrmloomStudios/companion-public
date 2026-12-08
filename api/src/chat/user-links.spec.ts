import { linksIn, userLinkAttachments } from './user-links';

describe('finding the links in what they wrote', () => {
  it('reads each distinct URL, in order, without the sentence punctuation', () => {
    expect(
      linksIn(
        'listen to this https://youtu.be/dQw4w9WgXcQ. and this one, https://soundcloud.com/a/b! (https://youtu.be/dQw4w9WgXcQ)',
      ),
    ).toEqual(['https://youtu.be/dQw4w9WgXcQ', 'https://soundcloud.com/a/b']);
  });

  it('keeps a bracket that belongs to the address, whatever follows it', () => {
    const song = 'https://en.wikipedia.org/wiki/Weightless_(song)';
    expect(linksIn(`see ${song} ok`)).toEqual([song]);
    expect(linksIn(`(see ${song})`)).toEqual([song]);
    expect(linksIn(`read ${song}.`)).toEqual([song]);
    expect(linksIn(`(read ${song})!`)).toEqual([song]);
    expect(linksIn(`${song}))`)).toEqual([song]);
  });

  it('drops sentence punctuation in other scripts too', () => {
    expect(linksIn('見て https://youtu.be/dQw4w9WgXcQ。')).toEqual([
      'https://youtu.be/dQw4w9WgXcQ',
    ]);
    expect(linksIn('「https://youtu.be/dQw4w9WgXcQ」')).toEqual([
      'https://youtu.be/dQw4w9WgXcQ',
    ]);
  });

  it('stops at three; more is a list', () => {
    const many = Array.from(
      { length: 5 },
      (_, i) => `https://example.com/${i}`,
    ).join(' ');
    expect(linksIn(many)).toHaveLength(3);
  });

  it('finds nothing in text without a URL, or with a scheme it does not know', () => {
    expect(linksIn('no links here, example.com is not one')).toEqual([]);
    expect(linksIn('ftp://files.example.com/x')).toEqual([]);
  });
});

describe('what the links become', () => {
  it('is a playable attachment with the title the site gave', async () => {
    const attachments = await userLinkAttachments(
      'this https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=4s',
      async () => ({
        title: 'Never Gonna Give You Up (Rick Astley)',
        thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      }),
    );
    expect(attachments).toEqual([
      {
        kind: 'link',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        name: 'Never Gonna Give You Up (Rick Astley)',
        size: 0,
        isImage: false,
        isVideo: false,
        title: 'Never Gonna Give You Up (Rick Astley)',
        thumbnail: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        provider: 'youtube',
        embedId: 'dQw4w9WgXcQ',
      },
    ]);
  });

  it('is a card named by its host when nothing answers, with no title to mislead the note', async () => {
    const attachments = await userLinkAttachments(
      'https://www.theguardian.com/music/2026/oct/09/some-piece?utm_source=x',
      async () => null,
    );
    expect(attachments).toEqual([
      {
        kind: 'link',
        url: 'https://www.theguardian.com/music/2026/oct/09/some-piece',
        name: 'theguardian.com',
        size: 0,
        isImage: false,
        isVideo: false,
        provider: 'other',
      },
    ]);
  });

  it('merges two spellings of the same video into one attachment', async () => {
    const attachments = await userLinkAttachments(
      'https://youtu.be/dQw4w9WgXcQ https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      async () => null,
    );
    expect(attachments).toHaveLength(1);
  });

  it('survives a lookup that throws', async () => {
    const attachments = await userLinkAttachments(
      'https://youtu.be/dQw4w9WgXcQ',
      async () => {
        throw new Error('down');
      },
    );
    expect(attachments[0]).toMatchObject({ name: 'youtube.com' });
  });
});
