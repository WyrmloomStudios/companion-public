import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { ExaModule } from '../exa/exa.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { SearchModule } from '../search/search.module';
import { CuriosityCron } from './curiosity.cron';
import { CuriosityRepository } from './curiosity.repository';
import { CuriosityService } from './curiosity.service';

@Module({
  imports: [
    DatabaseModule,
    LlmModule,
    LifeModule,
    KnowledgeModule,
    SearchModule,
    ExaModule,
  ],
  providers: [CuriosityRepository, CuriosityService, CuriosityCron],
  exports: [CuriosityService],
})
export class CuriosityModule {}
