import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ChatModule } from '../chat/chat.module';
import { CompanionsModule } from '../companions/companions.module';
import { DatabaseModule } from '../database/database.module';
import { DevUploadModule } from '../dev-upload/dev-upload.module';
import { RedisModule } from '../redis/redis.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { ChannelLinksRepository } from './channel-links.repository';
import { ChannelsController } from './channels.controller';
import { ChannelsService } from './channels.service';
import { DiscordService } from './discord/discord.service';
import { LinkCodesService } from './link-codes.service';
import { TelegramService } from './telegram/telegram.service';

@Module({
  imports: [
    DatabaseModule,
    ConfigModule,
    RedisModule,
    ChatModule,
    CompanionsModule,
    DevUploadModule,

    ScheduleModule,
  ],
  controllers: [ChannelsController],
  providers: [
    ChannelLinksRepository,
    LinkCodesService,
    ChannelsService,
    TelegramService,
    DiscordService,
  ],

  exports: [ChannelsService],
})
export class ChannelsModule {}
