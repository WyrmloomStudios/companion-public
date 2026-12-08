import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { WantGenerator } from './want.generator';
import { WantsService } from './wants.service';

@Injectable()
export class WantsCron {
  private readonly logger = new Logger(WantsCron.name);
  private running = false;

  constructor(
    private readonly wants: WantsService,
    private readonly generator: WantGenerator,
  ) {}

  @Cron('20 */6 * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn(
        'Previous wants sweep still running; skipping this tick',
      );
      return;
    }
    this.running = true;
    try {
      const settled = await this.wants.settleFromExpectations();
      const held = await this.generator.sweep();
      if (settled || held)
        this.logger.log(`Wants: ${settled} settled, ${held} newly held`);
    } catch (err) {
      this.logger.error(
        `Wants sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}
