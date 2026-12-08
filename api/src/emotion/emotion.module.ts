import { Module } from '@nestjs/common';
import { ExpectationsModule } from '../expectations/expectations.module';
import { EmotionService } from './emotion.service';
import { AppraisalModule } from '../appraisal/appraisal.module';
import { SentimentModule } from '../sentiment/sentiment.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { ConcernsModule } from '../concerns/concerns.module';
import { DrivesModule } from '../drives/drives.module';
import { BodyModule } from '../body/body.module';

import { GrudgesModule } from '../grudges/grudges.module';
import { FightsModule } from '../fights/fights.module';
import { VicesModule } from '../vices/vices.module';

@Module({
  imports: [
    SentimentModule,
    AppraisalModule,
    ScheduleModule,
    ConcernsModule,

    ExpectationsModule,

    DrivesModule,

    BodyModule,

    GrudgesModule,
    FightsModule,
    VicesModule,
  ],
  providers: [EmotionService],
  exports: [EmotionService],
})
export class EmotionModule {}
