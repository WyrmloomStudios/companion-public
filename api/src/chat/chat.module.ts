import { Module } from '@nestjs/common';

import { ExpectationsModule } from '../expectations/expectations.module';
import { ConfigModule } from '@nestjs/config';
import { PeopleModule } from '../people/people.module';
import { ChatGateway } from '../chat.gateway';
import { ChatHandlerService } from './chat.service';
import { EmotionModule } from '../emotion/emotion.module';
import { MemoryModule } from '../memory/memory.module';
import { PromptModule } from '../prompt/prompt.module';
import { LlmModule } from '../llm/llm.module';
import { AuthModule } from '../auth/auth.module';
import { ExaModule } from '../exa/exa.module';
import { CompanionsModule } from '../companions/companions.module';
import { WorldStateModule } from 'src/world-state/world-state.module';
import { StoryDirectorModule } from '../director/story-director.module';
import { RelationshipModule } from '../relationship/relationship.module';
import { ConcernsModule } from '../concerns/concerns.module';
import { CuriosityModule } from '../curiosity/curiosity.module';
import { LifeModule } from '../life/life.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { SearchModule } from '../search/search.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { TripsModule } from '../trips/trips.module';
import { NumbersModule } from '../numbers/numbers.module';
import { GroupsModule } from '../groups/groups.module';
import { GroupsStoreModule } from '../groups/groups-store.module';
import { BetweenModule } from '../between/between.module';
import { GrudgesModule } from '../grudges/grudges.module';
import { FightsModule } from '../fights/fights.module';
import { VicesModule } from '../vices/vices.module';
import { MakingModule } from '../making/making.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { ImagesModule } from '../images/images.module';
import { PushModule } from '../push/push.module';
import { SentimentModule } from '../sentiment/sentiment.module';
import { WantsModule } from '../wants/wants.module';
import { DevUploadModule } from '../dev-upload/dev-upload.module';
import { FoundModule } from '../found/found.module';
import { DrivesModule } from '../drives/drives.module';

@Module({
  imports: [
    DevUploadModule,
    EmotionModule,

    DrivesModule,
    MemoryModule,
    PromptModule,
    LlmModule,
    AuthModule,
    ExaModule,
    CompanionsModule,
    WorldStateModule,
    StoryDirectorModule,
    RelationshipModule,
    ConcernsModule,

    WantsModule,

    CuriosityModule,
    LifeModule,
    KnowledgeModule,
    SearchModule,
    ImagesModule,

    PushModule,

    ScheduleModule,

    TripsModule,

    NumbersModule,

    GroupsStoreModule,

    BetweenModule,

    GrudgesModule,
    FightsModule,
    VicesModule,
    MakingModule,
    GroupsModule,

    MeetingsModule,
    ConfigModule,

    SentimentModule,

    ExpectationsModule,
    PeopleModule,

    FoundModule,
  ],
  providers: [ChatGateway, ChatHandlerService],

  exports: [ChatGateway, ChatHandlerService],
})
export class ChatModule {}
