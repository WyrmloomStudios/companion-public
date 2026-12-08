import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ChatGateway } from '../../chat.gateway';
import { ChatHandlerService } from '../../chat/chat.service';
import {
  CompanionCardDto,
  CompanionsService,
} from '../../companions/companions.service';
import { MessageAttachment } from '../../database/message.repository';
import { DevUploadService } from '../../dev-upload/dev-upload.service';
import { Outbound } from '../channel-client';
import { ChannelLinksRepository } from '../channel-links.repository';
import { Channel, ChannelsService } from '../channels.service';
import { ChannelConversations } from '../conversations';
import { LinkCodesService } from '../link-codes.service';
import { splitText } from '../text';
import { ScheduleService } from '../../schedule/schedule.service';
import { parseBotTokens } from '../bot-tokens';
import { DiscordApi, DISCORD_TEXT_LIMIT } from './discord.api';

export { parseBotTokens } from '../bot-tokens';
import { DayNow, presenceFor } from './presence';
import { DIRECT_MESSAGES, DiscordGateway, SocketLike } from './discord.gateway';
import {
  DiscordInbound,
  MAX_PICTURE_BYTES,
  readDiscordMessage,
} from './discord.message';

const UNKNOWN_REPLY_MS = 10 * 60 * 1000;

export const PRESENCE_EVERY_MS = 5 * 60 * 1000;

const CODE_FAILURES = 5;
const CODE_WINDOW_MS = 15 * 60 * 1000;

export interface CompanionBot {
  companionId: string;
  name: string;

  id: string;
  username: string;

  inviteUrl: string;
}

interface Bot extends CompanionBot {
  api: DiscordApi;
  gateway: DiscordGateway;

  dms: Map<string, string>;
}

@Injectable()
export class DiscordService implements Channel, OnModuleInit, OnModuleDestroy {
  readonly platform = 'discord' as const;
  private readonly logger = new Logger(DiscordService.name);
  private readonly conversations: ChannelConversations;
  private readonly tokens: Map<string, string>;
  private readonly bots = new Map<string, Bot>();
  private chains = new Map<string, Promise<void>>();
  private unknownToldAt = new Map<string, number>();
  private codeFailures = new Map<string, number[]>();

  openSocket?: (url: string) => SocketLike;
  private presenceTimer?: NodeJS.Timeout;

  constructor(
    config: ConfigService,
    private readonly links: ChannelLinksRepository,
    private readonly codes: LinkCodesService,
    chat: ChatHandlerService,
    gateway: ChatGateway,
    private readonly companions: CompanionsService,
    private readonly uploads: DevUploadService,
    private readonly channels: ChannelsService,

    private readonly schedule: ScheduleService,
  ) {
    this.tokens = parseBotTokens(config.get<string>('DISCORD_BOT_TOKENS'));
    this.conversations = new ChannelConversations(chat, gateway, this.logger);
  }

  companionBots(): CompanionBot[] {
    return [...this.bots.values()].map(
      ({ companionId, name, id, username, inviteUrl }) => ({
        companionId,
        name,
        id,
        username,
        inviteUrl,
      }),
    );
  }

  async onModuleInit(): Promise<void> {
    if (!this.tokens.size) {
      this.logger.log('DISCORD_BOT_TOKENS is not set; Discord is off');
      return;
    }
    const all = await this.companions
      .findAllPublic()
      .catch((): CompanionCardDto[] => []);
    for (const [name, token] of this.tokens) {
      const companion = all.find((c) => c.name.toLowerCase() === name);
      if (!companion) {
        this.logger.warn(`DISCORD_BOT_TOKENS names "${name}", who is nobody`);
        continue;
      }
      await this.startBot(companion.id, companion.name, token);
    }
    if (!this.bots.size) return;
    this.channels.register(this);

    this.presenceTimer = setInterval(() => {
      void this.refreshPresence();
    }, PRESENCE_EVERY_MS);
    this.presenceTimer.unref();
    void this.refreshPresence();
  }

  async refreshPresence(only?: Bot): Promise<void> {
    const bots = only ? [only] : [...this.bots.values()];
    if (!bots.length) return;
    const users = await this.links.usersOn('discord').catch(() => []);
    for (const bot of bots) {
      const day = await this.dayOf(bot.companionId, users);
      bot.gateway.setPresence(presenceFor(day));
    }
  }

  private async dayOf(
    companionId: string,
    users: readonly string[],
  ): Promise<DayNow | null> {
    for (const userId of users) {
      const rest = await this.schedule
        .restingNow(userId, companionId)
        .catch(() => null);
      if (!rest || rest.unknown) continue;
      let activity: string | null = null;
      try {
        const state = await this.schedule.getScheduleState(userId, companionId);
        activity = state.isFreeTime ? null : (state.current?.activity ?? null);
      } catch {
        activity = null;
      }
      return { resting: rest.resting, activity };
    }
    return null;
  }

  private async startBot(
    companionId: string,
    name: string,
    token: string,
  ): Promise<void> {
    const api = new DiscordApi(token);
    let me: { id: string; username: string };
    try {
      me = await api.me();
    } catch (err) {
      this.logger.error(
        `Discord token for ${name} refused; that bot is off: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    const bot: Bot = {
      companionId,
      name,
      id: me.id,
      username: me.username,
      inviteUrl: `https://discord.com/oauth2/authorize?client_id=${me.id}&scope=bot&permissions=0`,
      api,
      dms: new Map(),
      gateway: new DiscordGateway(
        token,
        DIRECT_MESSAGES,
        {
          ready: (user) => {
            this.logger.log(`Discord bot ${name} (@${user.username}) ready`);
            void this.refreshPresence(bot);
          },
          message: (data) => this.handleInThread(bot, data),
          fatal: (reason) => {
            this.logger.error(`Discord bot ${name} stopped: ${reason}`);
            this.bots.delete(companionId);
          },
        },
        this.logger,
        this.openSocket,
      ),
    };
    this.bots.set(companionId, bot);
    bot.gateway.start();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.presenceTimer) clearInterval(this.presenceTimer);
    for (const bot of this.bots.values()) bot.gateway.stop();
    await this.conversations.forgetAll();
  }

  async release(userId: string, companionId: string): Promise<void> {
    await this.conversations.forgetPair(userId, companionId);
  }

  private handleInThread(bot: Bot, data: unknown): void {
    const inbound = readDiscordMessage(data);
    if (!inbound) return;
    const key = this.key(bot, inbound.authorId);
    const prior = this.chains.get(key) ?? Promise.resolve();
    const next = prior
      .then(() => this.handle(bot, inbound))
      .catch((err: unknown) =>
        this.logger.warn(
          `Discord message failed for ${key}: ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
      .finally(() => {
        if (this.chains.get(key) === next) this.chains.delete(key);
      });
    this.chains.set(key, next);
  }

  private key(bot: Bot, authorId: string): string {
    return `discord:${bot.id}:${authorId}`;
  }

  async handle(bot: Bot, inbound: DiscordInbound): Promise<void> {
    bot.dms.set(inbound.authorId, inbound.channelId);
    switch (inbound.kind) {
      case 'code':
        return this.connect(
          bot,
          inbound.authorId,
          inbound.channelId,
          inbound.code,
        );
      case 'help':
        return bot.api.sendText(inbound.channelId, help(bot, this.names()));
      case 'unlink': {
        for (const other of this.bots.values())
          await this.conversations.forget(this.key(other, inbound.authorId));
        const was = await this.links.unlink('discord', inbound.authorId);
        if (was) await bot.api.sendText(inbound.channelId, DISCONNECTED);
        else await this.tellUnknown(bot, inbound.authorId, inbound.channelId);
        return;
      }
      case 'message':
        return this.converse(bot, inbound);
    }
  }

  private async connect(
    bot: Bot,
    authorId: string,
    channelId: string,
    code: string,
  ): Promise<void> {
    if (this.tooManyFailures(authorId)) return;
    const userId = await this.codes.consume('discord', code);
    if (!userId) {
      this.noteFailure(authorId);
      await bot.api.sendText(channelId, NOT_LINKED);
      return;
    }
    for (const other of this.bots.values())
      await this.conversations.forget(this.key(other, authorId));
    const result = await this.links.link(userId, 'discord', authorId);
    if (result === 'taken') {
      await bot.api.sendText(channelId, TAKEN);
      return;
    }
    const others = this.names().filter((n) => n !== bot.name);
    await bot.api.sendText(
      channelId,
      `Connected. This is ${bot.name}${
        others.length
          ? `; ${others.join(', ')} ${others.length === 1 ? 'is' : 'are'} here on Discord too`
          : ''
      }. Say hi.`,
    );
  }

  private async converse(
    bot: Bot,
    inbound: Extract<DiscordInbound, { kind: 'message' }>,
  ): Promise<void> {
    const link = await this.links.linkFor('discord', inbound.authorId);
    if (!link)
      return this.tellUnknown(bot, inbound.authorId, inbound.channelId);

    const attachments: MessageAttachment[] = [];
    for (const picture of inbound.pictures.slice(0, 5)) {
      try {
        const bytes = await bot.api.download(picture.url, MAX_PICTURE_BYTES);
        const saved = await this.uploads.saveBuffer(
          bytes,
          picture.contentType,
          'photo' + extensionOf(picture.contentType),
        );
        attachments.push({ ...saved });
      } catch (err) {
        this.logger.warn(
          `Could not take a Discord picture in: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (inbound.pictures.length && !attachments.length) {
      return bot.api.sendText(
        inbound.channelId,
        'That picture did not come through. Try sending it again.',
      );
    }
    await this.conversations.converse({
      key: this.key(bot, inbound.authorId),
      userId: link.userId,
      companionId: bot.companionId,
      timezone: link.timezone,
      text: inbound.text,
      attachments,
      outbound: this.outbound(bot, inbound.channelId),
    });
  }

  private outbound(bot: Bot, channelId: string): Outbound {
    return {
      text: async (text) => {
        for (const part of splitText(text, DISCORD_TEXT_LIMIT))
          await bot.api.sendText(channelId, part);
      },
      photo: async (url, caption) => {
        const [first, ...rest] = caption
          ? splitText(caption, DISCORD_TEXT_LIMIT)
          : [''];
        await bot.api.sendPhoto(channelId, url, first);
        for (const part of rest) await bot.api.sendText(channelId, part);
      },
      typing: () => bot.api.typing(channelId),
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
      (l) => l.platform === 'discord',
    );
    if (!link) return;
    let channelId = bot.dms.get(link.platformId);
    if (!channelId) {
      channelId = await bot.api.dmChannel(link.platformId);
      bot.dms.set(link.platformId, channelId);
    }
    const out = this.outbound(bot, channelId);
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
      for (const link of (chunk.attachments ?? []).filter((a) => !a.isImage))
        if (!text.includes(link.url)) await out.text(link.url);
    }
  }

  private names(): string[] {
    return [...this.bots.values()].map((b) => b.name);
  }

  private async tellUnknown(
    bot: Bot,
    authorId: string,
    channelId: string,
  ): Promise<void> {
    const told = this.unknownToldAt.get(authorId) ?? 0;
    if (Date.now() - told < UNKNOWN_REPLY_MS) return;
    this.unknownToldAt.set(authorId, Date.now());
    await bot.api.sendText(channelId, NOT_LINKED);
  }

  private noteFailure(authorId: string): void {
    const now = Date.now();
    const recent = (this.codeFailures.get(authorId) ?? []).filter(
      (at) => now - at < CODE_WINDOW_MS,
    );
    recent.push(now);
    this.codeFailures.set(authorId, recent);
  }

  private tooManyFailures(authorId: string): boolean {
    const now = Date.now();
    const recent = (this.codeFailures.get(authorId) ?? []).filter(
      (at) => now - at < CODE_WINDOW_MS,
    );
    return recent.length >= CODE_FAILURES;
  }
}

function extensionOf(contentType: string): string {
  switch (contentType) {
    case 'image/png':
      return '.png';
    case 'image/gif':
      return '.gif';
    case 'image/webp':
      return '.webp';
    default:
      return '.jpg';
  }
}

function help(bot: Bot, names: string[]): string {
  return (
    `This is ${bot.name}. Anything you send here goes to ${bot.name}; pictures too.` +
    (names.length > 1 ? `\nAlso on Discord: ${names.join(', ')}.` : '') +
    '\nSend "unlink" to disconnect your account from all of them.'
  );
}

const NOT_LINKED =
  'This Discord account is not connected yet. Open the app, go to Settings, Connections, tap Connect under Discord, and send the code here.';

const TAKEN =
  'This Discord account is already connected to a different account. Send "unlink" from it first, or disconnect it in that account’s settings.';

const DISCONNECTED =
  'Disconnected. Connect again from the app whenever you like.';
