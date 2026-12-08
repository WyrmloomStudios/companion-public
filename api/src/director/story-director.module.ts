import { Module } from '@nestjs/common';
import { StoryDirectorService } from './story-director.service';
import { ArcProposalGenerator } from './generators/arc-proposal.generator';
import { DailyEventGenerator } from './generators/daily-event.generator';
import { WeeklyScheduleGenerator } from './generators/weekly-schedule.generator';
import { ArcEvaluationCron } from './crons/arc-evaluation.cron';
import { DailyEventSafetyNetCron } from './crons/daily-event-safety-net.cron';
import { WeeklyScheduleCron } from './crons/weekly-schedule.cron';
import { LifeArcCron } from './crons/life-arc.cron';
import { ConcernOutcomeCron } from './crons/concern-outcome.cron';
import { ConcernOutcomeGenerator } from './generators/concern-outcome.generator';
import { LlmModule } from '../llm/llm.module';
import { MemoryModule } from '../memory/memory.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { DatabaseModule } from '../database/database.module';
import { RelationshipModule } from '../relationship/relationship.module';
import { LifeModule } from '../life/life.module';
import { ConcernsModule } from '../concerns/concerns.module';
import { PeopleModule } from '../people/people.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { TripsModule } from '../trips/trips.module';
import { BodyModule } from '../body/body.module';
import { MakingModule } from '../making/making.module';

import { EmotionModule } from '../emotion/emotion.module';
import { LifeAftermathGenerator } from './generators/life-aftermath.generator';
import { WeekSeeder } from './week-seeder';

@Module({
  imports: [
    DatabaseModule,
    LlmModule,
    MemoryModule,
    ScheduleModule,
    RelationshipModule,
    LifeModule,
    ConcernsModule,
    PeopleModule,
    EmotionModule,

    MeetingsModule,

    TripsModule,

    BodyModule,

    MakingModule,
  ],
  providers: [
    StoryDirectorService,
    ArcProposalGenerator,
    DailyEventGenerator,
    WeeklyScheduleGenerator,
    ArcEvaluationCron,
    DailyEventSafetyNetCron,
    WeeklyScheduleCron,
    LifeArcCron,
    LifeAftermathGenerator,
    ConcernOutcomeGenerator,
    ConcernOutcomeCron,
    WeekSeeder,
  ],

  exports: [StoryDirectorService, WeekSeeder],
})
export class StoryDirectorModule {}
