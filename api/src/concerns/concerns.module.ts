import { Module } from '@nestjs/common';

import { LifeModule } from '../life/life.module';
import { DatabaseModule } from '../database/database.module';
import { ConcernsService } from './concerns.service';
import { ConcernGenerator } from './concern.generator';
import { ConcernProgressGenerator } from './concern.progress.generator';
import { ConcernGenerationCron } from './concern.cron';
import { LlmModule } from '../llm/llm.module';

@Module({
  imports: [DatabaseModule, LlmModule, LifeModule],
  providers: [
    ConcernsService,
    ConcernGenerator,
    ConcernProgressGenerator,
    ConcernGenerationCron,
  ],
  exports: [ConcernsService],
})
export class ConcernsModule {}
