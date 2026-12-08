import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { KnowledgeRepository } from './knowledge.repository';

@Module({
  imports: [DatabaseModule],
  providers: [KnowledgeRepository],
  exports: [KnowledgeRepository],
})
export class KnowledgeModule {}
