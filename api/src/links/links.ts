export type LinkProvider = 'youtube' | 'soundcloud' | 'spotify' | 'other';

export interface Shareable {
  url: string;
  provider: LinkProvider;

  embedId: string | null;

  host: string;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
]);
const SOUNDCLOUD_HOSTS = new Set(['soundcloud.com', 'm.soundcloud.com']);
const SPOTIFY_HOSTS = new Set(['open.spotify.com']);

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const SPOTIFY_KINDS = new Set([
  'track',
  'album',
  'playlist',
  'episode',
  'show',
]);
const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;

const SOUNDCLOUD_NOT_CONTENT = new Set([
  'discover',
  'search',
  'you',
  'upload',
  'stream',
  'charts',
  'pages',
  'terms-of-use',
  'messages',
  'notifications',
  'settings',
]);

const SOUNDCLOUD_SECTIONS = new Set([
  'sets',
  'likes',
  'tracks',
  'albums',
  'reposts',
  'followers',
  'following',
  'comments',
  'popular-tracks',
]);

const TRACKING = /^(utm_|fbclid$|gclid$|si$|feature$|ref$|ref_src$)/i;

export function parseShareable(raw: string): Shareable | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;

  const host = url.hostname.toLowerCase();

  if (YOUTUBE_HOSTS.has(host)) {
    const id = youtubeId(url);
    return id
      ? {
          url: `https://www.youtube.com/watch?v=${id}`,
          provider: 'youtube',
          embedId: id,
          host: 'youtube.com',
        }
      : card(url, host);
  }

  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    return YOUTUBE_ID.test(id)
      ? {
          url: `https://www.youtube.com/watch?v=${id}`,
          provider: 'youtube',
          embedId: id,
          host: 'youtube.com',
        }
      : card(url, host);
  }

  if (SOUNDCLOUD_HOSTS.has(host)) {
    const parts = url.pathname.split('/').filter(Boolean);

    const shaped =
      (parts.length === 2 && !SOUNDCLOUD_SECTIONS.has(parts[1])) ||
      (parts.length === 3 && parts[1] === 'sets');
    const content =
      shaped &&
      !SOUNDCLOUD_NOT_CONTENT.has(parts[0]) &&
      parts.every((p) => /^[A-Za-z0-9_.-]+$/.test(p));
    if (!content) return card(url, host);
    const page = `https://soundcloud.com/${parts.join('/')}`;
    return {
      url: page,
      provider: 'soundcloud',
      embedId: page,
      host: 'soundcloud.com',
    };
  }

  if (SPOTIFY_HOSTS.has(host)) {
    const parts = url.pathname.split('/').filter(Boolean);

    const at = parts.findIndex((p) => SPOTIFY_KINDS.has(p));
    const kind = at >= 0 ? parts[at] : null;
    const id = at >= 0 ? parts[at + 1] : undefined;
    if (!kind || !id || !SPOTIFY_ID.test(id)) return card(url, host);
    return {
      url: `https://open.spotify.com/${kind}/${id}`,
      provider: 'spotify',
      embedId: `${kind}/${id}`,
      host: 'open.spotify.com',
    };
  }

  return card(url, host);
}

function card(url: URL, host: string): Shareable {
  const clean = new URL(url.toString());
  for (const key of [...clean.searchParams.keys()])
    if (TRACKING.test(key)) clean.searchParams.delete(key);
  clean.hash = '';
  return {
    url: clean.toString(),
    provider: 'other',
    embedId: null,
    host: host.replace(/^www\./, ''),
  };
}

function youtubeId(url: URL): string | null {
  const v = url.searchParams.get('v');
  if (v && YOUTUBE_ID.test(v)) return v;
  const parts = url.pathname.split('/').filter(Boolean);

  if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(parts[0]))
    return YOUTUBE_ID.test(parts[1]) ? parts[1] : null;
  return null;
}
