const BASE = 'https://discord.com/api/v10';

export const DISCORD_TEXT_LIMIT = 2000;

export class DiscordApiError extends Error {
  constructor(
    readonly route: string,
    readonly status: number,
    readonly detail: string,
  ) {
    super(`${route}: ${status} ${detail}`);
    this.name = 'DiscordApiError';
  }
}

export interface DiscordUser {
  id: string;
  username: string;
  bot?: boolean;
}

export class DiscordApi {
  constructor(private readonly token: string) {}

  private async call<T>(
    method: string,
    route: string,
    body?: unknown,
    retried = false,
  ): Promise<T> {
    const res = await fetch(`${BASE}${route}`, {
      method,
      headers: {
        authorization: `Bot ${this.token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && !retried) {
      const json = (await res.json().catch(() => ({}))) as {
        retry_after?: number;
      };
      const wait = Math.min(json.retry_after ?? 1, 30) * 1000;
      await new Promise((resolve) => setTimeout(resolve, wait));
      return this.call<T>(method, route, body, true);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new DiscordApiError(route, res.status, detail.slice(0, 200));
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  me(): Promise<DiscordUser> {
    return this.call<DiscordUser>('GET', '/users/@me');
  }

  async dmChannel(userId: string): Promise<string> {
    const channel = await this.call<{ id: string }>(
      'POST',
      '/users/@me/channels',
      { recipient_id: userId },
    );
    return channel.id;
  }

  async sendText(channelId: string, content: string): Promise<void> {
    await this.call('POST', `/channels/${channelId}/messages`, {
      content,

      flags: 0,
      allowed_mentions: { parse: [] },
    });
  }

  async sendPhoto(
    channelId: string,
    url: string,
    caption: string,
  ): Promise<void> {
    await this.call('POST', `/channels/${channelId}/messages`, {
      ...(caption ? { content: caption } : {}),
      embeds: [{ image: { url } }],
      allowed_mentions: { parse: [] },
    });
  }

  async typing(channelId: string): Promise<void> {
    await this.call('POST', `/channels/${channelId}/typing`);
  }

  async download(url: string, maxBytes: number): Promise<Buffer> {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`download: ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error('download: too large');
    return bytes;
  }
}
