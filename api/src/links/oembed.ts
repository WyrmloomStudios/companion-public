import { Shareable } from './links';

export interface Oembed {
  title: string;
  thumbnail: string | null;
}

export const OEMBED_TIMEOUT_MS = 2000;

const MOST_TITLE_CHARS = 200;

const ENDPOINTS: Record<Exclude<Shareable['provider'], 'other'>, string> = {
  youtube: 'https://www.youtube.com/oembed',
  soundcloud: 'https://soundcloud.com/oembed',
  spotify: 'https://open.spotify.com/oembed',
};

export type Fetch = (
  url: string,
  init: { signal: AbortSignal },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export async function oembedFor(
  link: Shareable,
  fetchImpl: Fetch = fetch,
  timeoutMs = OEMBED_TIMEOUT_MS,
): Promise<Oembed | null> {
  if (link.provider === 'other') return null;
  const endpoint = new URL(ENDPOINTS[link.provider]);
  endpoint.searchParams.set('url', link.url);
  endpoint.searchParams.set('format', 'json');

  try {
    const response = await fetchImpl(endpoint.toString(), {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return readOembed(await response.json(), link);
  } catch {
    return null;
  }
}

export function readOembed(body: unknown, link: Shareable): Oembed | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  const title =
    typeof record.title === 'string'
      ? record.title.replace(/\s+/g, ' ').trim().slice(0, MOST_TITLE_CHARS)
      : '';
  if (!title) return null;

  const author =
    typeof record.author_name === 'string'
      ? record.author_name.replace(/\s+/g, ' ').trim()
      : '';
  const named =
    author &&
    !title.toLowerCase().includes(author.toLowerCase()) &&
    link.provider !== 'spotify'
      ? `${title} (${author})`.slice(0, MOST_TITLE_CHARS)
      : title;

  const thumbnail =
    typeof record.thumbnail_url === 'string' &&
    /^https:\/\//i.test(record.thumbnail_url)
      ? record.thumbnail_url
      : null;

  return { title: named, thumbnail };
}
