import { Injectable, Logger, Module } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { DatabaseModule } from '../database/database.module';
import { ExaModule } from '../exa/exa.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { SearchModule } from '../search/search.module';
import { FinderService } from './finder.service';
import { FoundRepository } from './found.repository';

@Injectable()
export class FoundCron {
  private readonly logger = new Logger(FoundCron.name);
  private running = false;

  constructor(
    private readonly found: FoundRepository,
    private readonly finder: FinderService,
  ) {}

  @Cron('35 5 * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn(
        'Previous finder sweep still running; skipping this tick',
      );
      return;
    }
    this.running = true;
    try {
      const dropped = await this.found.dropStale();
      const kept = await this.finder.sweep();
      if (dropped || kept)
        this.logger.log(`Found: ${dropped} dropped stale, ${kept} newly kept`);
    } catch (err) {
      this.logger.error(
        `Finder sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}

@Module({
  imports: [DatabaseModule, LlmModule, ExaModule, SearchModule, LifeModule],
  providers: [FoundRepository, FinderService, FoundCron],
  exports: [FoundRepository, FinderService],
})
export class FoundModule {}
