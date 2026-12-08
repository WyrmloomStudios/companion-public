import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { WantGenerator } from './want.generator';
import { WantsCron } from './wants.cron';
import { WantsRepository } from './wants.repository';
import { WantsService } from './wants.service';

@Module({
  imports: [DatabaseModule, LlmModule, LifeModule],
  providers: [WantsRepository, WantsService, WantGenerator, WantsCron],
  exports: [WantsRepository, WantsService, WantGenerator],
})
export class WantsModule {}
