import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InitiationService } from './initiation.service';

@Injectable()
export class InitiationCron {
  private readonly logger = new Logger(InitiationCron.name);

  private running = false;

  @Cron('0 * * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous sweep still running; skipping this tick');
      return;
    }

    this.running = true;
    try {
      const sent = await this.initiation.sweep();
      if (sent > 0) this.logger.log(`Companions reached out: ${sent}`);
    } catch (err) {
      this.logger.error(
        `Initiation sweep failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      this.running = false;
    }
  }

  constructor(private initiation: InitiationService) {}
}
