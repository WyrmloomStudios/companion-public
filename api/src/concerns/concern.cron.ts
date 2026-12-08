import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConcernGenerator } from './concern.generator';
import { ConcernProgressGenerator } from './concern.progress.generator';

@Injectable()
export class ConcernGenerationCron {
  private readonly logger = new Logger(ConcernGenerationCron.name);

  private running = false;

  constructor(
    private generator: ConcernGenerator,
    private progress: ConcernProgressGenerator,
  ) {}

  @Cron('45 23 * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous sweep still running; skipping this tick');
      return;
    }

    this.running = true;
    try {
      const moved = await this.progress.sweep();
      if (moved > 0) this.logger.log(`Concerns that moved: ${moved}`);

      const added = await this.generator.sweep();
      if (added > 0) this.logger.log(`New concerns: ${added}`);
    } catch (err) {
      this.logger.error(
        `Concern sweep failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      this.running = false;
    }
  }
}
