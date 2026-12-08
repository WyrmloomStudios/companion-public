import { FightsModule } from '../fights/fights.module';
import { Module } from '@nestjs/common';
import { ChatModule } from '../chat/chat.module';
import { WantsModule } from '../wants/wants.module';
import { FoundModule } from '../found/found.module';
import { DatabaseModule } from '../database/database.module';
import { EmotionModule } from '../emotion/emotion.module';
import { ExpectationsModule } from '../expectations/expectations.module';
import { ImagesModule } from '../images/images.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { PromptModule } from '../prompt/prompt.module';
import { PushModule } from '../push/push.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { GroupsStoreModule } from '../groups/groups-store.module';
import { StoryDirectorModule } from '../director/story-director.module';
import { InitiationCron } from './initiation.cron';
import { InitiationService } from './initiation.service';

@Module({
  imports: [
    ChatModule,
    DatabaseModule,

    WantsModule,

    FoundModule,

    ExpectationsModule,
    EmotionModule,

    ImagesModule,
    LifeModule,
    LlmModule,
    PromptModule,
    PushModule,
    ScheduleModule,
    StoryDirectorModule,

    GroupsStoreModule,

    FightsModule,
  ],
  providers: [InitiationService, InitiationCron],
})
export class InitiationModule {}
