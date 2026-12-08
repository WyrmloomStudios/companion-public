import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { LlmModule } from '../llm/llm.module';
import { MakingRepository } from './making.repository';
import { MakingService } from './making.service';

@Module({
  imports: [DatabaseModule, LlmModule],
  providers: [MakingRepository, MakingService],
  exports: [MakingRepository, MakingService],
})
export class MakingModule {}
