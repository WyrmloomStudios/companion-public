import { normaliseCode } from '../link-codes';
import type { TelegramUpdate } from './telegram.api';

export type Inbound =
  | { kind: 'start'; chatId: number; code: string | null }
  | { kind: 'unlink'; chatId: number }
  | { kind: 'help'; chatId: number }
  | { kind: 'text'; chatId: number; text: string }
  | { kind: 'photo'; chatId: number; fileId: string; caption: string };

export function readUpdate(update: TelegramUpdate): Inbound | null {
  const message = update.message;
  if (!message || message.chat.type !== 'private') return null;
  if (message.from?.is_bot) return null;
  const chatId = message.chat.id;

  if (message.photo?.length) {
    const best = message.photo[message.photo.length - 1];
    return {
      kind: 'photo',
      chatId,
      fileId: best.file_id,
      caption: (message.caption ?? '').trim(),
    };
  }

  const text = (message.text ?? '').trim();
  if (!text) return null;

  const command = text.match(/^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i);
  if (command) {
    const name = command[1].toLowerCase();
    const arg = (command[2] ?? '').trim();
    switch (name) {
      case 'start':
        return { kind: 'start', chatId, code: normaliseCode(arg) };
      case 'unlink':
      case 'stop':
        return { kind: 'unlink', chatId };
      case 'help':
        return { kind: 'help', chatId };
      default:
        return { kind: 'help', chatId };
    }
  }

  return { kind: 'text', chatId, text };
}
