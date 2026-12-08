import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CompanionsModule } from '../companions/companions.module';
import { ConcernsModule } from '../concerns/concerns.module';
import { DatabaseModule } from '../database/database.module';
import { StoryDirectorModule } from '../director/story-director.module';
import { EmotionModule } from '../emotion/emotion.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { MemoryModule } from '../memory/memory.module';
import { PromptModule } from '../prompt/prompt.module';
import { PushModule } from '../push/push.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { WorldStateModule } from '../world-state/world-state.module';
import { GroupChatService } from './group-chat.service';
import { GroupNewsService } from './group-news.service';
import { GroupsController } from './groups.controller';
import { GroupsGateway } from './groups.gateway';
import { GroupsStoreModule } from './groups-store.module';
import { ImagesModule } from '../images/images.module';

@Module({
  imports: [
    AuthModule,
    CompanionsModule,

    ConcernsModule,
    DatabaseModule,
    EmotionModule,
    GroupsStoreModule,

    ImagesModule,
    LifeModule,
    LlmModule,
    MeetingsModule,
    MemoryModule,
    PromptModule,

    PushModule,
    ScheduleModule,
    StoryDirectorModule,
    WorldStateModule,
  ],
  controllers: [GroupsController],

  providers: [GroupChatService, GroupNewsService, GroupsGateway],

  exports: [GroupChatService],
})
export class GroupsModule {}
