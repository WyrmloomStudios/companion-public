import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { PendingPhotoService } from '../images/pending-photo.service';
import { HeldPhotoDelivery } from './held-photo.delivery';

@Injectable()
export class HeldPhotoCron {
  private readonly logger = new Logger(HeldPhotoCron.name);
  private running = false;

  constructor(
    private readonly pending: PendingPhotoService,
    private readonly delivery: HeldPhotoDelivery,
  ) {}

  @Interval(15_000)
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;

    try {
      const now = new Date();
      const swept = await this.pending.sweep(now);
      const sent = await this.delivery.deliverDue(now);

      if (
        swept.started ||
        swept.recovered ||
        swept.abandoned ||
        swept.exhausted ||
        sent
      ) {
        this.logger.log(
          `Held photos: ${sent} sent, ${swept.started} started, ` +
            `${swept.recovered} recovered, ${swept.abandoned} abandoned, ` +
            `${swept.exhausted} failed after crashing`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Held photo sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}
