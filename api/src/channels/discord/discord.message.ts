import { allowedType } from '../../dev-upload/dev-upload.service';
import { normaliseCode } from '../link-codes';

export type DiscordInbound =
  | { kind: 'code'; authorId: string; channelId: string; code: string }
  | { kind: 'unlink'; authorId: string; channelId: string }
  | { kind: 'help'; authorId: string; channelId: string }
  | {
      kind: 'message';
      authorId: string;
      channelId: string;
      text: string;
      pictures: { url: string; contentType: string; size: number }[];
    };

interface Message {
  id?: string;
  channel_id?: string;
  guild_id?: string;
  author?: { id?: string; bot?: boolean };
  content?: string;
  attachments?: {
    url?: string;
    content_type?: string;
    size?: number;
    filename?: string;
  }[];
}

export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;

export function readDiscordMessage(data: unknown): DiscordInbound | null {
  const message = (data ?? {}) as Message;
  if (message.guild_id) return null;
  if (!message.author?.id || message.author.bot) return null;
  if (!message.channel_id) return null;
  const authorId = message.author.id;
  const channelId = message.channel_id;

  const text = (message.content ?? '').trim();
  const pictures = (message.attachments ?? []).flatMap((a) => {
    const contentType = allowedType(a.content_type);
    if (!a.url || !contentType || !contentType.startsWith('image/')) return [];
    return [{ url: a.url, contentType, size: a.size ?? 0 }];
  });

  if (!pictures.length) {
    if (!text) return null;
    const word = text.toLowerCase();
    if (word === 'unlink' || word === '/unlink' || word === 'disconnect')
      return { kind: 'unlink', authorId, channelId };
    if (word === 'help' || word === '/help')
      return { kind: 'help', authorId, channelId };
    const code = normaliseCode(text.replace(/^(\/?link|\/start)\s+/i, ''));
    if (code) return { kind: 'code', authorId, channelId, code };
  }

  return { kind: 'message', authorId, channelId, text, pictures };
}
