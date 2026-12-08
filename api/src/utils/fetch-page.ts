import { Logger } from '@nestjs/common';

const logger = new Logger('FetchPage');

export async function fetchPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      logger.warn(`fetchPage: ${res.status} for ${url}`);
      return null;
    }

    const html = await res.text();
    return stripHtml(html);
  } catch (err) {
    logger.warn(
      `fetchPage: failed for ${url} — ${err instanceof Error ? err.message : String(err)}`,
    );
    return null;
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
