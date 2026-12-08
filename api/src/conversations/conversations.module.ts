import { Module } from '@nestjs/common';
import { ConversationsController } from './conversations.controller';
import { DatabaseModule } from '../database/database.module';
import { ChatModule } from '../chat/chat.module';
import { ChannelsModule } from '../channels/channels.module';
import { GroupsModule } from '../groups/groups.module';
import { DevUploadModule } from '../dev-upload/dev-upload.module';
import { ImagesModule } from '../images/images.module';
import { MemoryModule } from '../memory/memory.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { PairResetRepository } from './reset.repository';
import { CompanionResetService } from './reset.service';
import { WorldResetRepository } from './world-reset.repository';
import { WorldResetService } from './world-reset.service';
import { WorldsController } from './worlds.controller';

@Module({
  imports: [
    DatabaseModule,
    ChatModule,
    MemoryModule,
    ScheduleModule,
    DevUploadModule,
    ImagesModule,
    ChannelsModule,

    GroupsModule,
  ],
  controllers: [ConversationsController, WorldsController],
  providers: [
    PairResetRepository,
    CompanionResetService,

    WorldResetRepository,
    WorldResetService,
  ],

  exports: [PairResetRepository, CompanionResetService],
})
export class ConversationsModule {}
