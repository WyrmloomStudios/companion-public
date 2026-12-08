import { Module } from '@nestjs/common';
import { ExpectationsModule } from '../expectations/expectations.module';
import { PromptService } from './prompt.service';
import { CompanionsModule } from '../companions/companions.module';
import { EmotionModule } from '../emotion/emotion.module';
import { DatabaseModule } from 'src/database/database.module';
import { RelationshipModule } from '../relationship/relationship.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { StoryDirectorModule } from '../director/story-director.module';
import { ConcernsModule } from '../concerns/concerns.module';
import { MemoryModule } from '../memory/memory.module';
import { LifeModule } from '../life/life.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { CuriosityModule } from '../curiosity/curiosity.module';
import { PeopleModule } from '../people/people.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { TripsModule } from '../trips/trips.module';
import { NumbersModule } from '../numbers/numbers.module';
import { GroupsStoreModule } from '../groups/groups-store.module';

import { WantsModule } from '../wants/wants.module';
import { DrivesModule } from '../drives/drives.module';
import { BodyModule } from '../body/body.module';
import { BetweenModule } from '../between/between.module';
import { GrudgesModule } from '../grudges/grudges.module';
import { FightsModule } from '../fights/fights.module';
import { VicesModule } from '../vices/vices.module';
import { MakingModule } from '../making/making.module';

@Module({
  imports: [
    CompanionsModule,
    EmotionModule,
    ScheduleModule,
    StoryDirectorModule,
    DatabaseModule,
    RelationshipModule,
    ConcernsModule,
    WantsModule,

    DrivesModule,
    MemoryModule,
    LifeModule,
    KnowledgeModule,
    CuriosityModule,
    PeopleModule,

    MeetingsModule,

    TripsModule,

    NumbersModule,

    GroupsStoreModule,

    ExpectationsModule,

    BodyModule,

    BetweenModule,

    GrudgesModule,
    FightsModule,
    VicesModule,
    MakingModule,
  ],
  providers: [PromptService],
  exports: [PromptService],
})
export class PromptModule {}
