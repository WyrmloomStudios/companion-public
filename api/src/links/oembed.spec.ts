import { parseShareable } from './links';
import { Fetch, oembedFor, readOembed } from './oembed';

const youtube = parseShareable('https://youtu.be/dQw4w9WgXcQ')!;
const soundcloud = parseShareable('https://soundcloud.com/artist/track')!;
const spotify = parseShareable(
  'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
)!;
const card = parseShareable('https://example.com/a/page')!;

function answering(body: unknown, ok = true): Fetch & { calls: string[] } {
  const calls: string[] = [];
  const impl: Fetch = async (url) => {
    calls.push(url);
    return { ok, json: async () => body };
  };
  return Object.assign(impl, { calls });
}

describe('asking the site what a link is called', () => {
  it('calls the provider endpoint with the canonical URL, never the pasted one', async () => {
    const fetchImpl = answering({ title: 'Never Gonna Give You Up' });
    await oembedFor(youtube, fetchImpl);
    expect(fetchImpl.calls).toEqual([
      'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&format=json',
    ]);
  });

  it.each([
    [soundcloud, 'https://soundcloud.com/oembed?'],
    [spotify, 'https://open.spotify.com/oembed?'],
  ])('knows where %s is asked', async (link, prefix) => {
    const fetchImpl = answering({ title: 't' });
    await oembedFor(link, fetchImpl);
    expect(fetchImpl.calls[0].startsWith(prefix)).toBe(true);
  });

  it('never fetches for a card', async () => {
    const fetchImpl = answering({ title: 'nope' });
    expect(await oembedFor(card, fetchImpl)).toBeNull();
    expect(fetchImpl.calls).toEqual([]);
  });

  it('is null when the site says no, or throws, or is slow', async () => {
    expect(
      await oembedFor(youtube, answering({ title: 't' }, false)),
    ).toBeNull();
    const throwing: Fetch = async () => {
      throw new Error('down');
    };
    expect(await oembedFor(youtube, throwing)).toBeNull();
    const slow: Fetch = (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    expect(await oembedFor(youtube, slow, 10)).toBeNull();
  });
});

describe('reading the answer', () => {
  it('names the uploader when the title does not', () => {
    expect(
      readOembed(
        {
          title: 'Weightless',
          author_name: 'Marconi Union',
          thumbnail_url: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
        },
        youtube,
      ),
    ).toEqual({
      title: 'Weightless (Marconi Union)',
      thumbnail: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
    });
    expect(
      readOembed(
        { title: 'Marconi Union - Weightless', author_name: 'Marconi Union' },
        youtube,
      ),
    ).toMatchObject({ title: 'Marconi Union - Weightless' });
  });

  it('leaves a Spotify title alone, since theirs already carries the artist', () => {
    expect(
      readOembed({ title: 'Weightless', author_name: 'Spotify' }, spotify),
    ).toMatchObject({ title: 'Weightless' });
  });

  it('bounds the title and refuses a thumbnail that is not https', () => {
    const long = 'a'.repeat(400);
    const read = readOembed(
      { title: long, thumbnail_url: 'http://plain.example/x.jpg' },
      youtube,
    );
    expect(read?.title).toHaveLength(200);
    expect(read?.thumbnail).toBeNull();
  });

  it('is null without a title, or for anything that is not an object', () => {
    expect(
      readOembed({ thumbnail_url: 'https://x/y.jpg' }, youtube),
    ).toBeNull();
    expect(readOembed({ title: '   ' }, youtube)).toBeNull();
    expect(readOembed('nope', youtube)).toBeNull();
    expect(readOembed(null, youtube)).toBeNull();
  });
});
