import {
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';

import { verifySessionToken } from '../auth/session';
import { ChannelLinksRepository } from './channel-links.repository';
import { ChannelsService } from './channels.service';
import { CompanionBot, DiscordService } from './discord/discord.service';
import { CODE_TTL_SECONDS, isPlatform } from './link-codes';
import { LinkCodesService } from './link-codes.service';
import { TelegramBot, TelegramService } from './telegram/telegram.service';

@Controller('channels')
export class ChannelsController {
  constructor(
    private readonly links: ChannelLinksRepository,
    private readonly codes: LinkCodesService,
    private readonly channels: ChannelsService,
    private readonly telegram: TelegramService,
    private readonly discord: DiscordService,
  ) {}

  private userId(authHeader: string | undefined): string {
    const token = authHeader?.replace(/^Bearer\s+/i, '');
    const payload = verifySessionToken(token);
    if (!payload) throw new UnauthorizedException();
    return payload.userId;
  }

  @Get()
  async list(
    @Headers('authorization') authHeader: string | undefined,
  ): Promise<{
    available: string[];
    links: {
      platform: string;
      platformId: string;
      companionId: string | null;
      since: string | null;
    }[];
    discord: CompanionBot[];
    telegram: TelegramBot[];
  }> {
    const userId = this.userId(authHeader);
    const links = await this.links.linksOf(userId);
    return {
      available: this.channels.available(),
      links: links.map((l) => ({
        platform: l.platform,
        platformId: l.platformId,
        companionId: l.companionId,
        since: l.createdAt?.toISOString() ?? null,
      })),
      discord: this.discord.companionBots(),
      telegram: this.telegram.companionBots(),
    };
  }

  @Get('telegram/bots')
  telegramBots(): TelegramBot[] {
    return this.telegram.companionBots();
  }

  @Post('telegram/link')
  async linkTelegram(
    @Headers('authorization') authHeader: string | undefined,
  ): Promise<{
    code: string;
    url: string;
    expiresInSeconds: number;
    bots: (TelegramBot & { startUrl: string })[];
  }> {
    const userId = this.userId(authHeader);
    const bots = this.telegram.companionBots();
    if (!bots.length)
      throw new ServiceUnavailableException('Telegram is not set up');
    const code = await this.codes.issue('telegram', userId);
    const withCode = bots.map((b) => ({
      ...b,
      startUrl: `${b.url}?start=${code}`,
    }));
    return {
      code,
      url: withCode[0].startUrl,
      expiresInSeconds: CODE_TTL_SECONDS,
      bots: withCode,
    };
  }

  @Post('discord/link')
  async linkDiscord(
    @Headers('authorization') authHeader: string | undefined,
  ): Promise<{ code: string; expiresInSeconds: number; bots: CompanionBot[] }> {
    const userId = this.userId(authHeader);
    const bots = this.discord.companionBots();
    if (!bots.length)
      throw new ServiceUnavailableException('Discord is not set up');
    const code = await this.codes.issue('discord', userId);
    return { code, expiresInSeconds: CODE_TTL_SECONDS, bots };
  }

  @Delete(':platform/:platformId')
  async unlink(
    @Headers('authorization') authHeader: string | undefined,
    @Param('platform') platform: string,
    @Param('platformId') platformId: string,
  ): Promise<{ removed: true }> {
    const userId = this.userId(authHeader);
    if (!isPlatform(platform)) throw new NotFoundException();
    const removed = await this.links.unlinkOwn(userId, platform, platformId);
    if (!removed) throw new NotFoundException();
    return { removed: true };
  }
}
