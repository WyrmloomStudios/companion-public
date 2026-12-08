import { parseShareable } from './links';

describe('what a link is, and what the client may embed', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=43s', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RD', 'dQw4w9WgXcQ'],
  ])('reads a YouTube video from %s', (url, id) => {
    expect(parseShareable(url)).toEqual({
      url: `https://www.youtube.com/watch?v=${id}`,
      provider: 'youtube',
      embedId: id,
      host: 'youtube.com',
    });
  });

  it('treats a YouTube page that is not a video as a card', () => {
    expect(parseShareable('https://www.youtube.com/@someone')).toMatchObject({
      provider: 'other',
      embedId: null,
      host: 'youtube.com',
    });
  });

  it('reads a SoundCloud track or set, by its page', () => {
    expect(
      parseShareable('https://soundcloud.com/some-artist/some-track?in=x'),
    ).toEqual({
      url: 'https://soundcloud.com/some-artist/some-track',
      provider: 'soundcloud',
      embedId: 'https://soundcloud.com/some-artist/some-track',
      host: 'soundcloud.com',
    });
    expect(parseShareable('https://soundcloud.com/discover')).toMatchObject({
      provider: 'other',
    });
    expect(parseShareable('https://soundcloud.com/some-artist')).toMatchObject({
      provider: 'other',
    });
  });

  it('reads Spotify, with or without a locale in the path', () => {
    const id = '4uLU6hMCjMI75M1A2tKUQC';
    for (const url of [
      `https://open.spotify.com/track/${id}?si=xyz`,
      `https://open.spotify.com/intl-de/track/${id}`,
    ])
      expect(parseShareable(url)).toEqual({
        url: `https://open.spotify.com/track/${id}`,
        provider: 'spotify',
        embedId: `track/${id}`,
        host: 'open.spotify.com',
      });
    expect(
      parseShareable('https://open.spotify.com/user/somebody'),
    ).toMatchObject({ provider: 'other' });
  });

  it('makes a card of anything else, without its tracking', () => {
    expect(
      parseShareable(
        'https://www.theguardian.com/some/article?utm_source=x&fbclid=y&page=2#top',
      ),
    ).toEqual({
      url: 'https://www.theguardian.com/some/article?page=2',
      provider: 'other',
      embedId: null,
      host: 'theguardian.com',
    });
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'ftp://example.com/x',
    'https://user:pass@example.com/',
    'not a url',
  ])('refuses %s', (url) => {
    expect(parseShareable(url)).toBeNull();
  });
});

describe('SoundCloud pages that are not a track', () => {
  it.each([
    'https://soundcloud.com/some-artist/sets',
    'https://soundcloud.com/some-artist/likes',
    'https://soundcloud.com/some-artist/tracks',
    'https://soundcloud.com/some-artist/some-track/comments',
  ])('makes a card of %s', (url) => {
    expect(parseShareable(url)).toMatchObject({ provider: 'other' });
  });

  it('plays a set by its page', () => {
    expect(
      parseShareable('https://soundcloud.com/some-artist/sets/late-nights'),
    ).toMatchObject({
      provider: 'soundcloud',
      embedId: 'https://soundcloud.com/some-artist/sets/late-nights',
    });
  });
});
