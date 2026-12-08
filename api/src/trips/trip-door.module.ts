import { Injectable, Logger, Module } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { DatabaseModule } from '../database/database.module';
import { LifeModule } from '../life/life.module';
import { LlmModule } from '../llm/llm.module';
import { TripDoor } from './trip-door.generator';
import { TripsModule } from './trips.module';

@Injectable()
export class TripDoorCron {
  private readonly logger = new Logger(TripDoorCron.name);
  private running = false;

  constructor(private readonly door: TripDoor) {}

  @Cron('20 23 * * *')
  async run(): Promise<void> {
    if (this.running) {
      this.logger.warn('Previous trip sweep still running; skipping');
      return;
    }
    this.running = true;
    try {
      const tally = await this.door.sweep();
      if (tally.planned || tally.failed) {
        this.logger.log(
          `Trips: ${tally.planned} planned, ${tally.none} nothing coming up, ${tally.failed} failed`,
        );
      }
    } catch (err) {
      this.logger.error(
        `Trip sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }
}

@Module({
  imports: [DatabaseModule, LlmModule, LifeModule, TripsModule],
  providers: [TripDoor, TripDoorCron],
})
export class TripDoorModule {}
