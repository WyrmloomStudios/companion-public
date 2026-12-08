import { Module } from '@nestjs/common';

import { DatabaseModule } from '../database/database.module';
import { TripsRepository } from './trips.repository';

@Module({
  imports: [DatabaseModule],
  providers: [TripsRepository],
  exports: [TripsRepository],
})
export class TripsModule {}
