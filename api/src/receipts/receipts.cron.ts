import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { GLANCE_TICK_MS, ReceiptsService } from './receipts.service';

@Injectable()
export class ReceiptsCron {
  private readonly logger = new Logger(ReceiptsCron.name);

  private running = false;

  constructor(private receipts: ReceiptsService) {
    if (GLANCE_TICK_MS !== 10 * 60 * 1000) {
      this.logger.warn(
        `GLANCE_TICK_MS is ${GLANCE_TICK_MS}ms but the cron runs every 10 minutes; the glance rate will not mean what it says`,
      );
    }
  }

  @Cron('*/10 * * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous sweep still running; skipping this tick');
      return;
    }

    this.running = true;
    try {
      const looked = await this.receipts.sweep();
      if (looked > 0) this.logger.log(`Companions caught up: ${looked}`);
    } catch (err) {
      this.logger.error(
        `Receipt sweep failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    } finally {
      this.running = false;
    }
  }
}
