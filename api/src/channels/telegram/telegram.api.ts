import { Injectable } from '@nestjs/common';

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
}

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly status: number,
    readonly description: string,
  ) {
    super(`${method}: ${status} ${description}`);
    this.name = 'TelegramApiError';
  }
}

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

@Injectable()
export class TelegramApi {
  private token = '';

  configure(token: string): void {
    this.token = token;
  }

  get configured(): boolean {
    return this.token.length > 0;
  }

  private url(method: string): string {
    return `https://api.telegram.org/bot${this.token}/${method}`;
  }

  private async call<T>(
    method: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
    retried = false,
  ): Promise<T> {
    const res = await fetch(this.url(method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: T;
      description?: string;
      parameters?: { retry_after?: number };
    };
    if (res.status === 429 && !retried) {
      const wait = Math.min(json.parameters?.retry_after ?? 1, 30) * 1000;
      await new Promise((resolve) => setTimeout(resolve, wait));
      return this.call<T>(method, body, signal, true);
    }
    if (!res.ok || !json.ok) {
      throw new TelegramApiError(
        method,
        res.status,
        json.description ?? res.statusText,
      );
    }
    return json.result as T;
  }

  getMe(signal?: AbortSignal): Promise<TelegramUser> {
    return this.call<TelegramUser>('getMe', {}, signal);
  }

  async profile(): Promise<{ name: string; about: string }> {
    const [name, about] = await Promise.all([
      this.call<{ name?: string }>('getMyName', {}),
      this.call<{ short_description?: string }>('getMyShortDescription', {}),
    ]);
    return { name: name.name ?? '', about: about.short_description ?? '' };
  }

  async setName(name: string): Promise<void> {
    await this.call('setMyName', { name });
  }

  async setAbout(about: string): Promise<void> {
    await this.call('setMyShortDescription', {
      short_description: about,
    });
  }

  getUpdates(
    offset: number | undefined,
    timeoutSeconds: number,
    signal?: AbortSignal,
  ): Promise<TelegramUpdate[]> {
    return this.call<TelegramUpdate[]>(
      'getUpdates',
      {
        ...(offset !== undefined ? { offset } : {}),
        timeout: timeoutSeconds,
        allowed_updates: ['message'],
      },
      signal,
    );
  }

  async sendMessage(chatId: number | string, text: string): Promise<void> {
    await this.call('sendMessage', { chat_id: chatId, text });
  }

  async sendPhoto(
    chatId: number | string,
    photoUrl: string,
    caption?: string,
  ): Promise<void> {
    await this.call('sendPhoto', {
      chat_id: chatId,
      photo: photoUrl,
      ...(caption ? { caption: caption.slice(0, 1024) } : {}),
    });
  }

  async sendChatAction(chatId: number | string): Promise<void> {
    await this.call('sendChatAction', { chat_id: chatId, action: 'typing' });
  }

  async download(fileId: string): Promise<Buffer> {
    const file = await this.call<{ file_path?: string; file_size?: number }>(
      'getFile',
      { file_id: fileId },
    );
    if (!file.file_path) throw new Error('getFile: no file_path');
    if (file.file_size && file.file_size > MAX_FILE_BYTES)
      throw new Error('getFile: file too large');
    const res = await fetch(
      `https://api.telegram.org/file/bot${this.token}/${file.file_path}`,
      { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) },
    );
    if (!res.ok) throw new Error(`download: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_FILE_BYTES) throw new Error('download: too large');
    if (!isJpeg(bytes)) throw new Error('download: not a JPEG');
    return bytes;
  }
}

export const DOWNLOAD_TIMEOUT_MS = 30_000;

export function isJpeg(bytes: Buffer): boolean {
  return (
    bytes.length > 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}
