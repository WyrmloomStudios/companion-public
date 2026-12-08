import { MessageAttachment } from '../database/message.repository';
import { parseShareable, Shareable } from '../links/links';
import { Oembed } from '../links/oembed';

export const MOST_LINKS_PER_MESSAGE = 3;

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi;

const TRAILING_CHAR = /[.,;:!?)\]}>'"。、，！？」』）]/;

function withoutTrailing(url: string): string {
  let end = url.length;
  while (end > 0 && TRAILING_CHAR.test(url[end - 1])) {
    if (url[end - 1] === ')') {
      const kept = url.slice(0, end);
      const opens = (kept.match(/\(/g) ?? []).length;
      const closes = (kept.match(/\)/g) ?? []).length;
      if (opens >= closes) break;
    }
    end -= 1;
  }
  return url.slice(0, end);
}

export function linksIn(content: string): string[] {
  const out: string[] = [];
  for (const match of content.matchAll(URL_IN_TEXT)) {
    const url = withoutTrailing(match[0]);
    if (!out.includes(url)) out.push(url);
    if (out.length >= MOST_LINKS_PER_MESSAGE) break;
  }
  return out;
}

export type Lookup = (link: Shareable) => Promise<Oembed | null>;

export async function userLinkAttachments(
  content: string,
  lookup: Lookup,
): Promise<MessageAttachment[]> {
  const links = linksIn(content)
    .map((raw) => parseShareable(raw))
    .filter((link): link is Shareable => link !== null);
  const distinct = links.filter(
    (link, i) => links.findIndex((other) => other.url === link.url) === i,
  );

  return Promise.all(
    distinct.map(async (link) => {
      const named = await lookup(link).catch(() => null);
      return {
        kind: 'link' as const,
        url: link.url,
        name: named?.title ?? link.host,
        size: 0,
        isImage: false,
        isVideo: false,
        ...(named ? { title: named.title } : {}),
        ...(named?.thumbnail ? { thumbnail: named.thumbnail } : {}),
        provider: link.provider,
        ...(link.embedId ? { embedId: link.embedId } : {}),
      };
    }),
  );
}
