import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { LlmModule } from '../llm/llm.module';
import { ExpectationsCron } from './expectations.cron';
import { ExpectationsRepository } from './expectations.repository';
import { ExpectationsService } from './expectations.service';
import { ScheduleModule } from '../schedule/schedule.module';

import { WantsModule } from '../wants/wants.module';
import { GrudgesModule } from '../grudges/grudges.module';

@Module({
  imports: [
    DatabaseModule,
    LlmModule,
    ScheduleModule,
    WantsModule,
    GrudgesModule,
  ],
  providers: [ExpectationsRepository, ExpectationsService, ExpectationsCron],
  exports: [ExpectationsRepository, ExpectationsService],
})
export class ExpectationsModule {}
