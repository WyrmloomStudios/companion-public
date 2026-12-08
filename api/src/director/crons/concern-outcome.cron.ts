import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { ConcernOutcomeGenerator } from '../generators/concern-outcome.generator';

@Injectable()
export class ConcernOutcomeCron {
  private readonly logger = new Logger(ConcernOutcomeCron.name);
  private running = false;

  constructor(private outcomes: ConcernOutcomeGenerator) {}

  @Cron('55 23 * * *')
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const changed = await this.outcomes.sweep();
      if (changed) {
        this.logger.log(
          `ConcernOutcomeCron: ${changed} ending(s) changed a life`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Concern outcome sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}
