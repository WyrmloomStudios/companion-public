import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ChatGateway } from '../../chat.gateway';
import { ChatHandlerService } from '../../chat/chat.service';
import { CompanionsService } from '../../companions/companions.service';
import {
  TELEGRAM_BIO_LIMIT,
  TELEGRAM_NAME_LIMIT,
  TelegramProfile,
  telegramProfileFor,
} from '../../companions/telegram-bios';
import { MessageAttachment } from '../../database/message.repository';
import { DevUploadService } from '../../dev-upload/dev-upload.service';
import { ChannelLinksRepository } from '../channel-links.repository';
import { Channel, ChannelsService } from '../channels.service';
import { parseBotTokens } from '../bot-tokens';
import { Outbound } from '../channel-client';
import { ChannelConversations } from '../conversations';
import { LinkCodesService } from '../link-codes.service';
import { splitText } from '../text';
import { TelegramApi, TelegramApiError, TelegramUpdate } from './telegram.api';
import { Inbound, readUpdate } from './telegram.update';

export { IDLE_RELEASE_MS } from '../conversations';

const POLL_SECONDS = 30;

const POLL_RETRY_MS = 5_000;

const UNKNOWN_REPLY_MS = 10 * 60 * 1000;

const START_FAILURES = 5;
const START_WINDOW_MS = 15 * 60 * 1000;

export interface TelegramBot {
  companionId: string;
  name: string;
  username: string;

  url: string;
}

interface Bot extends TelegramBot {
  id: number;
  api: TelegramApi;
}

@Injectable()
export class TelegramService implements Channel, OnModuleInit, OnModuleDestroy {
  readonly platform = 'telegram' as const;
  private readonly logger = new Logger(TelegramService.name);
  private readonly stop = new AbortController();
  private readonly conversations: ChannelConversations;
  private readonly tokens: Map<string, string>;
  private readonly bots = new Map<string, Bot>();
  private chains = new Map<string, Promise<void>>();
  private unknownToldAt = new Map<string, number>();
  private startFailures = new Map<number, number[]>();

  apiFor = (token: string): TelegramApi => {
    const api = new TelegramApi();
    api.configure(token);
    return api;
  };

  constructor(
    private readonly config: ConfigService,
    private readonly links: ChannelLinksRepository,
    private readonly codes: LinkCodesService,
    chat: ChatHandlerService,
    gateway: ChatGateway,
    private readonly companions: CompanionsService,
    private readonly uploads: DevUploadService,
    private readonly channels: ChannelsService,
  ) {
    this.tokens = parseBotTokens(config.get<string>('TELEGRAM_BOT_TOKENS'));
    this.conversations = new ChannelConversations(chat, gateway, this.logger);
  }

  companionBots(): TelegramBot[] {
    return [...this.bots.values()].map(
      ({ companionId, name, username, url }) => ({
        companionId,
        name,
        username,
        url,
      }),
    );
  }

  async onModuleInit(): Promise<void> {
    if (!this.tokens.size) {
      if (this.config.get<string>('TELEGRAM_BOT_TOKEN')?.trim()) {
        this.logger.warn(
          'TELEGRAM_BOT_TOKEN is the old shared bot, which is gone: each companion is their own bot now. Set TELEGRAM_BOT_TOKENS as Name=token pairs.',
        );
      }
      this.logger.log('TELEGRAM_BOT_TOKENS is not set; Telegram is off');
      return;
    }
    const all = await this.companions.findAllPublic();
    for (const [name, token] of this.tokens) {
      const companion = all.find((c) => c.name.toLowerCase() === name);
      if (!companion) {
        this.logger.warn(`TELEGRAM_BOT_TOKENS names "${name}", who is nobody`);
        continue;
      }
      await this.startBot(companion, token);
    }
    if (this.bots.size) this.channels.register(this);
  }

  private async startBot(
    companion: { id: string; name: string; description: string | null },
    token: string,
  ): Promise<void> {
    const api = this.apiFor(token);
    let me: { id: number; username?: string };
    try {
      me = await api.getMe(this.stop.signal);
    } catch (err) {
      this.logger.error(
        `Telegram token for ${companion.name} refused; that bot is off: ${err instanceof Error ? err.message : String(err)}. ${describeToken(token)}`,
      );
      return;
    }
    if (!me.username) return;
    const bot: Bot = {
      companionId: companion.id,
      name: companion.name,
      id: me.id,
      username: me.username,
      url: `https://t.me/${me.username}`,
      api,
    };
    this.bots.set(companion.id, bot);
    this.logger.log(`Telegram bot @${me.username} ready for ${companion.name}`);
    void this.sync(
      bot,
      telegramProfileFor(companion.name, companion.description),
    );
    void this.poll(bot);
  }

  private async sync(bot: Bot, profile: TelegramProfile): Promise<void> {
    try {
      const now = await bot.api.profile();
      const name = (profile.name ?? bot.name)
        .trim()
        .slice(0, TELEGRAM_NAME_LIMIT);
      if (name && now.name !== name) await bot.api.setName(name);
      const about = (profile.bio ?? '').trim().slice(0, TELEGRAM_BIO_LIMIT);
      if (about && now.about !== about) await bot.api.setAbout(about);
    } catch (err) {
      this.logger.warn(
        `Could not set ${bot.name}'s Telegram profile: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stop.abort();
    await this.conversations.forgetAll();
  }

  async release(userId: string, companionId: string): Promise<void> {
    await this.conversations.forgetPair(userId, companionId);
  }

  private async poll(bot: Bot): Promise<void> {
    let offset: number | undefined;
    while (!this.stop.signal.aborted) {
      try {
        const updates = await bot.api.getUpdates(
          offset,
          POLL_SECONDS,
          this.stop.signal,
        );
        for (const update of updates) {
          offset = update.update_id + 1;
          this.handleInChat(bot, update);
        }
      } catch (err) {
        if (this.stop.signal.aborted) return;
        this.logger.warn(
          `Telegram poll failed for ${bot.name}: ${err instanceof Error ? err.message : String(err)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, POLL_RETRY_MS));
      }
    }
  }

  private handleInChat(bot: Bot, update: TelegramUpdate): void {
    const inbound = readUpdate(update);
    if (!inbound) return;
    const key = this.key(bot, inbound.chatId);
    const prior = this.chains.get(key) ?? Promise.resolve();
    const next = prior
      .then(() => this.handle(bot.companionId, inbound))
      .catch((err: unknown) =>
        this.logger.warn(
          `Telegram update failed for ${key}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
      .finally(() => {
        if (this.chains.get(key) === next) this.chains.delete(key);
      });
    this.chains.set(key, next);
  }

  private key(bot: Bot, chatId: number): string {
    return `telegram:${bot.id}:${chatId}`;
  }

  async handle(companionId: string, inbound: Inbound): Promise<void> {
    const bot = this.bots.get(companionId);
    if (!bot) return;
    const chatId = inbound.chatId;
    switch (inbound.kind) {
      case 'start':
        return this.start(bot, chatId, inbound.code);
      case 'help':
        return bot.api.sendMessage(chatId, help(bot));
      case 'unlink': {
        for (const other of this.bots.values())
          await this.conversations.forget(this.key(other, chatId));
        const was = await this.links.unlink('telegram', String(chatId));
        if (was) await bot.api.sendMessage(chatId, DISCONNECTED);
        else await this.tellUnknown(bot, chatId);
        return;
      }
      case 'text':
        return this.converse(bot, chatId, inbound.text, []);
      case 'photo':
        return this.photo(bot, chatId, inbound.fileId, inbound.caption);
    }
  }

  private async start(
    bot: Bot,
    chatId: number,
    code: string | null,
  ): Promise<void> {
    if (!code) {
      const link = await this.links.linkFor('telegram', String(chatId));
      if (!link) await this.tellUnknown(bot, chatId);
      return;
    }
    if (this.tooManyFailures(chatId)) return;
    const userId = await this.codes.consume('telegram', code);
    if (!userId) {
      this.noteFailure(chatId);
      await bot.api.sendMessage(chatId, NOT_LINKED);
      return;
    }
    for (const other of this.bots.values())
      await this.conversations.forget(this.key(other, chatId));
    const result = await this.links.link(userId, 'telegram', String(chatId));
    if (result === 'taken') {
      await bot.api.sendMessage(chatId, TAKEN);
      return;
    }
    const others = [...this.bots.values()].filter((b) => b !== bot);
    await bot.api.sendMessage(
      chatId,
      `Connected. This is ${bot.name}.${
        others.length
          ? ` The others are here too, each in their own chat: ${others.map((b) => `@${b.username}`).join(', ')}.`
          : ''
      } Say hi.`,
    );
  }

  private async photo(
    bot: Bot,
    chatId: number,
    fileId: string,
    caption: string,
  ): Promise<void> {
    const link = await this.links.linkFor('telegram', String(chatId));
    if (!link) return this.tellUnknown(bot, chatId);
    let attachment: MessageAttachment;
    try {
      const bytes = await bot.api.download(fileId);
      const saved = await this.uploads.saveBuffer(
        bytes,
        'image/jpeg',
        'photo.jpg',
      );
      attachment = { ...saved };
    } catch (err) {
      this.logger.warn(
        `Could not take a Telegram photo in: ${err instanceof Error ? err.message : String(err)}`,
      );
      return bot.api.sendMessage(
        chatId,
        'That picture did not come through. Try sending it again.',
      );
    }
    return this.converse(bot, chatId, caption, [attachment]);
  }

  private async converse(
    bot: Bot,
    chatId: number,
    text: string,
    attachments: MessageAttachment[],
  ): Promise<void> {
    const link = await this.links.linkFor('telegram', String(chatId));
    if (!link) return this.tellUnknown(bot, chatId);
    await this.conversations.converse({
      key: this.key(bot, chatId),
      userId: link.userId,
      companionId: bot.companionId,
      timezone: link.timezone,
      text,
      attachments,
      outbound: this.outbound(bot, chatId),
    });
  }

  private outbound(bot: Bot, chatId: number): Outbound {
    return {
      text: async (text: string) => {
        for (const part of splitText(text))
          await bot.api.sendMessage(chatId, part);
      },
      photo: async (url: string, caption: string) => {
        if (caption.length > 1024) {
          await bot.api.sendPhoto(chatId, url);
          for (const part of splitText(caption))
            await bot.api.sendMessage(chatId, part);
        } else {
          await bot.api.sendPhoto(chatId, url, caption || undefined);
        }
      },
      typing: () => bot.api.sendChatAction(chatId),
    };
  }

  async deliver(
    userId: string,
    companionId: string,
    event: string,
    payload: unknown,
  ): Promise<void> {
    const bot = this.bots.get(companionId);
    if (!bot) return;
    const link = (await this.links.linksOf(userId)).find(
      (l) => l.platform === 'telegram',
    );
    if (!link) return;
    const out = this.outbound(bot, Number(link.platformId));
    try {
      if (event === 'companion:activity') {
        const { state } = (payload ?? {}) as { state?: string };
        if (state === 'composing') await out.typing();
        return;
      }
      if (event === 'response:chunk') {
        const chunk = (payload ?? {}) as {
          content?: string;
          attachments?: MessageAttachment[];
        };
        const text = (chunk.content ?? '').trim();
        const picture = chunk.attachments?.find((a) => a.isImage);
        if (picture) await out.photo(picture.url, text);
        else if (text) await out.text(text);
        for (const other of (chunk.attachments ?? []).filter((a) => !a.isImage))
          if (!text.includes(other.url)) await out.text(other.url);
      }
    } catch (err) {
      if (err instanceof TelegramApiError && err.status === 403) {
        this.logger.debug(
          `${bot.name} cannot write to ${userId} on Telegram until they open ${bot.name}'s chat`,
        );
        return;
      }
      throw err;
    }
  }

  private async tellUnknown(bot: Bot, chatId: number): Promise<void> {
    const key = this.key(bot, chatId);
    const told = this.unknownToldAt.get(key) ?? 0;
    if (Date.now() - told < UNKNOWN_REPLY_MS) return;
    this.unknownToldAt.set(key, Date.now());
    await bot.api.sendMessage(chatId, NOT_LINKED);
  }

  private noteFailure(chatId: number): void {
    const now = Date.now();
    const recent = (this.startFailures.get(chatId) ?? []).filter(
      (at) => now - at < START_WINDOW_MS,
    );
    recent.push(now);
    this.startFailures.set(chatId, recent);
  }

  private tooManyFailures(chatId: number): boolean {
    const now = Date.now();
    const recent = (this.startFailures.get(chatId) ?? []).filter(
      (at) => now - at < START_WINDOW_MS,
    );
    return recent.length >= START_FAILURES;
  }
}

const NOT_LINKED =
  'This chat is not connected to an account. Open the app, go to Settings, Connections, and tap Connect under Telegram.';

const TAKEN =
  'This Telegram account is already connected to a different account. Send /unlink from it first, or disconnect it in that account’s settings.';

const DISCONNECTED =
  'Disconnected. Connect again from the app whenever you like.';

function help(bot: Bot): string {
  return (
    `This is ${bot.name}. Anything you send here goes to ${bot.name}, photos too.\n` +
    '  /unlink  disconnect Telegram from your account'
  );
}

export function describeToken(token: string): string {
  const match = /^(\d+):([A-Za-z0-9_-]+)$/.exec(token);
  if (!match) {
    return `It does not look like a token at all (${token.length} characters; a token is digits, a colon, then about 35 letters and digits).`;
  }
  return `It is for bot id ${match[1]}, with a ${match[2].length}-character secret.`;
}
