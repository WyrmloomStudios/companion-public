import { Module } from '@nestjs/common';
import { ClaimsRepository } from './claims.repository';
import { MemoryService } from './memory.service';
import { DatabaseModule } from '../database/database.module';
import { LlmModule } from '../llm/llm.module';

@Module({
  imports: [LlmModule, DatabaseModule],
  providers: [MemoryService, ClaimsRepository],
  exports: [MemoryService, ClaimsRepository],
})
export class MemoryModule {}
